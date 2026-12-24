import crypto from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Context } from "@netlify/functions";
import { Pool } from "@neondatabase/serverless";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setJwtVerifierForTests } from "../../netlify/functions/_lib/auth";
import { setDbPoolForTests, type DbClient, type DbPoolLike } from "../../netlify/functions/_lib/db";
import { setEmailSenderForTests } from "../../netlify/functions/_lib/email";
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  setTermsEnforcementForTests,
} from "../../netlify/functions/_lib/terms";
import {
  resetRateLimitsForTests,
  setRateLimiterForTests,
  setTurnstileVerifierForTests,
} from "../../netlify/functions/_lib/turnstile";
import adminStoriesHandler from "../../netlify/functions/admin-stories";
import boardsCreateHandler from "../../netlify/functions/boards-create";
import meHandler from "../../netlify/functions/me";
import storiesReviewHandler from "../../netlify/functions/stories-review";
import storiesSubmitHandler from "../../netlify/functions/stories-submit";
import superadminEarlyAccessHandler, {
  setNeonAuthUserCreatorForTests,
} from "../../netlify/functions/superadmin-early-access";

// Real Neon dev tests (corkfolk_app + FORCE RLS) for the CRUD blockers QA found:
// 0018 board SELECT policy, workspace roles on board access, member submit, terms gate,
// early access list/invite columns.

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

