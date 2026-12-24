import crypto from "node:crypto";
import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import { verifyBearerToken, withRequestAuth } from "./_lib/auth";
import { writeWorkspaceAudit } from "./_lib/audit";
import { withServiceContext, type DbClient } from "./_lib/db";
import { getAppBaseUrl, sendWorkspaceInviteEmail } from "./_lib/email";
import {
  assertWithinLimit,
  getWorkspaceUsageSummary,
  type WorkspaceUsageSummary,
} from "./_lib/entitlements";
import {
  ApiError,
  errorResponse,
  json,
  parseJson,
  requireMethod,
} from "./_lib/http";
import {
  loadWorkspacePolicyContext,
  requirePolicy,
  type WorkspaceRole,
  type WorkspaceStatus,
} from "./_lib/policy";
import { consumeRateLimit } from "./_lib/turnstile";

export const config: Config = {
  path: [
    "/api/workspaces",
    "/api/workspaces/:id",
    "/api/workspaces/:id/members",
    "/api/workspaces/:id/members/:userId",
    "/api/workspaces/:id/transfer",
  ],
  method: ["GET", "POST", "PATCH", "DELETE"],
};

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WORKSPACE_SLUG_REGEX = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;
const ASSIGNABLE_ROLES = ["admin", "editor", "contributor", "viewer"] as const;

const createWorkspaceSchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z
    .string()
    .trim()
    .regex(
      WORKSPACE_SLUG_REGEX,
      "Slug must be 3-64 lowercase ASCII letters, digits, or hyphens."
    )
    .optional(),
});

const inviteMemberSchema = z.object({
  email: z.string().trim().email().max(254),
  role: z.enum(ASSIGNABLE_ROLES).optional().default("editor"),
});

const changeRoleSchema = z.object({
  role: z.enum(ASSIGNABLE_ROLES),
});

const transferSchema = z
  .object({
    targetUserId: z.string().trim().min(1).max(256).optional(),
    userId: z.string().trim().min(1).max(256).optional(),
  })
  .refine((v) => Boolean(v.targetUserId || v.userId), {
    message: "targetUserId is required.",
  });

interface WorkspaceListRow extends Record<string, unknown> {
  id: string;
  name: string;
  slug: string;
  owner_user_id: string;
  plan_key: string;
  status: WorkspaceStatus;
  is_personal: boolean;
  grace_until: string | null;
  created_at: string;
  my_role: WorkspaceRole;
}

interface WorkspaceMemberRow extends Record<string, unknown> {
  user_id: string;
  role: WorkspaceRole;
  invited_by: string | null;
  created_at: string;
  email: string;
  display_name: string | null;
  status: string;
}

interface TargetAccountRow extends Record<string, unknown> {
  user_id: string;
  email: string;
  display_name: string | null;
  status: string;
}

function generateWorkspaceSlug(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  const suffix = crypto.randomBytes(3).toString("hex");
  const candidate = base.length >= 3 ? `${base}-${suffix}` : `ws-${suffix}`;
  return candidate.replace(/^-+|-+$/g, "");
}

function formatSummary(summary: WorkspaceUsageSummary) {
  return {
    limits: {
      boards: summary.metrics.boards.limit,
      seats: summary.metrics.seats.limit,
      stories: summary.metrics.stories.limit,
      media: summary.metrics.media.limit,
      storage_bytes: summary.metrics.storage_bytes.limit,
      invite_links: summary.metrics.active_invite_links.limit,
      active_invite_links: summary.metrics.active_invite_links.limit,
    },
    usage: {
      boards: summary.metrics.boards.used,
      seats: summary.metrics.seats.used,
      stories: summary.metrics.stories.used,
      media: summary.metrics.media.used,
      storage_bytes: summary.metrics.storage_bytes.used,
      invite_links: summary.metrics.active_invite_links.used,
      active_invite_links: summary.metrics.active_invite_links.used,
    },
    features: summary.features,
    unlimited: summary.unlimited,
    anyWarning80: summary.anyWarning80,
    anyAtLimit: summary.anyAtLimit,
  };
}

