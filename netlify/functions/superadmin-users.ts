import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import {
  isSuperAdminUser,
  isWriteMethod,
  syncAndLoadAccount,
  verifyBearerToken,
  type AccountRow,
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
import { resolveEffectiveLimits } from "./_lib/quotas";

export const config: Config = {
  path: ["/api/superadmin/users", "/api/superadmin/users/:userId"],
  method: ["GET", "PATCH"],
};

const userDirectoryQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(["active", "suspended", "banned"]).optional(),
  plan: z.enum(["free", "pro", "custom"]).optional(),
});

const positiveIntOrNull = z.number().int().positive().nullable().optional();

const patchUserSchema = z.object({
  plan_tier: z.enum(["free", "pro", "custom"]).optional(),
  planTier: z.enum(["free", "pro", "custom"]).optional(),
  status: z.enum(["active", "suspended", "banned"]).optional(),
  billing_ref: z.string().trim().max(200).nullable().optional(),
  billingRef: z.string().trim().max(200).nullable().optional(),
  company_name: z.string().trim().max(120).nullable().optional(),
  companyName: z.string().trim().max(120).nullable().optional(),
  display_name: z.string().trim().max(120).nullable().optional(),
  displayName: z.string().trim().max(120).nullable().optional(),
  max_boards: positiveIntOrNull,
  maxBoards: positiveIntOrNull,
  max_stories_per_board: positiveIntOrNull,
  maxStoriesPerBoard: positiveIntOrNull,
  max_media_per_board: positiveIntOrNull,
  maxMediaPerBoard: positiveIntOrNull,
  max_storage_bytes: positiveIntOrNull,
  maxStorageBytes: positiveIntOrNull,
  max_editors_per_board: positiveIntOrNull,
  maxEditorsPerBoard: positiveIntOrNull,
  confirm: z.boolean().optional(),
  reason: z.string().trim().max(500).optional(),
});

interface AccountDirectoryRow extends AccountRow {
  board_count?: number | string;
  story_count?: number | string;
  storage_bytes_used?: number | string;
}

