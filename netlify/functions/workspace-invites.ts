import crypto from "node:crypto";
import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import { syncAndLoadAccount, verifyBearerToken, withRequestAuth } from "./_lib/auth";
import { withServiceContext, withUserContext, type DbClient } from "./_lib/db";
import { getAppBaseUrl, sendWorkspaceInviteEmail } from "./_lib/email";
import { assertWithinLimit } from "./_lib/entitlements";
import { writeWorkspaceAudit } from "./_lib/audit";
import {
  ApiError,
  json,
  parseJson,
  requireMethod,
  sha256Hex,
  withErrorHandling,
} from "./_lib/http";
import {
  loadWorkspacePolicyContext,
  requirePolicy,
  type WorkspaceRole,
} from "./_lib/policy";

export const config: Config = {
  path: [
    "/api/workspaces/:id/invites",
    "/api/workspaces/:id/invites/:inviteId",
    "/api/workspaces/:id/invites/:inviteId/resend",
    "/api/workspaces/:id/invites/:inviteId/link",
    "/api/workspace-invites/accept",
  ],
  method: ["GET", "POST", "DELETE"],
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const INVITE_TTL_DAYS = 7;

const createPendingInviteSchema = z.object({
  email: z.string().trim().email().max(254),
  role: z.enum(["admin", "editor", "contributor", "viewer"]).default("editor"),
});

const acceptInviteSchema = z.object({
  token: z.string().trim().min(16).max(256),
});

interface PendingInviteRow extends Record<string, unknown> {
  id: string;
  workspace_id: string;
  email: string;
  role: WorkspaceRole;
  token_hash?: string;
  invited_by: string;
  expires_at: string;
  accepted_at: string | null;
  created_at: string;
}

interface WorkspaceRow extends Record<string, unknown> {
  id: string;
  name: string;
  slug: string;
}

function parseRoute(req: Request):
  | { kind: "accept" }
  | { kind: "list_or_create"; workspaceId: string }
  | { kind: "delete"; workspaceId: string; inviteId: string }
  | { kind: "resend"; workspaceId: string; inviteId: string }
  | { kind: "link"; workspaceId: string; inviteId: string } {
  const pathname = new URL(req.url).pathname.replace(/\/+$/, "");
  if (pathname === "/api/workspace-invites/accept") {
    return { kind: "accept" };
  }
  const resendMatch = pathname.match(
    /^\/api\/workspaces\/([^/]+)\/invites\/([^/]+)\/(resend|link)$/
  );
  if (resendMatch) {
    return {
      kind: resendMatch[3] === "link" ? "link" : "resend",
      workspaceId: decodeURIComponent(resendMatch[1]),
      inviteId: decodeURIComponent(resendMatch[2]),
    };
  }
  const itemMatch = pathname.match(/^\/api\/workspaces\/([^/]+)\/invites\/([^/]+)$/);
  if (itemMatch) {
    return {
      kind: "delete",
      workspaceId: decodeURIComponent(itemMatch[1]),
      inviteId: decodeURIComponent(itemMatch[2]),
    };
  }
  const colMatch = pathname.match(/^\/api\/workspaces\/([^/]+)\/invites$/);
  if (colMatch) {
    return {
      kind: "list_or_create",
      workspaceId: decodeURIComponent(colMatch[1]),
    };
  }
  throw new ApiError(404, "NOT_FOUND", "Workspace invite endpoint not found.");
}

async function resolveWorkspace(
  db: DbClient,
  idOrSlug: string,
  userId: string
): Promise<WorkspaceRow> {
  const isUuid = UUID_RE.test(idOrSlug);
  const res = await db.query<WorkspaceRow>(
    `SELECT w.id, w.name, w.slug
     FROM public.workspaces w
     JOIN public.workspace_members wm
       ON wm.workspace_id = w.id AND wm.user_id = $2
     WHERE ${isUuid ? "w.id = $1::uuid" : "w.slug = $1"}
     LIMIT 1`,
    [idOrSlug, userId]
  );
  const ws = res.rows[0];
  if (!ws) {
    throw new ApiError(404, "NOT_FOUND", "Workspace not found.");
  }
  return ws;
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

  const method = req.method.toUpperCase();
  const route = parseRoute(req);

  if (route.kind === "accept") {
    if (method !== "POST") {
      throw new ApiError(405, "METHOD_NOT_ALLOWED", "Use POST.");
    }
    const body = await parseJson(req, acceptInviteSchema);
    const tokenHash = sha256Hex(body.token);

    // Ensure caller has an active account row first
    await withUserContext(claims.userId, async (db) => {
      const account = await syncAndLoadAccount(db, claims);
      if (account.status === "banned") {
        throw new ApiError(403, "FORBIDDEN", "This account has been banned.");
      }
      if (account.status !== "active") {
        throw new ApiError(403, "FORBIDDEN", "This account is suspended.");
      }
    });

    const accepted = await withServiceContext(async (db) => {
      const invRes = await db.query<PendingInviteRow & { workspace_name: string }>(
        `SELECT i.id, i.workspace_id, i.email, i.role, i.invited_by, i.expires_at,
                i.accepted_at, i.created_at, w.name AS workspace_name
         FROM public.workspace_pending_invites i
         JOIN public.workspaces w ON w.id = i.workspace_id
         WHERE i.token_hash = $1
         LIMIT 1`,
        [tokenHash]
      );
      const invite = invRes.rows[0];
      if (!invite) {
        throw new ApiError(404, "NOT_FOUND", "Invite link is invalid.");
      }
      if (invite.accepted_at) {
        throw new ApiError(409, "CONFLICT", "This invite has already been accepted.");
      }
      if (new Date(invite.expires_at).getTime() <= Date.now()) {
        throw new ApiError(410, "BAD_REQUEST", "This invite link has expired.");
      }
      if (claims.email.toLowerCase() !== invite.email.toLowerCase()) {
        throw new ApiError(
          403,
          "FORBIDDEN",
          "This invite was sent to a different email address."
        );
      }

      await assertWithinLimit(db, invite.workspace_id, "seats", 1);

      await db.query(
        `INSERT INTO public.workspace_members (workspace_id, user_id, role, invited_by)
         VALUES ($1::uuid, $2, $3::public.workspace_role, $4)
         ON CONFLICT (workspace_id, user_id) DO NOTHING`,
        [invite.workspace_id, claims.userId, invite.role, invite.invited_by]
      );

      await db.query(
        `UPDATE public.workspace_pending_invites
         SET accepted_at = now(), accepted_by = $2
         WHERE id = $1::uuid`,
        [invite.id, claims.userId]
      );

      return {
        workspaceId: invite.workspace_id,
        workspaceName: invite.workspace_name,
        role: invite.role,
      };
    });

    return json({ ok: true, ...accepted }, 200);
  }

  if (route.kind === "list_or_create" && method === "GET") {
    const data = await withRequestAuth(req, { requireActive: true }, async (db, user) => {
      const ws = await resolveWorkspace(db, route.workspaceId, user.userId);
      const { user: policyUser, workspaceStatus } =
        await loadWorkspacePolicyContext(db, {
          userId: user.userId,
          workspaceId: ws.id,
          accountStatus: user.account.status,
        });
      requirePolicy(policyUser, "member.invite", {
        workspaceId: ws.id,
        workspaceStatus,
        targetNewRole: "viewer",
      });

      const res = await db.query<PendingInviteRow>(
        `SELECT id, workspace_id, email, role, invited_by, expires_at, accepted_at, created_at
         FROM public.workspace_pending_invites
         WHERE workspace_id = $1::uuid AND accepted_at IS NULL
         ORDER BY created_at DESC`,
        [ws.id]
      );
      return { invites: res.rows };
    });
    return json(data, 200);
  }

  if (route.kind === "list_or_create" && method === "POST") {
    const body = await parseJson(req, createPendingInviteSchema);
    const rawToken = crypto.randomBytes(32).toString("base64url");
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = new Date(
      Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000
    ).toISOString();

    const data = await withRequestAuth(req, { requireActive: true }, async (db, user) => {
      const ws = await resolveWorkspace(db, route.workspaceId, user.userId);
      const { user: policyUser, workspaceStatus } =
        await loadWorkspacePolicyContext(db, {
          userId: user.userId,
          workspaceId: ws.id,
          accountStatus: user.account.status,
        });
      requirePolicy(policyUser, "member.invite", {
        workspaceId: ws.id,
        workspaceStatus,
        targetNewRole: body.role,
      });

      const emailLower = body.email.toLowerCase();
      const alreadyMember = await withServiceContext(async (svc) => {
        const r = await svc.query<{ user_id: string }>(
          `SELECT wm.user_id FROM public.workspace_members wm
           JOIN public.accounts a ON a.user_id = wm.user_id
           WHERE wm.workspace_id = $1::uuid AND lower(a.email) = $2
           LIMIT 1`,
          [ws.id, emailLower]
        );
        return r.rows.length > 0;
      });
      if (alreadyMember) {
        throw new ApiError(409, "CONFLICT", "That person is already in this workspace.");
      }
      const dup = await db.query<{ id: string }>(
        `SELECT id FROM public.workspace_pending_invites
         WHERE workspace_id = $1::uuid AND lower(email) = $2 AND accepted_at IS NULL
         LIMIT 1`,
        [ws.id, emailLower]
      );
      if (dup.rows.length > 0) {
        throw new ApiError(
          409,
          "CONFLICT",
          "There is already an invite waiting for that email. Use Resend instead."
        );
      }

      await assertWithinLimit(db, ws.id, "seats", 1);

      const ins = await db.query<PendingInviteRow>(
        `INSERT INTO public.workspace_pending_invites (
           workspace_id, email, role, token_hash, invited_by, expires_at
         )
         VALUES ($1::uuid, $2, $3::public.workspace_role, $4, $5, $6)
         RETURNING id, workspace_id, email, role, invited_by, expires_at, accepted_at, created_at`,
        [ws.id, emailLower, body.role, tokenHash, user.userId, expiresAt]
      );

      await writeWorkspaceAudit({
        actorUserId: user.userId,
        actorEmail: user.email,
        action: "workspace.invite_create",
        targetType: "workspace_invite",
        targetId: ins.rows[0].id,
        workspaceId: ws.id,
        meta: { email: emailLower, role: body.role },
      });

      return {
        invite: ins.rows[0],
        workspaceName: ws.name,
        inviterName: user.displayName || user.email || "A teammate",
      };
    });

    const acceptUrl = `${getAppBaseUrl()}/accept-invite.html?token=${encodeURIComponent(rawToken)}`;
    await sendWorkspaceInviteEmail({
      to: body.email.toLowerCase(),
      inviterName: data.inviterName,
      workspaceName: data.workspaceName,
      role: data.invite.role,
      acceptUrl,
    }).catch(() => {});

    return json({ invite: data.invite, acceptUrl }, 201);
  }

  if ((route.kind === "resend" || route.kind === "link") && method === "POST") {
    if (!UUID_RE.test(route.inviteId)) {
      throw new ApiError(400, "BAD_REQUEST", "Invalid invite ID.");
    }
    const sendEmail = route.kind === "resend";
    const rawToken = crypto.randomBytes(32).toString("base64url");
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = new Date(
      Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000
    ).toISOString();

    const data = await withRequestAuth(req, { requireActive: true }, async (db, user) => {
      const ws = await resolveWorkspace(db, route.workspaceId, user.userId);
      const { user: policyUser, workspaceStatus } =
        await loadWorkspacePolicyContext(db, {
          userId: user.userId,
          workspaceId: ws.id,
          accountStatus: user.account.status,
        });
      // Gate on the invite's own role, so an Admin cannot re-issue an Admin invite.
      requirePolicy(policyUser, "member.invite", {
        workspaceId: ws.id,
        workspaceStatus,
        targetNewRole: "viewer",
      });
      const existing = await db.query<{ role: WorkspaceRole }>(
        `SELECT role FROM public.workspace_pending_invites
         WHERE id = $1::uuid AND workspace_id = $2::uuid AND accepted_at IS NULL`,
        [route.inviteId, ws.id]
      );
      if (!existing.rows[0]) {
        throw new ApiError(404, "NOT_FOUND", "Pending invite not found.");
      }
      requirePolicy(policyUser, "member.invite", {
        workspaceId: ws.id,
        workspaceStatus,
        targetNewRole: existing.rows[0].role,
      });

      const upd = await db.query<PendingInviteRow>(
        `UPDATE public.workspace_pending_invites
         SET token_hash = $3, expires_at = $4
         WHERE id = $1::uuid AND workspace_id = $2::uuid AND accepted_at IS NULL
         RETURNING id, workspace_id, email, role, invited_by, expires_at, accepted_at, created_at`,
        [route.inviteId, ws.id, tokenHash, expiresAt]
      );
      const updated = upd.rows[0];
      if (!updated) {
        throw new ApiError(404, "NOT_FOUND", "Pending invite not found.");
      }

      await writeWorkspaceAudit({
        actorUserId: user.userId,
        actorEmail: user.email,
        action: sendEmail ? "workspace.invite_resend" : "workspace.invite_link",
        targetType: "workspace_invite",
        targetId: updated.id,
        workspaceId: ws.id,
        meta: { email: updated.email, role: updated.role },
      });

      return {
        invite: updated,
        workspaceName: ws.name,
        inviterName: user.displayName || user.email || "A teammate",
      };
    });

    const acceptUrl = `${getAppBaseUrl()}/accept-invite.html?token=${encodeURIComponent(rawToken)}`;
    if (sendEmail) {
      await sendWorkspaceInviteEmail({
        to: data.invite.email,
        inviterName: data.inviterName,
        workspaceName: data.workspaceName,
        role: data.invite.role,
        acceptUrl,
      }).catch(() => {});
    }

    return json({ invite: data.invite, acceptUrl }, 200);
  }

  if (route.kind === "delete" && method === "DELETE") {
    if (!UUID_RE.test(route.inviteId)) {
      throw new ApiError(400, "BAD_REQUEST", "Invalid invite ID.");
    }
    const deleted = await withRequestAuth(req, { requireActive: true }, async (db, user) => {
      const ws = await resolveWorkspace(db, route.workspaceId, user.userId);
      const { user: policyUser, workspaceStatus } =
        await loadWorkspacePolicyContext(db, {
          userId: user.userId,
          workspaceId: ws.id,
          accountStatus: user.account.status,
        });
      requirePolicy(policyUser, "member.invite", {
        workspaceId: ws.id,
        workspaceStatus,
        targetNewRole: "viewer",
      });

      const res = await db.query<{ id: string; email: string; role: WorkspaceRole }>(
        `DELETE FROM public.workspace_pending_invites
         WHERE id = $1::uuid AND workspace_id = $2::uuid AND accepted_at IS NULL
         RETURNING id, email, role`,
        [route.inviteId, ws.id]
      );
      if (res.rows.length === 0) {
        throw new ApiError(404, "NOT_FOUND", "Pending invite not found.");
      }
      await writeWorkspaceAudit({
        actorUserId: user.userId,
        actorEmail: user.email,
        action: "workspace.invite_revoke",
        targetType: "workspace_invite",
        targetId: res.rows[0].id,
        workspaceId: ws.id,
        meta: { email: res.rows[0].email, role: res.rows[0].role },
      });
      return { ok: true, id: res.rows[0].id };
    });
    return json(deleted, 200);
  }

  throw new ApiError(405, "METHOD_NOT_ALLOWED", "Unsupported method for this route.");
});
