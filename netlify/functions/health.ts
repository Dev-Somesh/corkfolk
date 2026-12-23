import type { Context } from "@netlify/functions";
import { neon } from "@neondatabase/serverless";
import { sendTransactionalEmail } from "./_lib/email";
import { withErrorHandling } from "./_lib/http";

let lastAlertSentAt = 0;
const ALERT_COOLDOWN_MS = 15 * 60 * 1000;

export function resetHealthAlertCooldownForTests(): void {
  lastAlertSentAt = 0;
}

export default withErrorHandling(async function handler(req: Request, _context: Context): Promise<Response> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return new Response(JSON.stringify({ error: { code: "METHOD_NOT_ALLOWED", message: "Use GET or HEAD." } }), {
      status: 405,
      headers: { Allow: "GET, HEAD", "Content-Type": "application/json; charset=utf-8" },
    });
  }

  let db: "ok" | "unconfigured" | "error" = "unconfigured";
  const databaseUrl = process.env.DATABASE_URL?.trim();
  const configured = Boolean(databaseUrl);

  if (databaseUrl) {
    try {
      const sql = neon(databaseUrl);
      await sql`SELECT 1`;
      db = "ok";
    } catch {
      db = "error";
    }
  }

  if (db === "error") {
    const alertEmail = process.env.OWNER_ALERT_EMAIL?.trim();
    const now = Date.now();
    if (alertEmail && now - lastAlertSentAt >= ALERT_COOLDOWN_MS) {
      lastAlertSentAt = now;
      await sendTransactionalEmail({
        to: alertEmail,
        subject: "Corkfolk health check failed: database unreachable",
        text: `The /api/health endpoint could not reach the Postgres database at ${new Date(now).toISOString()}.`,
        html: `<p>The <code>/api/health</code> endpoint could not reach the Postgres database at ${new Date(now).toISOString()}.</p>`,
        template: "health-alert",
      }).catch(() => {});
    }
  }

  const ok = db !== "error";
  const status = ok ? 200 : 503;
  const body =
    req.method === "HEAD"
      ? null
      : JSON.stringify({
          ok,
          ts: new Date().toISOString(),
          db,
          configured,
        });

  return new Response(body, {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
});