function formatUser(row: AccountDirectoryRow) {
  const normalizedMaxStorage =
    row.max_storage_bytes !== null && row.max_storage_bytes !== undefined
      ? Number(row.max_storage_bytes)
      : null;
  const boardCount = Number(row.board_count ?? 0);
  const storyCount = Number(row.story_count ?? 0);
  const storageBytes = Number(row.storage_bytes_used ?? 0);

  return {
    ...row,
    max_storage_bytes: normalizedMaxStorage,
    board_count: boardCount,
    story_count: storyCount,
    storage_bytes_used: storageBytes,
    boardCount,
    storyCount,
    storageBytes,
    isBanned: row.status === "banned",
    effectiveLimits: resolveEffectiveLimits(row),
    unlimited: isSuperAdminUser(row.user_id),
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
          const rawPlan = url.searchParams.get("plan")?.trim() || undefined;

          const filters = userDirectoryQuerySchema.parse({
            q: rawQ,
            status: rawStatus,
            plan: rawPlan,
          });

          const where: string[] = [];
          const params: unknown[] = [];

          if (filters.q) {
            params.push(`%${filters.q}%`);
            const idx = params.length;
            where.push(
              `(a.email ILIKE $${idx} OR COALESCE(a.display_name, '') ILIKE $${idx} OR COALESCE(a.company_name, '') ILIKE $${idx} OR a.user_id ILIKE $${idx})`
            );
          }
          if (filters.status) {
            params.push(filters.status);
            where.push(`a.status = $${params.length}`);
          }
          if (filters.plan) {
            params.push(filters.plan);
            where.push(`a.plan_tier = $${params.length}`);
          }

          const whereSql =
            where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";

          const res = await db.query<AccountDirectoryRow>(
            `SELECT a.*,
                    COALESCE(b.board_count, 0)::int AS board_count,
                    COALESCE(b.story_count, 0)::int AS story_count,
                    COALESCE(b.storage_bytes_used, 0)::bigint AS storage_bytes_used
             FROM public.accounts a
             LEFT JOIN (
               SELECT created_by,
                      COUNT(*)::int AS board_count,
                      COALESCE(SUM(story_count), 0)::int AS story_count,
                      COALESCE(SUM(storage_bytes_used), 0)::bigint AS storage_bytes_used
               FROM public.boards
               GROUP BY created_by
             ) b ON b.created_by = a.user_id
             ${whereSql}
             ORDER BY a.created_at DESC
             LIMIT 200`,
            params
          );

          return json({
            users: res.rows.map(formatUser),
          });
        }

        const { userId } = extractRouteParams(
          req,
          context,
          /^\/(?:api\/superadmin\/users|superadmin-users|\.netlify\/functions\/superadmin-users)\/([^/]+)\/?$/,
          ["userId"]
        );

        const body = await parseJson(req, patchUserSchema);
        const planTier = body.plan_tier ?? body.planTier;
        const status = body.status;
        const billingRef =
          body.billing_ref !== undefined ? body.billing_ref : body.billingRef;
        const companyName =
          body.company_name !== undefined
            ? body.company_name
            : body.companyName;
        const displayName =
          body.display_name !== undefined
            ? body.display_name
            : body.displayName;
        const maxBoards =
          body.max_boards !== undefined ? body.max_boards : body.maxBoards;
        const maxStoriesPerBoard =
          body.max_stories_per_board !== undefined
            ? body.max_stories_per_board
            : body.maxStoriesPerBoard;
        const maxMediaPerBoard =
          body.max_media_per_board !== undefined
            ? body.max_media_per_board
            : body.maxMediaPerBoard;
        const maxStorageBytes =
          body.max_storage_bytes !== undefined
            ? body.max_storage_bytes
            : body.maxStorageBytes;
        const maxEditorsPerBoard =
          body.max_editors_per_board !== undefined
            ? body.max_editors_per_board
            : body.maxEditorsPerBoard;

        const assignments: string[] = [];
        const params: unknown[] = [userId];
        const changes: Record<string, unknown> = {};

        const pushField = (col: string, val: unknown) => {
          params.push(val);
          assignments.push(`${col} = $${params.length}`);
          changes[col] = val;
        };

        if (planTier !== undefined) pushField("plan_tier", planTier);
        if (status !== undefined) pushField("status", status);
        if (billingRef !== undefined) pushField("billing_ref", billingRef);
        if (companyName !== undefined) pushField("company_name", companyName);
        if (displayName !== undefined) pushField("display_name", displayName);
        if (maxBoards !== undefined) pushField("max_boards", maxBoards);
        if (maxStoriesPerBoard !== undefined) {
          pushField("max_stories_per_board", maxStoriesPerBoard);
        }
        if (maxMediaPerBoard !== undefined) {
          pushField("max_media_per_board", maxMediaPerBoard);
        }
        if (maxStorageBytes !== undefined) {
          pushField("max_storage_bytes", maxStorageBytes);
        }
        if (maxEditorsPerBoard !== undefined) {
          pushField("max_editors_per_board", maxEditorsPerBoard);
        }

        if (status === "banned") {
          if (body.confirm !== true || !body.reason || body.reason.length < 5) {
            throw new ApiError(
              400,
              "BAD_REQUEST",
              "Banning an account requires confirm: true and a reason (at least 5 characters)."
            );
          }
          changes.reason = body.reason;
        }

        if (assignments.length === 0) {
          throw new ApiError(
            400,
            "BAD_REQUEST",
            "At least one user field must be provided for update."
          );
        }

        const existingRes = await db.query<AccountRow>(
          `SELECT * FROM public.accounts WHERE user_id = $1 FOR UPDATE`,
          [userId]
        );
        const existing = existingRes.rows[0];
        if (!existing) {
          throw new ApiError(404, "NOT_FOUND", "User account not found.");
        }

        const updateRes = await db.query<AccountRow>(
          `UPDATE public.accounts
           SET ${assignments.join(", ")}
           WHERE user_id = $1
           RETURNING *`,
          params
        );
        const updated = updateRes.rows[0];
        if (!updated) {
          throw new ApiError(404, "NOT_FOUND", "User account not found.");
        }

        let suspendedBoardsCount = 0;
        let reactivatedBoardsCount = 0;
        if (status === "banned") {
          const suspendRes = await db.query<{ id: string }>(
            `UPDATE public.boards
             SET status = 'suspended'
             WHERE created_by = $1
             RETURNING id`,
            [userId]
          );
          suspendedBoardsCount = suspendRes.rowCount ?? 0;
          boardsToPurge = suspendRes.rows.map((r) => r.id);
        } else if (status === "active" && existing.status !== "active") {
          const reactivateRes = await db.query<{ id: string }>(
            `UPDATE public.boards
             SET status = 'active'
             WHERE created_by = $1
               AND status = 'suspended'`,
            [userId]
          );
          reactivatedBoardsCount = reactivateRes.rowCount ?? 0;
        }

        const aggRes = await db.query<{
          board_count: number | string;
          story_count: number | string;
          storage_bytes_used: number | string;
        }>(
          `SELECT COUNT(*)::int AS board_count,
                  COALESCE(SUM(story_count), 0)::int AS story_count,
                  COALESCE(SUM(storage_bytes_used), 0)::bigint AS storage_bytes_used
           FROM public.boards
           WHERE created_by = $1`,
          [userId]
        );

        const formattedUser = formatUser({
          ...updated,
          board_count: aggRes.rows[0]?.board_count ?? 0,
          story_count: aggRes.rows[0]?.story_count ?? 0,
          storage_bytes_used: aggRes.rows[0]?.storage_bytes_used ?? 0,
        });

        await db.query(
          `INSERT INTO public.platform_audit_log (
             actor_user_id, actor_email, action, target_type, target_id, meta
           )
           VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
          [
            actor.userId,
            actor.email,
            status === "banned" ? "user.ban" : "user.update",
            "account",
            userId,
            JSON.stringify({
              changes,
              previousStatus: existing.status,
              newStatus: updated.status,
              suspendedBoardsCount,
              reactivatedBoardsCount,
            }),
          ]
        );

        return json({ user: formattedUser });
    });

    if (boardsToPurge.length > 0) {
      await purgeBoardCache(boardsToPurge, {
        req,
        source: "superadmin-users",
      });
    }

    return response;
  } catch (err) {
    return errorResponse(err);
  }
}
