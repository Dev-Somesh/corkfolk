import type { Config, Context } from "@netlify/functions";
import {
  isSuperAdminUser,
  syncAndLoadAccount,
  verifyBearerToken,
} from "./_lib/auth";
import { withServiceContext } from "./_lib/db";
import { getAppBaseUrl, sendEarlyAccessInviteEmail } from "./_lib/email";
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
        `SELECT id, email, name, audience, roles, size, timing, idea,
                invited_at, invited_by, created_at
         FROM public.early_access_signups
         ORDER BY created_at DESC
         LIMIT 200`
      );
      return { signups: res.rows };
    });
    return json(data, 200);
  }

  // 2. POST /api/superadmin/early-access/:id/invite
  const inviteMatch = pathname.match(/^\/api\/superadmin\/early-access\/([^/]+)\/invite$/);
  if (inviteMatch && method === "POST") {
    const signupId = decodeURIComponent(inviteMatch[1]);
    if (!UUID_RE.test(signupId)) {
      throw new ApiError(400, "BAD_REQUEST", "Invalid signup ID.");
    }

    const result = await withServiceContext(async (db) => {
      const actor = await syncAndLoadAccount(db, claims);
      if (actor.status !== "active") {
        throw new ApiError(403, "FORBIDDEN", "Account is not active.");
      }

      const upd = await db.query<EarlyAccessSignupRow>(
        `UPDATE public.early_access_signups
         SET invited_at = now(), invited_by = $2
         WHERE id = $1::uuid
         RETURNING id, email, name, audience, roles, size, timing, idea,
                   invited_at, invited_by, created_at`,
        [signupId, actor.user_id]
      );
      const signup = upd.rows[0];
      if (!signup) {
        throw new ApiError(404, "NOT_FOUND", "Early access signup not found.");
      }

      await db.query(
        `INSERT INTO public.platform_audit_log (actor_id, actor_email, action, target_type, target_id, reason, meta)
         VALUES ($1, $2, 'early_access.invite', 'early_access_signup', $3, 'Invited to Corkfolk beta', $4::jsonb)`,
        [
          actor.user_id,
          actor.email,
          signup.id,
          JSON.stringify({ email: signup.email }),
        ]
      );

      return { signup };
    });

    const signInUrl = `${getAppBaseUrl()}/login.html?email=${encodeURIComponent(result.signup.email)}`;
    await sendEarlyAccessInviteEmail({
      to: result.signup.email,
      name: result.signup.name,
      signInUrl,
    });

    return json({ ok: true, signup: result.signup }, 200);
  }

  throw new ApiError(404, "NOT_FOUND", "Early access endpoint not found.");
});
