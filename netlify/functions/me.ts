import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import { isSuperAdminUser, syncAndLoadAccount, verifyBearerToken, withRequestAuth } from "./_lib/auth";
import { purgeBoardCache } from "./_lib/cache";
import { withServiceContext, withUserContext } from "./_lib/db";
import {
  ApiError,
  json,
  parseJson,
  requireMethod,
  withErrorHandling,
} from "./_lib/http";
import { getStorageAdapter } from "./_lib/storage";

let testInviteOnlyOverride: boolean | null = null;

export function setInviteOnlyForTests(enabled: boolean | null): void {
  testInviteOnlyOverride = enabled;
}

function shouldEnforceInviteOnly(): boolean {
  if (testInviteOnlyOverride !== null) return testInviteOnlyOverride;
  return process.env.VITEST !== "true";
}

export const config: Config = {
  path: ["/api/me", "/api/me/export", "/api/me/accept-terms"],
  method: ["GET", "POST", "DELETE"],
};

export const CURRENT_TERMS_VERSION = "2026-12-19";
export const CURRENT_PRIVACY_VERSION = "2026-12-19";

const acceptTermsSchema = z.object({
  termsVersion: z.string().trim().min(1).max(32),
  privacyVersion: z.string().trim().min(1).max(32),
});

interface AccountTermsRow extends Record<string, unknown> {
  terms_version: string | null;
  privacy_version: string | null;
  terms_accepted_at: string | null;
}

interface MeWorkspaceRow extends Record<string, unknown> {
  id: string;
  name: string;
  slug: string;
  role: string;
  is_personal: boolean;
}

