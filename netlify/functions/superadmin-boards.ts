import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import {
  isSuperAdminUser,
  isWriteMethod,
  syncAndLoadAccount,
  verifyBearerToken,
  type AccountPlan,
  type AccountRow,
  type AccountStatus,
} from "./_lib/auth";
import { assertTermsAccepted } from "./_lib/terms";
import { purgeBoardCache } from "./_lib/cache";
import { withServiceContext } from "./_lib/db";
import {
  ApiError,
  errorResponse,
  extractRouteParams,
  json,
  parseJson,
  requireMethod,
} from "./_lib/http";
import {
  assertBoardCreationQuota,
  evaluateBoardQuotaStatus,
  resolveEffectiveLimits,
} from "./_lib/quotas";

export const config: Config = {
  path: ["/api/superadmin/boards", "/api/superadmin/boards/:boardId"],
  method: ["GET", "PATCH"],
};

const boardIdSchema = z.string().uuid();

const boardDirectoryQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(["active", "suspended"]).optional(),
  visibility: z.enum(["public", "unlisted", "private"]).optional(),
});

const patchBoardSchema = z.object({
  status: z.enum(["active", "suspended"]).optional(),
  allow_indexing: z.boolean().optional(),
  allowIndexing: z.boolean().optional(),
  visibility: z.enum(["public", "unlisted", "private"]).optional(),
  ownerUserId: z.string().trim().min(1).max(200).optional(),
  owner_user_id: z.string().trim().min(1).max(200).optional(),
  confirm: z.boolean().optional(),
  reason: z.string().trim().max(500).optional(),
});

