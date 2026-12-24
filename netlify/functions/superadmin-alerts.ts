import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import {
  isSuperAdminUser,
  isWriteMethod,
  syncAndLoadAccount,
  verifyBearerToken,
} from "./_lib/auth";
import { assertTermsAccepted } from "./_lib/terms";
import { withServiceContext } from "./_lib/db";
import {
  ApiError,
  errorResponse,
  extractRouteParams,
  json,
  requireMethod,
} from "./_lib/http";
import type { PlatformAlertRow } from "./_lib/quotas";

export const config: Config = {
  path: "/api/superadmin/alerts/:alertId/ack",
  method: "POST",
};

const alertIdSchema = z.string().uuid();

export default async function handler(
  req: Request,
  context?: Context
): Promise<Response> {
  try {
    requireMethod(req, ["POST"]);

    const { alertId } = extractRouteParams(
      req,
      context,
      /^\/(?:api\/superadmin\/alerts|superadmin-alerts|\.netlify\/functions\/superadmin-alerts)\/([^/]+)(?:\/ack)?\/?$/,
      ["alertId"]
    );
    alertIdSchema.parse(alertId);

    const claims = await verifyBearerToken(req);
    if (!claims) {
      throw new ApiError(401, "UNAUTHORIZED", "Authentication required.");
    }
    if (!isSuperAdminUser(claims.userId)) {
      throw new ApiError(403, "FORBIDDEN", "Super admin access required.");
    }

    return await withServiceContext(async (db) => {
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

      const res = await db.query<PlatformAlertRow>(
          `UPDATE public.platform_alerts
           SET acknowledged_at = now(),
               acknowledged_by = $2
           WHERE id = $1
           RETURNING *`,
          [alertId, actor.userId]
        );
        const alert = res.rows[0];
        if (!alert) {
          throw new ApiError(404, "NOT_FOUND", "Platform alert not found.");
        }

        await db.query(
          `INSERT INTO public.platform_audit_log (
             actor_user_id, actor_email, action, target_type, target_id, meta
           )
           VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
          [
            actor.userId,
            actor.email,
            "alert.acknowledge",
            "platform_alert",
            alertId,
            JSON.stringify({
              scope: alert.scope,
              boardId: alert.board_id,
              alertKey: alert.alert_key,
              severity: alert.severity,
            }),
          ]
        );

        return json({
          alert: {
            ...alert,
            metric_value: Number(alert.metric_value ?? 0),
            metric_limit: Number(alert.metric_limit ?? 0),
          },
        });
    });
  } catch (err) {
    return errorResponse(err);
  }
}