describeDev("CRUD blockers on Neon dev (corkfolk_app + RLS)", () => {
  const suffix = crypto.randomBytes(5).toString("hex");
  const owner = `cb-owner-${suffix}`;
  const editor = `cb-editor-${suffix}`;
  const viewer = `cb-viewer-${suffix}`;
  const contrib = `cb-contrib-${suffix}`;
  const outsider = `cb-outsider-${suffix}`;
  const noTerms = `cb-noterms-${suffix}`;
  const superAdmin = `cb-super-${suffix}`;
  const allUsers = [owner, editor, viewer, contrib, outsider, noTerms, superAdmin];
  const unlistedSlug = `cb-unl-${suffix}`;
  const privateSlug = `cb-prv-${suffix}`;
  const signupId = crypto.randomUUID();
  const signupEmail = `cb-ea-${suffix}@example.com`;
  const savedSuperAdmins = process.env.SUPERADMIN_USER_IDS;
  const savedSalt = process.env.IP_HASH_SALT;
  let pool: Pool;
  let workspaceId: string;
  let unlistedId = "";
  let roleSlug = "";

  const auth = (userId: string) => ({ Authorization: `Bearer tok:${userId}` });
  const post = (url: string, userId: string, body: unknown) =>
    new Request(url, {
      method: "POST",
      headers: { ...auth(userId), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    process.env.SUPERADMIN_USER_IDS = superAdmin;
    process.env.IP_HASH_SALT = `cb-salt-${suffix}-0123456789abcdef0123`;
    pool = new Pool({ connectionString: devDbUrl! });
    setDbPoolForTests(pool as unknown as DbPoolLike);
    resetRateLimitsForTests();
    setRateLimiterForTests(null);
    setTurnstileVerifierForTests(async () => true);
    setTermsEnforcementForTests(true);
    setEmailSenderForTests(async () => ({ sent: true, id: "test" }));
    setNeonAuthUserCreatorForTests(async () => {});
    setJwtVerifierForTests(async (token) => {
      const sub = token.replace(/^tok:/, "");
      if (!allUsers.includes(sub)) throw new Error("bad token");
      return { sub, email: `${sub}@example.com`, name: sub, email_verified: true };
    });

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const u of allUsers) {
        await client.query(
          `INSERT INTO public.accounts (user_id, email, display_name, plan_tier, status, terms_version, privacy_version, terms_accepted_at)
           VALUES ($1, $2, $1, 'pro', 'active', $3, $4, CASE WHEN $3::text IS NULL THEN NULL ELSE now() END)`,
          [
            u,
            `${u}@example.com`,
            u === noTerms ? null : CURRENT_TERMS_VERSION,
            u === noTerms ? null : CURRENT_PRIVACY_VERSION,
          ]
        );
      }
      const ws = await client.query<{ id: string }>(
        `SELECT id FROM public.workspaces WHERE owner_user_id = $1 AND is_personal = true`,
        [owner]
      );
      workspaceId = ws.rows[0].id;
      await client.query(
        `INSERT INTO public.workspace_members (workspace_id, user_id, role, invited_by)
         VALUES ($1, $2, 'editor', $5), ($1, $3, 'viewer', $5), ($1, $4, 'contributor', $5)`,
        [workspaceId, editor, viewer, contrib, owner]
      );
      await client.query(
        `INSERT INTO public.early_access_signups (id, email, name, audience)
         VALUES ($1::uuid, $2, 'CB Test', 'Test')`,
        [signupId, signupEmail]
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
    setTermsEnforcementForTests(null);
    setTurnstileVerifierForTests(null);
    setEmailSenderForTests(null);
    setNeonAuthUserCreatorForTests(null);
    if (savedSuperAdmins === undefined) delete process.env.SUPERADMIN_USER_IDS;
    else process.env.SUPERADMIN_USER_IDS = savedSuperAdmins;
    if (savedSalt === undefined) delete process.env.IP_HASH_SALT;
    else process.env.IP_HASH_SALT = savedSalt;
    if (!pool) return;
    const client = await pool.connect().catch(() => null);
    if (client) {
      try {
        await client.query(`DELETE FROM public.platform_audit_log WHERE target_id = $1`, [signupId]);
        await client.query(`DELETE FROM public.early_access_signups WHERE id = $1::uuid`, [signupId]);
        await client.query(`DELETE FROM public.boards WHERE slug = ANY($1::text[])`, [[unlistedSlug, privateSlug]]);
        await client.query(`DELETE FROM public.rate_limits WHERE bucket_key LIKE $1`, [`%${suffix}%`]).catch(() => {});
        await client.query(`DELETE FROM public.platform_audit_log WHERE actor_user_id = ANY($1::text[])`, [allUsers]);
        await client.query(`DELETE FROM public.workspaces WHERE owner_user_id = ANY($1::text[])`, [allUsers]);
        await client.query(`DELETE FROM public.accounts WHERE user_id = ANY($1::text[])`, [allUsers]);
      } catch {
        /* best-effort cleanup */
      } finally {
        client.release();
      }
    }
    await pool.end().catch(() => {});
  }, 30_000);

  it("1: owner creates unlisted and private boards (INSERT ... RETURNING passes RLS)", async () => {
    for (const [slug, visibility] of [
      [unlistedSlug, "unlisted"],
      [privateSlug, "private"],
    ] as const) {
      const res = await boardsCreateHandler(
        post("https://corkfolk.test/api/boards", owner, {
          slug,
          title: `CB ${visibility}`,
          visibility,
          turnstileToken: "ok",
        }),
        ctx
      );
      expect(res.status, await res.clone().text()).toBe(201);
    }
    const row = await pool.query<{ id: string }>(`SELECT id FROM public.boards WHERE slug = $1`, [unlistedSlug]);
    unlistedId = row.rows[0].id;
    const role = await pool.query<{ slug: string }>(
      `SELECT slug FROM public.board_roles WHERE board_id = $1 ORDER BY sort_order LIMIT 1`,
      [unlistedId]
    );
    roleSlug = role.rows[0].slug;
  }, 30_000);

  it("1: 0018 keeps unlisted boards hidden from outsiders and visible to workspace members", async () => {
    const seen = async (userId: string) =>
      withAppRole(pool, userId, async (db) => {
        const r = await db.query(`SELECT id FROM public.boards WHERE id = $1`, [unlistedId]);
        return r.rows.length;
      });
    expect(await seen(outsider)).toBe(0);
    expect(await seen("")).toBe(0);
    expect(await seen(viewer)).toBe(1);
    expect(await seen(owner)).toBe(1);
  }, 30_000);

  it("7: writes need current terms (403 TERMS_REQUIRED); GET /api/me is still allowed", async () => {
    const create = await boardsCreateHandler(
      post("https://corkfolk.test/api/boards", noTerms, {
        slug: `cb-nt-${suffix}`,
        title: "No terms",
        visibility: "public",
        turnstileToken: "ok",
      }),
      ctx
    );
    expect(create.status).toBe(403);
    expect(((await create.json()) as { error: { code: string } }).error.code).toBe("TERMS_REQUIRED");

    const me = await meHandler(
      new Request("https://corkfolk.test/api/me", { headers: auth(noTerms) }),
      ctx
    );
    expect(me.status).toBe(200);
    expect(((await me.json()) as { needsTermsAcceptance: boolean }).needsTermsAcceptance).toBe(true);
  }, 30_000);

  const storyBody = (extra: Record<string, unknown> = {}) => ({
    roleSlug,
    quote: "A sample quote for the test.",
    byline: "Sample Person",
    placeName: "Sampletown",
    region: "Europe",
    consent: {
      shareStory: true,
      shareName: true,
      shareMedia: true,
      reviewedWording: true,
      noPrivateDetails: true,
      personConsentStatus: "yes",
    },
    ...extra,
  });

  let contribStoryId = "";

  it("2: workspace Contributor submits without an invite link (pending review)", async () => {
    const res = await storiesSubmitHandler(
      post(`https://corkfolk.test/api/boards/${unlistedSlug}/stories`, contrib, storyBody({ status: "published" })),
      ctx
    );
    expect(res.status, await res.clone().text()).toBe(201);
    const body = (await res.json()) as { story: { id: string; status: string } };
    expect(body.story.status).toBe("pending_review");
    contribStoryId = body.story.id;
  }, 30_000);

  it("2: workspace Viewer cannot submit without an invite", async () => {
    const res = await storiesSubmitHandler(
      post(`https://corkfolk.test/api/boards/${unlistedSlug}/stories`, viewer, storyBody()),
      ctx
    );
    expect(res.status).toBe(403);
  }, 30_000);

  it("2: workspace Viewer gets a read-only admin view; workspace Editor gets full review", async () => {
    const v = await adminStoriesHandler(
      new Request(`https://corkfolk.test/api/boards/${unlistedSlug}/admin/stories`, { headers: auth(viewer) }),
      ctx
    );
    expect(v.status, await v.clone().text()).toBe(200);
    const vb = (await v.json()) as { readOnly: boolean; capabilities: { canReview: boolean } };
    expect(vb.readOnly).toBe(true);
    expect(vb.capabilities.canReview).toBe(false);

    const e = await adminStoriesHandler(
      new Request(`https://corkfolk.test/api/boards/${unlistedSlug}/admin/stories`, { headers: auth(editor) }),
      ctx
    );
    expect(e.status).toBe(200);
    const eb = (await e.json()) as { readOnly: boolean; stories: Array<{ id: string }> };
    expect(eb.readOnly).toBe(false);
    expect(eb.stories.some((s) => s.id === contribStoryId)).toBe(true);
  }, 30_000);

  it("2 + 9: Editor asks for changes once (200), a repeat is 409; Viewer cannot review", async () => {
    const url = `https://corkfolk.test/api/stories/${contribStoryId}/review`;
    const denied = await storiesReviewHandler(post(url, viewer, { action: "approve" }), ctx);
    // RLS hides a pending story from Viewers, so they get 404 (or 403); never a review.
    expect([403, 404]).toContain(denied.status);

    const first = await storiesReviewHandler(
      post(url, editor, { action: "request_changes", note: "Add a date please." }),
      ctx
    );
    expect(first.status, await first.clone().text()).toBe(200);
    const again = await storiesReviewHandler(
      post(url, editor, { action: "request_changes", note: "Add a date please." }),
      ctx
    );
    expect(again.status).toBe(409);

    const approve = await storiesReviewHandler(post(url, editor, { action: "approve" }), ctx);
    expect(approve.status, await approve.clone().text()).toBe(200);
  }, 30_000);

  it("6: asking for changes needs a note (400)", async () => {
    const url = `https://corkfolk.test/api/stories/${contribStoryId}/review`;
    const res = await storiesReviewHandler(post(url, editor, { action: "request_changes", note: "  " }), ctx);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("BAD_REQUEST");
  }, 30_000);

  it("6: consent records reach Owners and Editors only, never a read-only Viewer", async () => {
    const get = (userId: string) =>
      adminStoriesHandler(
        new Request(`https://corkfolk.test/api/boards/${unlistedSlug}/admin/stories`, { headers: auth(userId) }),
        ctx
      );
    type Body = { stories: Array<{ id: string; consent: unknown }> };
    const e = (await (await get(editor)).json()) as Body;
    expect(e.stories.find((s) => s.id === contribStoryId)?.consent).toBeTruthy();
    const o = (await (await get(owner)).json()) as Body;
    expect(o.stories.find((s) => s.id === contribStoryId)?.consent).toBeTruthy();
    const vRes = await get(viewer);
    const vText = await vRes.text();
    const v = JSON.parse(vText) as Body;
    // The story is published now, so the Viewer can see it, but not its consent.
    expect(v.stories.some((s) => s.id === contribStoryId)).toBe(true);
    expect(v.stories.every((s) => s.consent === null)).toBe(true);
    expect(vText).not.toContain(`${contrib}@example.com`);
  }, 30_000);

  it("4 + 5: Super Admin lists early access and invites; audit row uses actor_user_id", async () => {
    const list = await superadminEarlyAccessHandler(
      new Request("https://corkfolk.test/api/superadmin/early-access", { headers: auth(superAdmin) }),
      ctx
    );
    expect(list.status, await list.clone().text()).toBe(200);

    const invite = await superadminEarlyAccessHandler(
      new Request(`https://corkfolk.test/api/superadmin/early-access/${signupId}/invite`, {
        method: "POST",
        headers: auth(superAdmin),
      }),
      ctx
    );
    expect(invite.status, await invite.clone().text()).toBe(200);
    const audit = await pool.query<{ actor_user_id: string }>(
      `SELECT actor_user_id FROM public.platform_audit_log
       WHERE target_id = $1 AND action = 'early_access.invite'`,
      [signupId]
    );
    expect(audit.rows.map((r) => r.actor_user_id)).toEqual([superAdmin]);
  }, 30_000);
});
