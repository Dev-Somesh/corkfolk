import type { Config, Context } from "@netlify/functions";
import {
  isSuperAdminUser,
  syncAndLoadAccount,
  verifyBearerToken,
} from "./_lib/auth";
import { withServiceContext } from "./_lib/db";
import {
  getAppBaseUrl,
  renderEmailLayout,
  renderEmailText,
  sendTransactionalEmail,
} from "./_lib/email";
import { ApiError, json, requireMethod, withErrorHandling } from "./_lib/http";

export const config: Config = {
  path: [
    "/api/superadmin/early-access",
    "/api/superadmin/early-access/:id/invite",
  ],
  method: ["GET", "POST"],
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const RESEND_COOLDOWN_MS = 24 * 3600 * 1000;

export type NeonAuthUserCreator = (params: {
  email: string;
  name?: string | null;
}) => Promise<void>;

let testAuthCreator: NeonAuthUserCreator | null = null;

export function setNeonAuthUserCreatorForTests(
  fn: NeonAuthUserCreator | null
): void {
  testAuthCreator = fn;
}

async function ensureNeonAuthUser(params: {
  email: string;
  name?: string | null;
}): Promise<void> {
  if (testAuthCreator) {
    await testAuthCreator(params);
    return;
  }

  const apiKey = process.env.NEON_API_KEY?.trim();
  const projectId = process.env.NEON_PROJECT_ID?.trim();
  const branchId = process.env.NEON_BRANCH_ID?.trim();
  if (!apiKey || !projectId || !branchId) {
    throw new ApiError(
      500,
      "INTERNAL_ERROR",
      "Neon API credentials are not configured for creating invite accounts."
    );
  }

  // Neon API (beta): POST https://console.neon.tech/api/v2/projects/{project_id}/branches/{branch_id}/auth/users
  // Headers: Authorization: Bearer $NEON_API_KEY. Body: { "email": string (1-256, required), "name"?: string (<=255) }.
  // Returns 201 on success. Same call as `neon neon-auth user create --email --name`.
  // The old POST /projects/auth/user route is deprecated.
  // Docs: https://neon.com/docs/reference/api/auth/create-branch-neon-auth-new-user
  const url = `https://console.neon.tech/api/v2/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(branchId)}/auth/users`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      email: params.email,
      ...(params.name ? { name: params.name } : {}),
    }),
  });

  if (res.ok || res.status === 409) {
    return;
  }

  const errData = (await res.json().catch(() => ({}))) as {
    message?: string;
    error?: string;
  };
  throw new ApiError(
    502,
    "SERVICE_UNAVAILABLE",
    errData.message ||
      errData.error ||
      `Could not create Neon Auth account (HTTP ${res.status}).`
  );
}

interface EarlyAccessSignupRow extends Record<string, unknown> {
  id: string;
  email: string;
  name: string | null;
  audience: string;
  roles: string | null;
  size: string | null;
  timing: string | null;
  idea: string | null;
  invited_at: string | null;
  invited_by: string | null;
  created_at: string;
  account_user_id?: string | null;
  last_active_at?: string | null;
  company_name?: string | null;
  board_count?: number | string | null;
  story_count?: number | string | null;
  workspace_name?: string | null;
}

export type EarlyAccessStatus = "waiting" | "invited" | "joined" | "active";

export function computeEarlyAccessStatus(row: EarlyAccessSignupRow): EarlyAccessStatus {
  const boards = Number(row.board_count ?? 0);
  const stories = Number(row.story_count ?? 0);
  if (boards > 0 || stories > 0) return "active";
  if (row.last_active_at) return "joined";
  if (row.invited_at) return "invited";
  return "waiting";
}