interface BoardRow extends Record<string, unknown> {
  id: string;
  slug: string;
  title: string;
  tagline: string;
  story_noun: string;
  template_key: string;
  visibility: "public" | "unlisted" | "private";
  status: "active" | "suspended";
  allow_indexing: boolean;
  map_active_label: string;
  map_inactive_label: string;
  contact_email: string | null;
  story_count: number;
  media_count: number;
  storage_bytes_used: number | string;
  egress_bytes_month: number | string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

interface BoardDirectoryRow extends BoardRow {
  owner_email: string;
  owner_display_name: string | null;
  owner_company: string | null;
  owner_plan_tier: AccountPlan;
  owner_status: AccountStatus;
  owner_max_boards: number | null;
  owner_max_stories_per_board: number | null;
  owner_max_media_per_board: number | null;
  owner_max_storage_bytes: number | string | null;
  owner_max_editors_per_board: number | null;
  editor_count: number | string;
}

function buildOwnerAccountShape(row: BoardDirectoryRow): AccountRow {
  return {
    user_id: row.created_by,
    email: row.owner_email,
    display_name: row.owner_display_name,
    company_name: row.owner_company,
    plan_tier: row.owner_plan_tier,
    status: row.owner_status,
    billing_ref: null,
    max_boards: row.owner_max_boards,
    max_stories_per_board: row.owner_max_stories_per_board,
    max_media_per_board: row.owner_max_media_per_board,
    max_storage_bytes: row.owner_max_storage_bytes,
    max_editors_per_board: row.owner_max_editors_per_board,
    last_active_at: null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function formatBoardDirectoryRow(row: BoardDirectoryRow) {
  const storageBytesUsed = Number(row.storage_bytes_used ?? 0);
  const egressBytesMonth = Number(row.egress_bytes_month ?? 0);
  const storyCount = Number(row.story_count ?? 0);
  const mediaCount = Number(row.media_count ?? 0);
  const editorCount = Number(row.editor_count ?? 0);

  const ownerAccount = buildOwnerAccountShape(row);
  const limits = resolveEffectiveLimits(ownerAccount);
  const quota = evaluateBoardQuotaStatus(
    {
      id: row.id,
      slug: row.slug,
      title: row.title,
      created_by: row.created_by,
      story_count: storyCount,
      media_count: mediaCount,
      storage_bytes_used: storageBytesUsed,
      egress_bytes_month: egressBytesMonth,
    },
    limits,
    editorCount
  );

  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    tagline: row.tagline,
    story_noun: row.story_noun,
    template_key: row.template_key,
    visibility: row.visibility,
    status: row.status,
    allow_indexing: Boolean(row.allow_indexing),
    allowIndexing: Boolean(row.allow_indexing),
    contact_email: row.contact_email,
    story_count: storyCount,
    media_count: mediaCount,
    storage_bytes_used: storageBytesUsed,
    egress_bytes_month: egressBytesMonth,
    editor_count: editorCount,
    created_by: row.created_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
    owner_email: row.owner_email,
    owner_display_name: row.owner_display_name,
    owner_company: row.owner_company,
    owner_plan_tier: row.owner_plan_tier,
    owner_status: row.owner_status,
    owner: {
      userId: row.created_by,
      email: row.owner_email,
      displayName: row.owner_display_name,
      companyName: row.owner_company,
      planTier: row.owner_plan_tier,
      status: row.owner_status,
    },
    quota,
    workspace_id: row.workspace_id ?? null,
    workspace_name: row.workspace_name ?? null,
    workspace_plan_key: row.workspace_plan_key ?? null,
    workspace_status: row.workspace_status ?? null,
    workspace_created_at: row.workspace_created_at ?? null,
    owner_unlimited: isSuperAdminUser(String(row.created_by || "")),
  };
}

function formatBoardRow(row: BoardRow) {
  return {
    ...row,
    allow_indexing: Boolean(row.allow_indexing),
    allowIndexing: Boolean(row.allow_indexing),
    story_count: Number(row.story_count ?? 0),
    media_count: Number(row.media_count ?? 0),
    storage_bytes_used: Number(row.storage_bytes_used ?? 0),
    egress_bytes_month: Number(row.egress_bytes_month ?? 0),
  };
}

export default async function handler(
  req: Request,
  context?: Context
): Promise<Response> {
  try {
    requireMethod(req, ["GET", "PATCH"]);

    const claims = await verifyBearerToken(req);
    if (!claims) {
      throw new ApiError(401, "UNAUTHORIZED", "Authentication required.");
    }
    if (!isSuperAdminUser(claims.userId)) {
      throw new ApiError(403, "FORBIDDEN", "Super admin access required.");
    }

    let boardsToPurge: string[] = [];
    const response = await withServiceContext(async (db) => {
      const actorAccount = await syncAndLoadAccount(db, claims);
      // Super Admins are not exempt from the terms gate on writes.
      if (isWriteMethod(req)) assertTermsAccepted(actorAccount);
      if (actorAccount.status === "banned") {
        throw new ApiError(403, "FORBIDDEN", "This account has been banned.");
      }
      if (actorAccount.status !== "active") {
        throw new ApiError(403, "FORBIDDEN", "This account is suspended.");
      }
      const actor = {
        userId: actorAccount.user_id,
        email: actorAccount.email,
      };

      if (req.method.toUpperCase() === "GET") {
          const url = new URL(req.url);
          const rawQ = url.searchParams.get("q")?.trim() || undefined;
          const rawStatus = url.searchParams.get("status")?.trim() || undefined;
          const rawVisibility =
            url.searchParams.get("visibility")?.trim() || undefined;

          const filters = boardDirectoryQuerySchema.parse({
            q: rawQ,
            status: rawStatus,
            visibility: rawVisibility,
          });

          const where: string[] = [];
          const params: unknown[] = [];

          if (filters.q) {
            params.push(`%${filters.q}%`);
            const idx = params.length;
            where.push(
              `(b.slug ILIKE $${idx} OR b.title ILIKE $${idx} OR a.email ILIKE $${idx} OR COALESCE(a.company_name, '') ILIKE $${idx} OR COALESCE(a.display_name, '') ILIKE $${idx})`
            );
          }
          if (filters.status) {
            params.push(filters.status);
            where.push(`b.status = $${params.length}`);
          }
          if (filters.visibility) {
            params.push(filters.visibility);
            where.push(`b.visibility = $${params.length}`);
          }

          const whereSql =
            where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";

          const res = await db.query<BoardDirectoryRow>(
            `SELECT b.*,
                    a.email AS owner_email,
                    a.display_name AS owner_display_name,
                    a.company_name AS owner_company,
                    a.plan_tier AS owner_plan_tier,
                    a.status AS owner_status,
                    a.max_boards AS owner_max_boards,
                    a.max_stories_per_board AS owner_max_stories_per_board,
                    a.max_media_per_board AS owner_max_media_per_board,
                    a.max_storage_bytes AS owner_max_storage_bytes,
                    a.max_editors_per_board AS owner_max_editors_per_board,
                    COALESCE(ed.editor_count, 0)::int AS editor_count,
                    w.name AS workspace_name,
                    w.plan_key AS workspace_plan_key,
                    w.status AS workspace_status,
                    w.created_at AS workspace_created_at
             FROM public.boards b
             JOIN public.accounts a ON a.user_id = b.created_by
             LEFT JOIN public.workspaces w ON w.id = b.workspace_id
             LEFT JOIN (
               SELECT board_id, COUNT(*)::int AS editor_count
               FROM public.board_members
               WHERE role = 'editor'
               GROUP BY board_id
             ) ed ON ed.board_id = b.id
             ${whereSql}
             ORDER BY b.created_at DESC
             LIMIT 200`,
            params
          );

          return json({
            boards: res.rows.map(formatBoardDirectoryRow),
          });
        }

        const { boardId } = extractRouteParams(
          req,
          context,
          /^\/(?:api\/superadmin\/boards|superadmin-boards|\.netlify\/functions\/superadmin-boards)\/([^/]+)\/?$/,
          ["boardId"]
        );
        boardIdSchema.parse(boardId);

        const body = await parseJson(req, patchBoardSchema);
        const status = body.status;
        const allowIndexing =
          body.allow_indexing !== undefined
            ? body.allow_indexing
            : body.allowIndexing;
        const visibility = body.visibility;
        const ownerUserId = body.ownerUserId ?? body.owner_user_id;

        if (
          status === undefined &&
          allowIndexing === undefined &&
          visibility === undefined &&
          ownerUserId === undefined
        ) {
          throw new ApiError(
            400,
            "BAD_REQUEST",
            "At least one board field must be provided for update."
          );
        }

        const existingRes = await db.query<BoardRow>(
          `SELECT * FROM public.boards WHERE id = $1 FOR UPDATE`,
          [boardId]
        );
        const existingBoard = existingRes.rows[0];
        if (!existingBoard) {
          throw new ApiError(404, "NOT_FOUND", "Board not found.");
        }

        const assignments: string[] = [];
        const params: unknown[] = [boardId];
        const changes: Record<string, unknown> = {};

        const pushField = (col: string, val: unknown) => {
          params.push(val);
          assignments.push(`${col} = $${params.length}`);
          changes[col] = val;
        };

        if (status !== undefined) pushField("status", status);
        if (allowIndexing !== undefined) {
          pushField("allow_indexing", allowIndexing);
        }
        if (visibility !== undefined) pushField("visibility", visibility);

        if (ownerUserId !== undefined) {
          if (body.confirm !== true || !body.reason || body.reason.length < 5) {
            throw new ApiError(
              400,
              "BAD_REQUEST",
              "Transferring board ownership requires confirm: true and a reason (at least 5 characters)."
            );
          }
          changes.reason = body.reason;
          const targetOwnerRes = await db.query<{
            user_id: string;
            email: string;
            status: AccountStatus;
          }>(
            `SELECT user_id, email, status
             FROM public.accounts
             WHERE user_id = $1`,
            [ownerUserId]
          );
          const targetOwner = targetOwnerRes.rows[0];
          if (!targetOwner) {
            throw new ApiError(
              404,
              "NOT_FOUND",
              "Target owner account not found."
            );
          }

          if (ownerUserId !== existingBoard.created_by) {
            await assertBoardCreationQuota(db, ownerUserId);

            // Upsert the new owner BEFORE demoting the previous owner so
            // trg_board_members_require_owner always sees at least one owner.
            await db.query(
              `INSERT INTO public.board_members (board_id, user_id, role, invited_by)
               VALUES ($1, $2, 'owner', $3)
               ON CONFLICT (board_id, user_id) DO UPDATE
                 SET role = 'owner'`,
              [boardId, ownerUserId, actor.userId]
            );

            await db.query(
              `UPDATE public.board_members
               SET role = 'editor'
               WHERE board_id = $1
                 AND role = 'owner'
                 AND user_id <> $2`,
              [boardId, ownerUserId]
            );
          }

          pushField("created_by", ownerUserId);
        }

        const updateRes = await db.query<BoardRow>(
          `UPDATE public.boards
           SET ${assignments.join(", ")}
           WHERE id = $1
           RETURNING *`,
          params
        );
        const updated = updateRes.rows[0];
        if (!updated) {
          throw new ApiError(404, "NOT_FOUND", "Board not found.");
        }

        const action = ownerUserId
          ? "board.transfer_owner"
          : status
            ? `board.${status === "suspended" ? "suspend" : "unsuspend"}`
            : "board.update";

        await db.query(
          `INSERT INTO public.platform_audit_log (
             actor_user_id, actor_email, action, target_type, target_id, meta
           )
           VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
          [
            actor.userId,
            actor.email,
            action,
            "board",
            boardId,
            JSON.stringify({
              slug: existingBoard.slug,
              changes,
              previousOwner: existingBoard.created_by,
              newOwner: updated.created_by,
            }),
          ]
        );

        if (status === "suspended") {
          boardsToPurge = [boardId];
        }

        return json({ board: formatBoardRow(updated) });
    });

    if (boardsToPurge.length > 0) {
      await purgeBoardCache(boardsToPurge, {
        req,
        source: "superadmin-boards",
      });
    }

    return response;
  } catch (err) {
    return errorResponse(err);
  }
}
