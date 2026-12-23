import crypto from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Context } from "@netlify/functions";
import { Pool } from "@neondatabase/serverless";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setJwtVerifierForTests } from "../../netlify/functions/_lib/auth";
import { setDbPoolForTests, type DbClient, type DbPoolLike } from "../../netlify/functions/_lib/db";
import storiesOwnHandler from "../../netlify/functions/stories-own";

// Real Neon dev tests for migration 0016 (contributor own-story edits under corkfolk_app RLS).

const ctx = {} as Context;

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

describeDev("0016: contributor own-story edits on Neon dev (corkfolk_app + RLS)", () => {
  const suffix = crypto.randomBytes(5).toString("hex");
  const owner = `c16-owner-${suffix}`;
  const contribA = `c16-contrib-a-${suffix}`;
  const contribB = `c16-contrib-b-${suffix}`;
  const boardId = crypto.randomUUID();
  const storyA = crypto.randomUUID();
  const storyB = crypto.randomUUID();
  let pool: Pool;

  beforeAll(async () => {
    pool = new Pool({ connectionString: devDbUrl! });
    setDbPoolForTests(pool as unknown as DbPoolLike);
    setJwtVerifierForTests(async (token) => {
      const sub = token.replace(/^tok:/, "");
      return { sub, email: `${sub}@example.com`, name: sub, email_verified: true };
    });

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO public.accounts (user_id, email, display_name, plan_tier, status)
         VALUES ($1, $2, 'Owner', 'pro', 'active'),
                ($3, $4, 'Contributor A', 'free', 'active'),
                ($5, $6, 'Contributor B', 'free', 'active')`,
        [owner, `${owner}@example.com`, contribA, `${contribA}@example.com`, contribB, `${contribB}@example.com`]
      );
      await client.query(
        `INSERT INTO public.boards (id, slug, title, visibility, status, story_count, created_by)
         VALUES ($1::uuid, $2, 'Contributor RLS board', 'public', 'active', 2, $3)`,
        [boardId, `c16-${suffix}`, owner]
      );
      await client.query(
        `INSERT INTO public.board_members (board_id, user_id, role, invited_by)
         VALUES ($1::uuid, $2, 'owner', $2)`,
        [boardId, owner]
      );
      await client.query(
        `INSERT INTO public.board_grants (board_id, user_id, role, granted_by)
         VALUES ($1::uuid, $2, 'contributor', $4), ($1::uuid, $3, 'contributor', $4)`,
        [boardId, contribA, contribB, owner]
      );
      await client.query(
        `INSERT INTO public.board_roles (board_id, slug, label, plural, icon, tone, sort_order)
         VALUES ($1::uuid, 'member', 'Member', 'Members', '*', 0, 0)`,
        [boardId]
      );
      await client.query(
        `INSERT INTO public.stories (id, board_id, role_slug, status, quote, byline, place_name, region, created_by, published_at)
         VALUES ($1::uuid, $3::uuid, 'member', 'published', 'Sample quote A', 'Sample A', 'Sampletown', 'Europe', $4, now()),
                ($2::uuid, $3::uuid, 'member', 'published', 'Sample quote B', 'Sample B', 'Sampleville', 'Asia', $5, now())`,
        [storyA, storyB, boardId, contribA, contribB]
      );
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }, 30_000);

  afterAll(async () => {
    setJwtVerifierForTests(null);
    setDbPoolForTests(null);
    if (!pool) return;
    const client = await pool.connect().catch(() => null);
    if (client) {
      try {
        await client.query("DELETE FROM public.boards WHERE id = $1::uuid", [boardId]);
        await client.query("DELETE FROM public.accounts WHERE user_id = ANY($1::text[])", [
          [owner, contribA, contribB],
        ]);
      } catch {
        /* best-effort cleanup */
      } finally {
        client.release();
      }
    }
    await pool.end().catch(() => {});
  }, 30_000);

  const patch = (userId: string, id: string, body: unknown) =>
    storiesOwnHandler(
      new Request(`https://corkfolk.test/api/stories/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer tok:${userId}` },
        body: JSON.stringify(body),
      }),
      ctx
    );

  it("RLS: a contributor can update their own story only to pending_review, never someone else's", async () => {
    // Keeping it published is refused by WITH CHECK.
    await expect(
      withAppRole(pool, contribA, (db) =>
        db.query(`UPDATE public.stories SET quote = 'x' WHERE id = $1::uuid`, [storyA])
      )
    ).rejects.toThrow(/row-level security/i);

    const own = await withAppRole(pool, contribA, (db) =>
      db.query(
        `UPDATE public.stories SET quote = 'Edited A', status = 'pending_review' WHERE id = $1::uuid`,
        [storyA]
      )
    );
    expect(own.rowCount).toBe(1);

    const other = await withAppRole(pool, contribA, (db) =>
      db.query(
        `UPDATE public.stories SET quote = 'Hijack', status = 'pending_review' WHERE id = $1::uuid`,
        [storyB]
      )
    );
    expect(other.rowCount).toBe(0);

    const del = await withAppRole(pool, contribB, (db) =>
      db.query(`DELETE FROM public.stories WHERE id = $1::uuid`, [storyB])
    );
    expect(del.rowCount).toBe(0);
  }, 30_000);

  it("API: PATCH own story lands as pending_review with an audit entry; other story is refused", async () => {
    const res = await patch(contribB, storyB, { quote: "Edited B", countryIso: "jp" });
    expect(res.status).toBe(200);
    expect((await res.json()).story.status).toBe("pending_review");

    const row = await pool.query(
      `SELECT status, quote, country_iso FROM public.stories WHERE id = $1::uuid`,
      [storyB]
    );
    expect(row.rows[0]).toMatchObject({ status: "pending_review", quote: "Edited B", country_iso: "JP" });

    const audit = await pool.query(
      `SELECT action FROM public.audit_log WHERE target_id = $1::uuid AND actor_id = $2`,
      [storyB, contribB]
    );
    expect(audit.rows.map((r) => r.action)).toContain("story.contributor_edit");

    const hijack = await patch(contribA, storyB, { quote: "Hijack" });
    expect([403, 404, 409]).toContain(hijack.status);
    const after = await pool.query(`SELECT quote FROM public.stories WHERE id = $1::uuid`, [storyB]);
    expect(after.rows[0].quote).toBe("Edited B");
  }, 30_000);

  it("API: a contributor who lost their board role can no longer edit (404/409, no change)", async () => {
    await pool.query(`DELETE FROM public.board_grants WHERE board_id = $1::uuid AND user_id = $2`, [
      boardId,
      contribA,
    ]);
    const res = await patch(contribA, storyA, { quote: "After removal" });
    expect([404, 409]).toContain(res.status);
    const after = await pool.query(`SELECT quote FROM public.stories WHERE id = $1::uuid`, [storyA]);
    expect(after.rows[0].quote).toBe("Edited A");
  }, 30_000);
});