export default withErrorHandling(async function handler(
  req: Request,
  _context?: Context
): Promise<Response> {
  requireMethod(req, ["GET", "POST", "DELETE"]);
  const claims = await verifyBearerToken(req);
  if (!claims) {
    throw new ApiError(401, "UNAUTHORIZED", "Authentication required.");
  }

  const pathname = new URL(req.url).pathname.replace(/\/+$/, "");
  const method = req.method.toUpperCase();

  // 1. GET /api/me
  if (pathname === "/api/me" && method === "GET") {
    if (shouldEnforceInviteOnly() && !isSuperAdminUser(claims.userId)) {
      const allowed = await withServiceContext(async (db) => {
        const existingAccount = await db.query<{ user_id: string }>(
          `SELECT user_id FROM public.accounts WHERE user_id = $1 LIMIT 1`,
          [claims.userId]
        );
        if (existingAccount.rows.length > 0) return true;

        if (claims.email) {
          const eaRes = await db.query<{ id: string }>(
            `SELECT id FROM public.early_access_signups
             WHERE lower(email) = lower($1) AND invited_at IS NOT NULL
             LIMIT 1`,
            [claims.email]
          );
          if (eaRes.rows.length > 0) return true;

          const inviteRes = await db.query<{ id: string }>(
            `SELECT id FROM public.workspace_pending_invites
             WHERE lower(email) = lower($1) AND accepted_at IS NULL
             LIMIT 1`,
            [claims.email]
          );
          if (inviteRes.rows.length > 0) return true;
        }
        return false;
      });
      if (!allowed) {
        throw new ApiError(
          403,
          "INVITE_ONLY",
          "Corkfolk is invite only for now. Ask for early access."
        );
      }
    }

    const data = await withRequestAuth(req, { requireActive: false }, async (db, user) => {
      let terms: AccountTermsRow | null = null;
      try {
        const res = await db.query<AccountTermsRow>(
          `SELECT terms_version, privacy_version, terms_accepted_at
           FROM public.accounts
           WHERE user_id = $1
           LIMIT 1`,
          [user.userId]
        );
        terms = res.rows[0] ?? null;
      } catch {
        terms = null;
      }

      const needsTermsAcceptance =
        terms?.terms_version !== CURRENT_TERMS_VERSION ||
        terms?.privacy_version !== CURRENT_PRIVACY_VERSION;

      let workspaces: Array<{
        id: string;
        name: string;
        slug: string;
        role: string;
        isPersonal: boolean;
      }> = [];
      try {
        const wsRes = await db.query<MeWorkspaceRow>(
          `SELECT w.id, w.name, w.slug, wm.role, w.is_personal
           FROM public.workspaces w
           JOIN public.workspace_members wm
             ON wm.workspace_id = w.id AND wm.user_id = $1
           ORDER BY w.is_personal DESC, w.created_at ASC`,
          [user.userId]
        );
        workspaces = (wsRes?.rows ?? []).map((w) => ({
          id: String(w.id),
          name: String(w.name),
          slug: String(w.slug),
          role: String(w.role),
          isPersonal: Boolean(w.is_personal),
        }));
      } catch {
        workspaces = [];
      }

      const reqUrl = new URL(req.url);
      const requestedWsId =
        reqUrl.searchParams.get("workspaceId") ||
        req.headers.get("x-workspace-id") ||
        "";
      const activeWorkspace =
        (requestedWsId && workspaces.find((w) => w.id === requestedWsId || w.slug === requestedWsId)) ||
        workspaces[0] ||
        null;

      return {
        account: {
          userId: user.userId,
          email: user.email,
          displayName: user.displayName,
          planTier: user.account.plan_tier,
          status: user.account.status,
          isSuperAdmin: user.isSuperAdmin,
          termsVersion: terms?.terms_version ?? null,
          privacyVersion: terms?.privacy_version ?? null,
          termsAcceptedAt: terms?.terms_accepted_at ?? null,
        },
        workspaces,
        activeWorkspace,
        currentTermsVersion: CURRENT_TERMS_VERSION,
        currentPrivacyVersion: CURRENT_PRIVACY_VERSION,
        needsTermsAcceptance,
      };
    });
    return json(data, 200);
  }

  // 2. POST /api/me/accept-terms (G4)
  if (pathname === "/api/me/accept-terms" && method === "POST") {
    const body = await parseJson(req, acceptTermsSchema);
    if (
      body.termsVersion !== CURRENT_TERMS_VERSION ||
      body.privacyVersion !== CURRENT_PRIVACY_VERSION
    ) {
      throw new ApiError(
        409,
        "CONFLICT",
        "Please accept the current Terms of Use and Privacy Policy versions."
      );
    }

    const updated = await withRequestAuth(req, { requireActive: true }, async (db, user) => {
      const res = await db.query<AccountTermsRow>(
        `UPDATE public.accounts
         SET terms_version = $2,
             privacy_version = $3,
             terms_accepted_at = now()
         WHERE user_id = $1
         RETURNING terms_version, privacy_version, terms_accepted_at`,
        [user.userId, body.termsVersion, body.privacyVersion]
      );
      return res.rows[0];
    });

    await withServiceContext(async (svc) => {
      await svc.query(
        `INSERT INTO public.platform_audit_log (actor_id, action, target_type, target_id, meta)
         VALUES ($1, 'account.terms_accepted', 'account', $1, $2::jsonb)`,
        [
          claims.userId,
          JSON.stringify({
            termsVersion: body.termsVersion,
            privacyVersion: body.privacyVersion,
          }),
        ]
      );
    }).catch(() => {});

    return json(
      {
        ok: true,
        termsVersion: updated?.terms_version ?? body.termsVersion,
        privacyVersion: updated?.privacy_version ?? body.privacyVersion,
        termsAcceptedAt: updated?.terms_accepted_at ?? new Date().toISOString(),
      },
      200
    );
  }

  // 3. GET /api/me/export (G3)
  if (pathname === "/api/me/export" && method === "GET") {
    const exported = await withRequestAuth(req, { requireActive: false }, async (db, user) => {
      const workspacesRes = await db.query(
        `SELECT w.id, w.name, w.slug, w.plan_key, w.status, w.is_personal, wm.role, wm.created_at
         FROM public.workspaces w
         JOIN public.workspace_members wm ON wm.workspace_id = w.id
         WHERE wm.user_id = $1
         ORDER BY w.created_at ASC`,
        [user.userId]
      );

      const boardsRes = await db.query(
        `SELECT id, slug, title, tagline, visibility, status, created_at
         FROM public.boards
         WHERE created_by = $1
         ORDER BY created_at ASC`,
        [user.userId]
      );

      const storiesRes = await db.query(
        `SELECT s.id, s.board_id, s.role_slug, s.status, s.quote, s.teaser, s.full_story,
                s.byline, s.place_name, s.country_name, s.region, s.created_at
         FROM public.stories s
         JOIN public.boards b ON b.id = s.board_id
         WHERE b.created_by = $1
         ORDER BY s.created_at ASC`,
        [user.userId]
      );

      return {
        exportedAt: new Date().toISOString(),
        account: {
          userId: user.userId,
          email: user.email,
          displayName: user.displayName,
          planTier: user.account.plan_tier,
          status: user.account.status,
          createdAt: user.account.created_at,
        },
        workspaces: workspacesRes.rows,
        ownedBoards: boardsRes.rows,
        storiesOnOwnedBoards: storiesRes.rows,
      };
    });

    return json(exported, 200);
  }

  // 4. DELETE /api/me (G3)
  if (pathname === "/api/me" && method === "DELETE") {
    await withUserContext(claims.userId, async (db) => {
      await syncAndLoadAccount(db, claims);
    });

    let mediaKeysToPurge: string[] = [];
    let deletedBoardIds: string[] = [];

    await withServiceContext(async (db) => {
      // Never leave a shared workspace without an owner
      const sharedOwned = await db.query<{ id: string; name: string }>(
        `SELECT w.id, w.name
         FROM public.workspaces w
         WHERE w.owner_user_id = $1
           AND EXISTS (
             SELECT 1 FROM public.workspace_members wm
             WHERE wm.workspace_id = w.id AND wm.user_id <> $1
           )
         LIMIT 1`,
        [claims.userId]
      );
      if (sharedOwned.rows.length > 0) {
        throw new ApiError(
          409,
          "CONFLICT",
          "Transfer or remove other members from your owned workspaces before deleting your account."
        );
      }

      const mediaRes = await db.query<{
        raw_key: string | null;
        display_key: string | null;
        thumb_key: string | null;
      }>(
        `SELECT sm.raw_key, sm.display_key, sm.thumb_key
         FROM public.story_media sm
         JOIN public.boards b ON b.id = sm.board_id
         WHERE b.created_by = $1`,
        [claims.userId]
      );
      mediaKeysToPurge = mediaRes.rows
        .flatMap((r) => [r.raw_key, r.display_key, r.thumb_key])
        .filter((k): k is string => Boolean(k));

      await db.query(
        `INSERT INTO public.platform_audit_log (actor_id, action, target_type, target_id, meta)
         VALUES ($1, 'account.deleted', 'account', $1, $2::jsonb)`,
        [
          claims.userId,
          JSON.stringify({ mediaKeysPurged: mediaKeysToPurge.length }),
        ]
      );

      // Delete solo owned boards, solo owned workspaces, and the account row
      const deletedBoardsRes = await db.query<{ id: string }>(
        `DELETE FROM public.boards WHERE created_by = $1 RETURNING id`,
        [claims.userId]
      );
      deletedBoardIds = deletedBoardsRes.rows.map((r) => r.id);
      await db.query(`DELETE FROM public.workspaces WHERE owner_user_id = $1`, [claims.userId]);
      await db.query(`DELETE FROM public.accounts WHERE user_id = $1`, [claims.userId]);
    });

    if (deletedBoardIds.length > 0) {
      await purgeBoardCache(deletedBoardIds, { req, source: "me-delete" });
    }

    if (mediaKeysToPurge.length > 0) {
      await getStorageAdapter()
        .deleteObjects(mediaKeysToPurge)
        .catch((err) => {
          console.error("[me] Failed to purge media objects during account deletion:", err);
        });
    }

    return json({ ok: true, deleted: true }, 200);
  }

  throw new ApiError(404, "NOT_FOUND", "Account endpoint not found.");
});
