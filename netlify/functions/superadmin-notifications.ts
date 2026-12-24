import type { Config } from "@netlify/functions";
import { z } from "zod";
import {
  isSuperAdminUser,
  syncAndLoadAccount,
  verifyBearerToken,
} from "./_lib/auth";
import { withServiceContext } from "./_lib/db";
import { ApiError, errorResponse, json, parseJson, requireMethod } from "./_lib/http";
import { loadSuperAdminPrefs } from "./_lib/superadmin-notify";

export const config: Config = {
  path: "/api/superadmin/notifications",
  method: ["GET", "PUT"],
};

const prefsSchema = z
  .object({
    takedown_requests: z.boolean().optional(),
    early_access_signups: z.boolean().optional(),
    capacity_alerts: z.boolean().optional(),
  })
  .strict();

/** The Super Admin's own alert settings, plus read-only facts about other alerts. */
export default async function handler(req: Request): Promise<Response> {
  try {
    requireMethod(req, ["GET", "PUT"]);
    const claims = await verifyBearerToken(req);
    if (!claims) throw new ApiError(401, "UNAUTHORIZED", "Authentication required.");
    if (!isSuperAdminUser(claims.userId)) {
      throw new ApiError(403, "FORBIDDEN", "Super admin access required.");
    }
    const body = req.method.toUpperCase() === "PUT" ? await parseJson(req, prefsSchema) : null;

    const data = await withServiceContext(async (db) => {
      const actor = await syncAndLoadAccount(db, claims);
      if (actor.status !== "active") {
        throw new ApiError(403, "FORBIDDEN", "This account is not active.");
      }
      if (body) {
        const current = await loadSuperAdminPrefs(db, actor.user_id);
        const next = { ...current, ...body };
        await db.query(
          `INSERT INTO public.superadmin_notification_prefs (
             user_id, takedown_requests, early_access_signups, capacity_alerts, updated_at
           ) VALUES ($1, $2, $3, $4, now())
           ON CONFLICT (user_id) DO UPDATE
             SET takedown_requests = EXCLUDED.takedown_requests,
                 early_access_signups = EXCLUDED.early_access_signups,
                 capacity_alerts = EXCLUDED.capacity_alerts,
                 updated_at = now()`,
          [actor.user_id, next.takedown_requests, next.early_access_signups, next.capacity_alerts]
        );
        await db.query(
          `INSERT INTO public.platform_audit_log (
             actor_user_id, actor_email, action, target_type, target_id, meta
           ) VALUES ($1, $2, 'notification_prefs_updated', 'account', $1, $3::jsonb)`,
          [actor.user_id, actor.email, JSON.stringify(next)]
        );
      }
      const prefs = await loadSuperAdminPrefs(db, actor.user_id);
      return {
        email: actor.email,
        prefs,
        healthAlertsConfigured: Boolean(process.env.OWNER_ALERT_EMAIL?.trim()),
        emailConfigured: Boolean(process.env.RESEND_API_KEY?.trim()),
      };
    });
    return json(data, 200);
  } catch (err) {
    return errorResponse(err);
  }
}
