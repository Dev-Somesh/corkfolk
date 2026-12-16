import type { Config, Context } from "@netlify/functions";
import {
  isSuperAdminUser,
  syncAndLoadAccount,
  verifyBearerToken,
} from "./_lib/auth";
import { withServiceContext } from "./_lib/db";
import { ApiError, errorResponse, json, requireMethod } from "./_lib/http";
import {
  checkAndRecord80PercentAlerts,
  PLATFORM_DB_CAP_BYTES,
  PLATFORM_EGRESS_CAP_BYTES,
  PLATFORM_STORAGE_CAP_BYTES,
  type PlatformAlertRow,
} from "./_lib/quotas";

export const config: Config = {
  path: "/api/superadmin/overview",
  method: "GET",
};

interface AlertWithBoardRow extends PlatformAlertRow {
  board_slug?: string | null;
  board_title?: string | null;
}

interface PlatformAuditLogRow extends Record<string, unknown> {
  id: string;
  actor_user_id: string;
  actor_email: string;
  action: string;
  target_type: string;
  target_id: string;
  meta: Record<string, unknown> | null;
  created_at: string;
}

function calcPct(usedBytes: number, capBytes: number): number {
  if (capBytes <= 0) return 0;
  return Math.round((usedBytes / capBytes) * 1000) / 10;
}

export default async function handler(
  req: Request,
  _context?: Context
): Promise<Response> {
  try {
    requireMethod(req, ["GET"]);

    const claims = await verifyBearerToken(req);
    if (!claims) {
      throw new ApiError(401, "UNAUTHORIZED", "Authentication required.");
    }
    if (!isSuperAdminUser(claims.userId)) {
      throw new ApiError(403, "FORBIDDEN", "Super admin access required.");
    }

    return await withServiceContext(async (db) => {
      const account = await syncAndLoadAccount(db, claims);
      if (account.status === "banned") {
        throw new ApiError(403, "FORBIDDEN", "This account has been banned.");
      }
      if (account.status !== "active") {
        throw new ApiError(403, "FORBIDDEN", "This account is suspended.");
      }

      await checkAndRecord80PercentAlerts(db);

        const usersRes = await db.query<{ count: number | string }>(
          `SELECT COUNT(*)::int AS count FROM public.accounts`
        );
        const users = Number(usersRes.rows[0]?.count ?? 0);

        const boardsRes = await db.query<{
          boards: number | string;
          total_storage: number | string;
          total_egress: number | string;
        }>(
          `SELECT COUNT(*)::int AS boards,
                  COALESCE(SUM(storage_bytes_used), 0)::bigint AS total_storage,
                  COALESCE(SUM(egress_bytes_month), 0)::bigint AS total_egress
           FROM public.boards`
        );
        const boards = Number(boardsRes.rows[0]?.boards ?? 0);
        const totalStorage = Number(boardsRes.rows[0]?.total_storage ?? 0);
        const totalEgress = Number(boardsRes.rows[0]?.total_egress ?? 0);

        const storiesRes = await db.query<{
          stories: number | string;
          pending_stories: number | string;
        }>(
          `SELECT COUNT(*)::int AS stories,
                  COALESCE(SUM(CASE WHEN status = 'pending_review' THEN 1 ELSE 0 END), 0)::int AS pending_stories
           FROM public.stories`
        );
        const stories = Number(storiesRes.rows[0]?.stories ?? 0);
        const pendingStories = Number(
          storiesRes.rows[0]?.pending_stories ?? 0
        );

        let dbBytes = 0;
        try {
          const dbSizeRes = await db.query<{ db_bytes: number | string }>(
            `SELECT pg_database_size(current_database())::bigint AS db_bytes`
          );
          dbBytes = Number(dbSizeRes.rows[0]?.db_bytes ?? 0);
        } catch {
          dbBytes = 0;
        }

        const storageCap = Number(
          process.env.PLATFORM_STORAGE_CAP_BYTES || PLATFORM_STORAGE_CAP_BYTES
        );
        const egressCap = Number(
          process.env.PLATFORM_EGRESS_CAP_BYTES || PLATFORM_EGRESS_CAP_BYTES
        );
        const dbCap = Number(
          process.env.PLATFORM_DB_CAP_BYTES || PLATFORM_DB_CAP_BYTES
        );

        const alertsRes = await db.query<AlertWithBoardRow>(
          `SELECT a.*, b.slug AS board_slug, b.title AS board_title
           FROM public.platform_alerts a
           LEFT JOIN public.boards b ON b.id = a.board_id
           ORDER BY a.acknowledged_at NULLS FIRST, a.created_at DESC
           LIMIT 100`
        );
        const alerts = alertsRes.rows.map((row) => ({
          ...row,
          metric_value: Number(row.metric_value ?? 0),
          metric_limit: Number(row.metric_limit ?? 0),
        }));

        const auditRes = await db.query<PlatformAuditLogRow>(
          `SELECT id, actor_user_id, actor_email, action, target_type, target_id, meta, created_at
           FROM public.platform_audit_log
           ORDER BY created_at DESC
           LIMIT 100`
        );

        return json({
          totals: {
            users,
            boards,
            stories,
            pendingStories,
          },
          capacity: {
            db: {
              usedBytes: dbBytes,
              capBytes: dbCap,
              pct: calcPct(dbBytes, dbCap),
            },
            storage: {
              usedBytes: totalStorage,
              capBytes: storageCap,
              pct: calcPct(totalStorage, storageCap),
            },
            egress: {
              usedBytes: totalEgress,
              capBytes: egressCap,
              pct: calcPct(totalEgress, egressCap),
            },
          },
          alerts,
          auditLog: auditRes.rows,
        });
    });
  } catch (err) {
    return errorResponse(err);
  }
}