export default withErrorHandling(async function handler(
  req: Request,
  _context?: Context
): Promise<Response> {
  requireMethod(req, ["GET", "POST"]);
  const pathname = new URL(req.url).pathname.replace(/\/+$/, "");
  const method = req.method.toUpperCase();

  const claims = await verifyBearerToken(req);
  if (!claims) {
    throw new ApiError(401, "UNAUTHORIZED", "Authentication required.");
  }
  if (!isSuperAdminUser(claims.userId)) {
    throw new ApiError(403, "FORBIDDEN", "Super admin access required.");
  }

  // 1. GET /api/superadmin/early-access
  if (pathname === "/api/superadmin/early-access" && method === "GET") {
    const data = await withServiceContext(async (db) => {
      const actor = await syncAndLoadAccount(db, claims);
      if (actor.status !== "active") {
        throw new ApiError(403, "FORBIDDEN", "Account is not active.");
      }

      const res = await db.query<EarlyAccessSignupRow>(
        `SELECT e.id, e.email, e.name, e.audience, e.roles, e.size, e.timing, e.idea,
                e.invited_at, e.invited_by, e.created_at,
                a.user_id AS account_user_id,
                a.last_active_at,
                a.company_name,
                COALESCE(bstats.board_count, 0)::int AS board_count,
                COALESCE(sstats.story_count, 0)::int AS story_count,
                wstats.workspace_name
         FROM public.early_access_signups e
         LEFT JOIN public.accounts a
           ON lower(a.email) = lower(e.email)
         LEFT JOIN LATERAL (
           SELECT COUNT(*)::int AS board_count
           FROM public.boards b
           WHERE b.created_by = a.user_id
         ) bstats ON a.user_id IS NOT NULL
         LEFT JOIN LATERAL (
           SELECT COUNT(*)::int AS story_count
           FROM public.stories s
           WHERE s.submitted_by = a.user_id
         ) sstats ON a.user_id IS NOT NULL
         LEFT JOIN LATERAL (
           SELECT w.name AS workspace_name
           FROM public.workspace_members wm
           JOIN public.workspaces w ON w.id = wm.workspace_id
           WHERE wm.user_id = a.user_id
           ORDER BY w.is_personal DESC, w.created_at ASC
           LIMIT 1
         ) wstats ON a.user_id IS NOT NULL
         ORDER BY e.created_at DESC
         LIMIT 500`
      );

      const counts = { all: 0, waiting: 0, invited: 0, joined: 0, active: 0 };
      const signups = res.rows.map((row) => {
        const status = computeEarlyAccessStatus(row);
        counts.all += 1;
        counts[status] += 1;
        return {
          ...row,
          board_count: Number(row.board_count ?? 0),
          story_count: Number(row.story_count ?? 0),
          workspace_name: row.workspace_name || row.company_name || null,
          status,
        };
      });

      return { signups, counts };
    });
    return json(data, 200);
  }

  // 2. POST /api/superadmin/early-access/:id/invite
  const inviteMatch = pathname.match(
    /^\/api\/superadmin\/early-access\/([^/]+)\/invite$/
  );
  if (inviteMatch && method === "POST") {
    const signupId = decodeURIComponent(inviteMatch[1]);
    if (!UUID_RE.test(signupId)) {
      throw new ApiError(400, "BAD_REQUEST", "Invalid signup ID.");
    }

    const prep = await withServiceContext(async (db) => {
      const actor = await syncAndLoadAccount(db, claims);
      if (actor.status !== "active") {
        throw new ApiError(403, "FORBIDDEN", "Account is not active.");
      }

      const existingRes = await db.query<EarlyAccessSignupRow>(
        `SELECT id, email, name, audience, invited_at, invited_by, created_at
         FROM public.early_access_signups
         WHERE id = $1::uuid
         LIMIT 1`,
        [signupId]
      );
      const signup = existingRes.rows[0];
      if (!signup) {
        throw new ApiError(404, "NOT_FOUND", "Early access signup not found.");
      }

      const previous = { invitedAt: signup.invited_at, invitedBy: signup.invited_by };

      // Race-safe resend limit: claim the invite slot with a conditional UPDATE.
      // Two clicks at once can't both pass; only one row comes back.
      const claim = await db.query<{ id: string }>(
        `UPDATE public.early_access_signups
         SET invited_at = now(), invited_by = $2
         WHERE id = $1::uuid
           AND (invited_at IS NULL OR invited_at < now() - interval '24 hours')
         RETURNING id`,
        [signupId, actor.user_id]
      );
      if (claim.rows.length === 0) {
        throw new ApiError(
          429,
          "RATE_LIMITED",
          "You can resend an invite once every 24 hours."
        );
      }

      return { actor, signup, previous };
    });

    try {
      // 1. Create Neon Auth account first (open sign-up is off).
      await ensureNeonAuthUser({
        email: prep.signup.email,
        name: prep.signup.name,
      });

      // 2. Send the invite email. The slot is already claimed; it is released on failure.
      // TODO(agent4): replace this inline email with sendEarlyAccessInviteEmail from
      // _lib/email.ts once agent4's branch is on main. Keep the exact wording:
      // "You're invited to the Corkfolk beta. Sign in with this email address to get started."
      const signInUrl = `${getAppBaseUrl()}/login.html?email=${encodeURIComponent(prep.signup.email)}`;
      const greeting = prep.signup.name ? `Hi ${prep.signup.name},` : "Hi there,";
      const subject = "You're invited to the Corkfolk beta";
      const heading = "You're invited to Corkfolk";
      const bodyLine =
        "You're invited to the Corkfolk beta. Sign in with this email address to get started.";
      const cta = { label: "Sign in to Corkfolk", url: signInUrl };
      const footerNote =
        "You got this email because you asked for early access on Corkfolk.";

      const emailRes = await sendTransactionalEmail({
        to: prep.signup.email,
        subject,
        text: renderEmailText({
          heading,
          paragraphs: [greeting, bodyLine],
          cta,
          footerNote,
        }),
        html: renderEmailLayout({
          preheader: "You're invited to the Corkfolk beta.",
          heading,
          bodyHtml: `<p style="margin:0 0 14px 0;">${greeting}</p><p style="margin:0 0 14px 0;">${bodyLine}</p>`,
          cta,
          footerNote,
        }),
        template: "early-access-invite",
      });

      if (!emailRes.sent) {
        throw new ApiError(
          502,
          "SERVICE_UNAVAILABLE",
          emailRes.error || "Could not send invite email."
        );
      }
    } catch (err) {
      // Release the claimed slot so a failed send doesn't count as Invited.
      await withServiceContext((db) =>
        db.query(
          `UPDATE public.early_access_signups
           SET invited_at = $2, invited_by = $3
           WHERE id = $1::uuid AND invited_by = $4`,
          [signupId, prep.previous.invitedAt, prep.previous.invitedBy, prep.actor.user_id]
        )
      ).catch(() => {});
      throw err;
    }

    // 3. Sent: log to platform_audit_log and return the fresh row.
    const updated = await withServiceContext(async (db) => {
      const upd = await db.query<EarlyAccessSignupRow>(
        `SELECT id, email, name, audience, roles, size, timing, idea,
                invited_at, invited_by, created_at
         FROM public.early_access_signups
         WHERE id = $1::uuid`,
        [signupId]
      );

      await db.query(
        `INSERT INTO public.platform_audit_log (actor_id, actor_email, action, target_type, target_id, reason, meta)
         VALUES ($1, $2, 'early_access.invite', 'early_access_signup', $3, 'Invited to Corkfolk beta', $4::jsonb)`,
        [
          prep.actor.user_id,
          prep.actor.email,
          signupId,
          JSON.stringify({ email: prep.signup.email }),
        ]
      );

      return upd.rows[0];
    });

    return json({ ok: true, signup: updated }, 200);
  }

  throw new ApiError(404, "NOT_FOUND", "Early access endpoint not found.");
});