async function resolveWorkspaceForUser(
  db: DbClient,
  idOrSlug: string,
  userId: string
): Promise<WorkspaceListRow> {
  const byUuid = UUID_REGEX.test(idOrSlug);
  const res = await db.query<WorkspaceListRow>(
    `SELECT w.id, w.name, w.slug, w.owner_user_id, w.plan_key, w.status,
            w.is_personal, w.grace_until, w.created_at, wm.role AS my_role
     FROM public.workspaces w
     JOIN public.workspace_members wm
       ON wm.workspace_id = w.id AND wm.user_id = $2
     WHERE ${byUuid ? "w.id = $1::uuid" : "w.slug = $1"}
     LIMIT 1`,
    [idOrSlug, userId]
  );

  const row = res.rows[0];
  if (!row) {
    throw new ApiError(404, "NOT_FOUND", "Workspace not found.");
  }
  return row;
}

function parseWorkspacePath(req: Request): {
  kind: "collection" | "detail" | "members" | "member_item" | "transfer";
  workspaceId?: string;
  targetUserId?: string;
} {
  let pathname: string;
  try {
    pathname = new URL(req.url).pathname;
  } catch {
    throw new ApiError(400, "BAD_REQUEST", "Invalid request URL.");
  }

  const trimmed = pathname.replace(/\/+$/, "");
  if (trimmed === "/api/workspaces") {
    return { kind: "collection" };
  }

  const transferMatch = trimmed.match(/^\/api\/workspaces\/([^/]+)\/transfer$/);
  if (transferMatch) {
    return {
      kind: "transfer",
      workspaceId: decodeURIComponent(transferMatch[1]).trim(),
    };
  }

  const memberItemMatch = trimmed.match(
    /^\/api\/workspaces\/([^/]+)\/members\/([^/]+)$/
  );
  if (memberItemMatch) {
    return {
      kind: "member_item",
      workspaceId: decodeURIComponent(memberItemMatch[1]).trim(),
      targetUserId: decodeURIComponent(memberItemMatch[2]).trim(),
    };
  }

  const membersMatch = trimmed.match(/^\/api\/workspaces\/([^/]+)\/members$/);
  if (membersMatch) {
    return {
      kind: "members",
      workspaceId: decodeURIComponent(membersMatch[1]).trim(),
    };
  }

  const detailMatch = trimmed.match(/^\/api\/workspaces\/([^/]+)$/);
  if (detailMatch) {
    return {
      kind: "detail",
      workspaceId: decodeURIComponent(detailMatch[1]).trim(),
    };
  }

  throw new ApiError(404, "NOT_FOUND", "Workspace endpoint not found.");
}

