import crypto from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Pool } from "@neondatabase/serverless";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setJwtVerifierForTests } from "../../netlify/functions/_lib/auth";
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION } from "../../netlify/functions/_lib/terms";
import { setDbPoolForTests, type DbClient, type DbPoolLike } from "../../netlify/functions/_lib/db";
import meNotificationsHandler from "../../netlify/functions/me-notifications";
import { filterRecipientsByPref } from "../../netlify/functions/_lib/notify-prefs";

// Real Neon dev tests for migration 0020 (per-person email preferences under corkfolk_app RLS).

function loadDevDatabaseUrl(): string | null {
  try {
    const neonCfg = JSON.parse(readFileSync(resolve(process.cwd(), ".neon"), "utf8"));
    if (neonCfg?.branch !== "dev") return null;
  } catch {
    return null;
  }
  if (process.env.DATABASE_URL?.trim()) return process.env.DATABASE_URL.trim();
  const envPath = resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return null;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const idx = line.indexOf("=");
    if (idx <= 0 || line.trim().startsWith("#")) continue;
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key === "DATABASE_URL" && val) return val;
  }
  return null;
}

const devDbUrl = loadDevDatabaseUrl();
const describeDev = devDbUrl ? describe : describe.skip;

async function withAppRole<T>(
  pool: Pool,
  userId: string,
  fn: (client: DbClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE corkfolk_app");
    await client.query("SELECT set_config('app.current_user_id', $1, true)", [userId]);
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

describeDev("0020: account notification prefs on Neon dev (corkfolk_app + RLS)", () => {
  const suffix = crypto.randomBytes(5).toString("hex");
  const alice = `n20-alice-${suffix}`;
  const bob = `n20-bob-${suffix}`;
  let pool: Pool;

  const call = (user: string, method: string, body?: unknown) =>
    meNotificationsHandler(
      new Request("http://localhost/api/me/notifications", {
        method,
        headers: { Authorization: `Bearer tok:${user}`, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    );

  beforeAll(async () => {
    pool = new Pool({ connectionString: devDbUrl! });
    setDbPoolForTests(pool as unknown as DbPoolLike);
    setJwtVerifierForTests(async (token) => {
      const sub = token.replace(/^tok:/, "");
      return { sub, email: `${sub}@example.com`, name: sub, email_verified: true };
    });
    await pool.query(
      `INSERT INTO public.accounts (user_id, email, display_name, plan_tier, status, terms_version, privacy_version, terms_accepted_at)
       SELECT u, u || '@example.com', u, 'free', 'active', $3, $4, now() FROM unnest(ARRAY[$1, $2]) AS u`,
      [alice, bob, CURRENT_TERMS_VERSION, CURRENT_PRIVACY_VERSION]
    );
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM public.account_notification_prefs WHERE user_id = ANY($1)`, [[alice, bob]]);
    await pool.query(`DELETE FROM public.accounts WHERE user_id = ANY($1)`, [[alice, bob]]);
    setDbPoolForTests(null);
    setJwtVerifierForTests(null);
    await pool.end();
  });

  it("starts with every optional email on", async () => {
    const res = await call(alice, "GET");
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.prefs).toEqual({ story_review: true, story_updates: true });
  });

  it("a person changes only their own row", async () => {
    const res = await call(alice, "PUT", { story_updates: false });
    expect(res.status).toBe(200);
    expect((await res.json()).prefs).toEqual({ story_review: true, story_updates: false });

    const bobRes = await call(bob, "GET");
    expect((await bobRes.json()).prefs).toEqual({ story_review: true, story_updates: true });
    const rows = await pool.query(`SELECT user_id FROM public.account_notification_prefs WHERE user_id = ANY($1)`, [[alice, bob]]);
    expect(rows.rows.map((r) => r.user_id)).toEqual([alice]);
  });

  it("RLS hides and protects other people's rows", async () => {
    await withAppRole(pool, bob, async (db) => {
      const seen = await db.query(`SELECT user_id FROM public.account_notification_prefs WHERE user_id = $1`, [alice]);
      expect(seen.rows).toHaveLength(0);
      const upd = await db.query(`UPDATE public.account_notification_prefs SET story_updates = true WHERE user_id = $1`, [alice]);
      expect(upd.rowCount).toBe(0);
    });
    await expect(
      withAppRole(pool, bob, (db) =>
        db.query(`INSERT INTO public.account_notification_prefs (user_id, story_review) VALUES ($1, false)`, [alice])
      )
    ).rejects.toThrow();
    const check = await pool.query(`SELECT story_updates FROM public.account_notification_prefs WHERE user_id = $1`, [alice]);
    expect(check.rows[0].story_updates).toBe(false);
  });

  it("rejects unknown fields", async () => {
    const res = await call(alice, "PUT", { weekly_digest: true });
    expect(res.status).toBe(400);
  });

  it("the sender skips people who switched an email off", async () => {
    const kept = await filterRecipientsByPref([`${alice}@example.com`, `${bob}@example.com`], "story_updates");
    expect(kept).toEqual([`${bob}@example.com`]);
  });
});
