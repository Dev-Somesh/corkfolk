import type { Context } from "@netlify/functions";
import { neon } from "@neondatabase/serverless";
import { withErrorHandling } from "./_lib/http";

export default withErrorHandling(async function handler(req: Request, _context: Context): Promise<Response> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return new Response(JSON.stringify({ error: { code: "METHOD_NOT_ALLOWED", message: "Use GET or HEAD." } }), {
      status: 405,
      headers: { Allow: "GET, HEAD", "Content-Type": "application/json; charset=utf-8" },
    });
  }

  let db: "ok" | "unconfigured" | "error" = "unconfigured";
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl) {
    try {
      const sql = neon(databaseUrl);
      await sql`SELECT 1`;
      db = "ok";
    } catch {
      db = "error";
    }
  }

  const body = req.method === "HEAD" ? null : JSON.stringify({ ok: true, ts: new Date().toISOString(), db });
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
});