export default async function handler(
  req: Request,
  _context?: Context
): Promise<Response> {
  try {
    requireMethod(req, ["GET", "POST", "PATCH", "DELETE"]);
    const claims = await verifyBearerToken(req);
    if (!claims) {
      throw new ApiError(401, "UNAUTHORIZED", "Authentication required.");
    }
    const method = req.method.toUpperCase();
    const route = parseWorkspacePath(req);

    // 1. GET /api/workspaces (list caller's workspaces)
    if (route.kind === "collection" && method === "GET") {
      const data = await withRequestAuth(
        req,
        { requireActive: true },
        async (db, user) => {
          const listRes = await db.query<WorkspaceListRow>(
            `SELECT w.id, w.name, w.slug, w.owner_user_id, w.plan_key, w.status,
                    w.is_personal, w.grace_until, w.created_at, wm.role AS my_role
             FROM public.workspaces w
             JOIN public.workspace_members wm
               ON wm.workspace_id = w.id AND wm.user_id = $1
             ORDER BY w.is_personal DESC, w.created_at ASC`,
            [user.userId]
          );

          const workspaces = await Promise.all(
            listRes.rows.map(async (ws) => {
              const summary = await getWorkspaceUsageSummary(db, ws.id);
              const formatted = formatSummary(summary);
              return {
                id: ws.id,
                name: ws.name,
                slug: ws.slug,
                owner_user_id: ws.owner_user_id,
                plan_key: ws.plan_key,
                status: ws.status,
                is_personal: Boolean(ws.is_personal),
                grace_until: ws.grace_until,
                created_at: ws.created_at,
                my_role: ws.my_role,
                ...formatted,
              };
            })
          );

          return { workspaces };
        }
      );
      return json(data, 200);
    }

    // 2. POST /api/workspaces (create new workspace, owner = caller)
    if (route.kind === "collection" && method === "POST") {
      const body = await parseJson(req, createWorkspaceSchema);
      const data = await withRequestAuth(
        req,
        { requireActive: true },
        async (db, user) => {
          await consumeRateLimit(
            `workspace-create:user:${user.userId}`,
            5,
            600
          );

          const slug = body.slug || generateWorkspaceSlug(body.name);
          const wsRes = await db.query<{
            id: string;
            name: string;
            slug: string;
            owner_user_id: string;
            plan_key: string;
            status: WorkspaceStatus;
            is_personal: boolean;
            grace_until: string | null;
            created_at: string;
          }>(
            `INSERT INTO public.workspaces (
               name, slug, owner_user_id, plan_key, status, is_personal
             )
             VALUES ($1, $2, $3, 'free', 'active', false)
             RETURNING id, name, slug, owner_user_id, plan_key, status, is_personal, grace_until, created_at`,
            [body.name, slug, user.userId]
          );
          const ws = wsRes.rows[0];

          await db.query(
            `INSERT INTO public.workspace_members (workspace_id, user_id, role, invited_by)
             VALUES ($1::uuid, $2, 'owner', $2)`,
            [ws.id, user.userId]
          );

          const summary = await getWorkspaceUsageSummary(db, ws.id);
          return {
            workspace: {
              ...ws,
              is_personal: Boolean(ws.is_personal),
              my_role: "owner" as WorkspaceRole,
              ...formatSummary(summary),
            },
          };
        }
      );
      return json(data, 201);
    }

    // 3. GET /api/workspaces/:id (workspace details, usage, members)
    if (route.kind === "detail" && method === "GET" && route.workspaceId) {
      const targetKey = route.workspaceId;
      const data = await withRequestAuth(
        req,
        { requireActive: true },
        async (db, user) => {
          const ws = await resolveWorkspaceForUser(db, targetKey, user.userId);
          const { user: policyUser, workspaceStatus } =
            await loadWorkspacePolicyContext(db, {
              userId: user.userId,
              workspaceId: ws.id,
              accountStatus: user.account.status,
            });
          requirePolicy(policyUser, "board.view_private", {
            workspaceId: ws.id,
            workspaceStatus,
          });

          const summary = await getWorkspaceUsageSummary(db, ws.id);
          const formatted = formatSummary(summary);

          // Scoped service lookup for member directory names/emails (accounts RLS is self-only)
          const members = await withServiceContext(async (svc) => {
            const mRes = await svc.query<WorkspaceMemberRow>(
              `SELECT wm.user_id, wm.role, wm.invited_by, wm.created_at,
                      a.email, a.display_name, a.status
               FROM public.workspace_members wm
               JOIN public.accounts a ON a.user_id = wm.user_id
               WHERE wm.workspace_id = $1::uuid
               ORDER BY CASE wm.role
                 WHEN 'owner' THEN 0
                 WHEN 'admin' THEN 1
                 WHEN 'editor' THEN 2
                 WHEN 'contributor' THEN 3
                 ELSE 4
               END, wm.created_at ASC`,
              [ws.id]
            );
            return mRes.rows.map((m) => ({
              user_id: m.user_id,
              userId: m.user_id,
              email: m.email,
              display_name: m.display_name,
              displayName: m.display_name,
              role: m.role,
              status: m.status,
              invited_by: m.invited_by,
              created_at: m.created_at,
            }));
          });

          const boardsRes = await db.query<{
            id: string;
            slug: string;
            title: string;
            tagline: string;
            visibility: string;
            status: string;
            created_at: string;
            pending_review_count: number;
            published_count: number;
          }>(
            `SELECT b.id, b.slug, b.title, b.tagline, b.visibility, b.status, b.created_at,
                    COUNT(s.id) FILTER (WHERE s.status = 'pending_review')::int AS pending_review_count,
                    COUNT(s.id) FILTER (WHERE s.status = 'published')::int AS published_count
             FROM public.boards b
             LEFT JOIN public.stories s ON s.board_id = b.id
             WHERE b.workspace_id = $1::uuid
             GROUP BY b.id
             ORDER BY b.created_at DESC`,
            [ws.id]
          );

          const boards = (boardsRes?.rows ?? []).map((b) => ({
            id: b.id,
            slug: b.slug,
            title: b.title,
            tagline: b.tagline,
            visibility: b.visibility,
            status: b.status,
            created_at: b.created_at,
            pending_review_count: Number(b.pending_review_count ?? 0),
            published_count: Number(b.published_count ?? 0),
          }));

          const pendingReviewCount = boards.reduce(
            (sum, b) => sum + b.pending_review_count,
            0
          );

          const myStoriesRes = await db.query<{
            id: string;
            board_id: string;
            board_slug: string;
            board_title: string;
            quote: string;
            byline: string;
            status: string;
            created_at: string;
          }>(
            `SELECT s.id, s.board_id, b.slug AS board_slug, b.title AS board_title,
                    s.quote, s.byline, s.status, s.created_at
             FROM public.stories s
             JOIN public.boards b ON b.id = s.board_id
             WHERE b.workspace_id = $1::uuid AND s.created_by = $2
             ORDER BY s.created_at DESC
             LIMIT 50`,
            [ws.id, user.userId]
          );

          const myStories = myStoriesRes?.rows ?? [];

          const workspace = {
            id: ws.id,
            name: ws.name,
            slug: ws.slug,
            owner_user_id: ws.owner_user_id,
            plan_key: ws.plan_key,
            status: ws.status,
            is_personal: Boolean(ws.is_personal),
            grace_until: ws.grace_until,
            created_at: ws.created_at,
            my_role: ws.my_role,
            ...formatted,
            members,
            boards,
            pendingReviewCount,
            myStories,
          };

          return {
            workspace,
            members,
            boards,
            pendingReviewCount,
            myStories,
            ...formatted,
          };
        }
      );
      return json(data, 200);
    }

    // 4. POST /api/workspaces/:id/members (invite member by email; checks policy + seat limit)
    if (route.kind === "members" && method === "POST" && route.workspaceId) {
      const targetKey = route.workspaceId;
      const body = await parseJson(req, inviteMemberSchema);

      const data = await withRequestAuth(
        req,
        { requireActive: true },
        async (db, user) => {
          const ws = await resolveWorkspaceForUser(db, targetKey, user.userId);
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

          await assertWithinLimit(db, ws.id, "seats", 1);

          // Anti-enumeration: identical generic 400 if account is missing, suspended, or banned
          const targetAccount = await withServiceContext(async (svc) => {
            const accRes = await svc.query<TargetAccountRow>(
              `SELECT user_id, email, display_name, status
               FROM public.accounts
               WHERE lower(email) = lower($1)
               LIMIT 1`,
              [body.email]
            );
            return accRes.rows[0] ?? null;
          });

          if (!targetAccount || targetAccount.status !== "active") {
            throw new ApiError(
              400,
              "BAD_REQUEST",
              "Unable to add that account. Ask them to sign in to Corkfolk first."
            );
          }

          const existingRes = await db.query<{ role: WorkspaceRole }>(
            `SELECT role FROM public.workspace_members
             WHERE workspace_id = $1::uuid AND user_id = $2`,
            [ws.id, targetAccount.user_id]
          );
          if (existingRes.rows.length > 0) {
            throw new ApiError(
              409,
              "CONFLICT",
              "This user is already a member of the workspace."
            );
          }

          const insRes = await db.query<{
            workspace_id: string;
            user_id: string;
            role: WorkspaceRole;
            invited_by: string | null;
            created_at: string;
          }>(
            `INSERT INTO public.workspace_members (workspace_id, user_id, role, invited_by)
             VALUES ($1::uuid, $2, $3::public.workspace_role, $4)
             RETURNING workspace_id, user_id, role, invited_by, created_at`,
            [ws.id, targetAccount.user_id, body.role, user.userId]
          );
          const inserted = insRes.rows[0];

          await writeWorkspaceAudit({
            actorUserId: user.userId,
            actorEmail: user.email,
            action: "workspace.member_add",
            targetType: "workspace_member",
            targetId: inserted.user_id,
            workspaceId: ws.id,
            meta: { role: inserted.role },
          });

          await sendWorkspaceInviteEmail({
            to: targetAccount.email,
            inviterName: user.displayName || user.email || "A teammate",
            workspaceName: ws.name,
            role: inserted.role,
            acceptUrl: `${getAppBaseUrl()}/workspace.html`,
          }).catch(() => {});

          return {
            member: {
              user_id: inserted.user_id,
              userId: inserted.user_id,
              email: targetAccount.email,
              display_name: targetAccount.display_name,
              displayName: targetAccount.display_name,
              role: inserted.role,
              status: targetAccount.status,
              invited_by: inserted.invited_by,
              created_at: inserted.created_at,
            },
          };
        }
      );
      return json(data, 201);
    }

    // 5. PATCH /api/workspaces/:id/members/:userId (change role)
    if (
      route.kind === "member_item" &&
      method === "PATCH" &&
      route.workspaceId &&
      route.targetUserId
    ) {
      const targetKey = route.workspaceId;
      const targetUserId = route.targetUserId;
      const body = await parseJson(req, changeRoleSchema);

      const data = await withRequestAuth(
        req,
        { requireActive: true },
        async (db, user) => {
          const ws = await resolveWorkspaceForUser(db, targetKey, user.userId);
          const { user: policyUser, workspaceStatus } =
            await loadWorkspacePolicyContext(db, {
              userId: user.userId,
              workspaceId: ws.id,
              accountStatus: user.account.status,
            });

          const targetRes = await db.query<{ role: WorkspaceRole }>(
            `SELECT role FROM public.workspace_members
             WHERE workspace_id = $1::uuid AND user_id = $2`,
            [ws.id, targetUserId]
          );
          const target = targetRes.rows[0];
          if (!target) {
            throw new ApiError(404, "NOT_FOUND", "Workspace member not found.");
          }

          requirePolicy(policyUser, "member.change_role", {
            workspaceId: ws.id,
            workspaceStatus,
            targetUserId,
            targetCurrentRole: target.role,
            targetNewRole: body.role,
          });

          const updRes = await db.query<{
            user_id: string;
            role: WorkspaceRole;
            updated_at: string;
          }>(
            `UPDATE public.workspace_members
             SET role = $3::public.workspace_role
             WHERE workspace_id = $1::uuid AND user_id = $2
             RETURNING user_id, role, updated_at`,
            [ws.id, targetUserId, body.role]
          );

          await writeWorkspaceAudit({
            actorUserId: user.userId,
            actorEmail: user.email,
            action: "workspace.member_role_change",
            targetType: "workspace_member",
            targetId: targetUserId,
            workspaceId: ws.id,
            meta: { from: target.role, to: body.role },
          });

          return {
            member: {
              user_id: updRes.rows[0]?.user_id ?? targetUserId,
              userId: updRes.rows[0]?.user_id ?? targetUserId,
              role: updRes.rows[0]?.role ?? body.role,
              updated_at: updRes.rows[0]?.updated_at ?? new Date().toISOString(),
            },
          };
        }
      );
      return json(data, 200);
    }

    // 6. DELETE /api/workspaces/:id/members/:userId (remove member)
    if (
      route.kind === "member_item" &&
      method === "DELETE" &&
      route.workspaceId &&
      route.targetUserId
    ) {
      const targetKey = route.workspaceId;
      const targetUserId = route.targetUserId;
      const reqUrl = new URL(req.url);
      let storyAction = reqUrl.searchParams.get("storyAction") || "";
      if (!storyAction && req.headers.get("content-type")?.includes("application/json")) {
        const body = await req.json().catch(() => ({})) as { storyAction?: string };
        storyAction = String(body?.storyAction || "");
      }
      if (storyAction && !["keep", "archive"].includes(storyAction)) {
        throw new ApiError(
          400,
          "BAD_REQUEST",
          "storyAction must be 'keep' or 'archive'."
        );
      }
      if (!storyAction) {
        storyAction = "keep";
      }

      const data = await withRequestAuth(
        req,
        { requireActive: true },
        async (db, user) => {
          const ws = await resolveWorkspaceForUser(db, targetKey, user.userId);
          const { user: policyUser, workspaceStatus } =
            await loadWorkspacePolicyContext(db, {
              userId: user.userId,
              workspaceId: ws.id,
              accountStatus: user.account.status,
            });

          const targetRes = await db.query<{ role: WorkspaceRole }>(
            `SELECT role FROM public.workspace_members
             WHERE workspace_id = $1::uuid AND user_id = $2`,
            [ws.id, targetUserId]
          );
          const target = targetRes.rows[0];
          if (!target) {
            throw new ApiError(404, "NOT_FOUND", "Workspace member not found.");
          }

          requirePolicy(policyUser, "member.remove", {
            workspaceId: ws.id,
            workspaceStatus,
            targetUserId,
            targetCurrentRole: target.role,
          });

          if (storyAction === "archive") {
            await db.query(
              `UPDATE public.stories
               SET status = 'archived'
               WHERE created_by = $2
                 AND board_id IN (SELECT id FROM public.boards WHERE workspace_id = $1::uuid)`,
              [ws.id, targetUserId]
            );
          }

          await db.query(
            `DELETE FROM public.workspace_members
             WHERE workspace_id = $1::uuid AND user_id = $2`,
            [ws.id, targetUserId]
          );

          await writeWorkspaceAudit({
            actorUserId: user.userId,
            actorEmail: user.email,
            action: "workspace.member_remove",
            targetType: "workspace_member",
            targetId: targetUserId,
            workspaceId: ws.id,
            meta: { previousRole: target.role, storyAction },
          });

          return { removed: true, userId: targetUserId, storyAction };
        }
      );
      return json(data, 200);
    }

    // 7. POST /api/workspaces/:id/transfer (owner transfers ownership)
    if (route.kind === "transfer" && method === "POST" && route.workspaceId) {
      const targetKey = route.workspaceId;
      const body = await parseJson(req, transferSchema);
      const targetUserId = (body.targetUserId ?? body.userId ?? "").trim();

      const data = await withRequestAuth(
        req,
        { requireActive: true },
        async (db, user) => {
          const ws = await resolveWorkspaceForUser(db, targetKey, user.userId);
          const { user: policyUser, workspaceStatus } =
            await loadWorkspacePolicyContext(db, {
              userId: user.userId,
              workspaceId: ws.id,
              accountStatus: user.account.status,
            });

          requirePolicy(policyUser, "workspace.transfer_ownership", {
            workspaceId: ws.id,
            workspaceStatus,
            targetUserId,
          });

          const memberCheck = await db.query<{ user_id: string }>(
            `SELECT user_id FROM public.workspace_members
             WHERE workspace_id = $1::uuid AND user_id = $2`,
            [ws.id, targetUserId]
          );
          if (memberCheck.rows.length === 0) {
            throw new ApiError(
              400,
              "BAD_REQUEST",
              "New owner must already be an active member of this workspace."
            );
          }

          await withServiceContext(async (svc) => {
            await svc.query(
              `SELECT public.transfer_workspace_ownership($1::uuid, $2::text)`,
              [ws.id, targetUserId]
            );
          });

          return {
            transferred: true,
            workspaceId: ws.id,
            newOwnerUserId: targetUserId,
          };
        }
      );
      return json(data, 200);
    }

    throw new ApiError(405, "METHOD_NOT_ALLOWED", "Method not allowed for this route.");
  } catch (err) {
    return errorResponse(err);
  }
}
