import crypto from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Context } from "@netlify/functions";
import { Pool } from "@neondatabase/serverless";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setJwtVerifierForTests } from "../../netlify/functions/_lib/auth";
import { setDbPoolForTests, type DbClient, type DbPoolLike } from "../../netlify/functions/_lib/db";
import { ApiError, sha256Hex } from "../../netlify/functions/_lib/http";
import {
  consumeRateLimit,
  resetRateLimitsForTests,
  setRateLimiterForTests,
  setTurnstileVerifierForTests,
} from "../../netlify/functions/_lib/turnstile";
import adminStoriesHandler from "../../netlify/functions/admin-stories";
import boardsGetHandler from "../../netlify/functions/boards-get";
import boardsPatchHandler from "../../netlify/functions/boards-patch";
import storiesDeleteHandler from "../../netlify/functions/stories-delete";
import storiesSubmitHandler from "../../netlify/functions/stories-submit";
import superadminBoardsHandler from "../../netlify/functions/superadmin-boards";
import superadminOverviewHandler from "../../netlify/functions/superadmin-overview";
import superadminUsersHandler from "../../netlify/functions/superadmin-users";

const ctx = {} as Context;

function loadDevDatabaseUrl(): string | null {
  try {
    const neonCfg = JSON.parse(readFileSync(resolve(process.cwd(), ".neon"), "utf8"));
    if (neonCfg?.branch !== "dev") return null;
  } catch {
    return null;
  }

  if (process.env.DATABASE_URL?.trim()) {
    return process.env.DATABASE_URL.trim();
  }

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
    if (key === "DATABASE_URL" && val) {
      return val;
    }
  }
  return null;
}

const devDbUrl = loadDevDatabaseUrl();
const describeDev = devDbUrl ? describe : describe.skip;

async function withAppRole<T>(
  pool: Pool,
  userId: string | null,
  fn: (client: DbClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE corkfolk_app");
    await client.query("SELECT set_config('app.current_user_id', $1, true)", [
      userId ?? "",
    ]);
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

describeDev("A5: Real-database integration tests on Neon dev", () => {
  const origEnv = { ...process.env };
  const suffix = crypto.randomBytes(5).toString("hex");

  const ownerA = `int-owner-a-${suffix}`;
  const ownerB = `int-owner-b-${suffix}`;
  const editorA = `int-editor-a-${suffix}`;
  const outsider = `int-outsider-${suffix}`;
  const superAdmin = `int-super-${suffix}`;

  const boardASlug = `int-pub-${suffix}`;
  const boardBSlug = `int-b-${suffix}`;
  const boardPrivateSlug = `int-priv-${suffix}`;
  const boardUnlistedSlug = `int-unlist-${suffix}`;

  let pool: Pool;
  let boardAId: string;
  let boardBId: string;
  let boardPrivateId: string;
  let boardUnlistedId: string;

  let storyAPubId: string;
  let storyAPendingId: string;
  let storyBPubId: string;
  let storyPrivPendingId: string;
  let storyUnlistPubId: string;
  let storyUnlistPendingId: string;

  let consentAId: string;
  let consentBId: string;
  let consentPrivId: string;
  let consentUnlistId: string;

  const rawInviteToken = `int-invite-${suffix}-${crypto.randomBytes(12).toString("hex")}`;
  let inviteId: string;
  const rateLimitBucket = `int-rl-${suffix}`;

  const tokenFor = (userId: string) => `tok:${userId}`;

  beforeAll(async () => {
    process.env.IP_HASH_SALT = `integration-test-salt-${suffix}-0123456789abcdef`;
    process.env.SUPERADMIN_USER_IDS = superAdmin;
    // Deliberately place outsider's email in SUPERADMIN_EMAILS to verify only SUPERADMIN_USER_IDS grants access
    process.env.SUPERADMIN_EMAILS = `${outsider}@test.local`;

    pool = new Pool({ connectionString: devDbUrl! });
    setDbPoolForTests(pool as unknown as DbPoolLike);
    resetRateLimitsForTests();
    setRateLimiterForTests(null);
    setTurnstileVerifierForTests(async () => true);
    setJwtVerifierForTests(async (token) => {
      const map: Record<string, { sub: string; email: string; name: string }> = {
        [tokenFor(ownerA)]: { sub: ownerA, email: `${ownerA}@test.local`, name: "Owner A" },
        [tokenFor(ownerB)]: { sub: ownerB, email: `${ownerB}@test.local`, name: "Owner B" },
        [tokenFor(editorA)]: { sub: editorA, email: `${editorA}@test.local`, name: "Editor A" },
        [tokenFor(outsider)]: { sub: outsider, email: `${outsider}@test.local`, name: "Outsider" },
        [tokenFor(superAdmin)]: { sub: superAdmin, email: `${superAdmin}@test.local`, name: "Super Admin" },
      };
      const entry = map[token];
      if (!entry) throw new Error("Invalid token");
      return { ...entry, email_verified: true };
    });

    boardAId = crypto.randomUUID();
    boardBId = crypto.randomUUID();
    boardPrivateId = crypto.randomUUID();
    boardUnlistedId = crypto.randomUUID();

    storyAPubId = crypto.randomUUID();
    storyAPendingId = crypto.randomUUID();
    storyBPubId = crypto.randomUUID();
    storyPrivPendingId = crypto.randomUUID();
    storyUnlistPubId = crypto.randomUUID();
    storyUnlistPendingId = crypto.randomUUID();

    consentAId = crypto.randomUUID();
    consentBId = crypto.randomUUID();
    consentPrivId = crypto.randomUUID();
    consentUnlistId = crypto.randomUUID();
    inviteId = crypto.randomUUID();

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      await client.query(
        `INSERT INTO public.accounts (user_id, email, display_name, plan_tier, status)
         VALUES
           ($1, $2, 'Owner A', 'pro', 'active'),
           ($3, $4, 'Owner B', 'pro', 'active'),
           ($5, $6, 'Editor A', 'free', 'active'),
           ($7, $8, 'Outsider', 'free', 'active'),
           ($9, $10, 'Super Admin', 'custom', 'active')`,
        [
          ownerA, `${ownerA}@test.local`,
          ownerB, `${ownerB}@test.local`,
          editorA, `${editorA}@test.local`,
          outsider, `${outsider}@test.local`,
          superAdmin, `${superAdmin}@test.local`,
        ]
      );

      await client.query(
        `INSERT INTO public.boards (
           id, slug, title, visibility, status, allow_indexing, contact_email, story_count, created_by
         )
         VALUES
           ($1::uuid, $2, 'Board A Public', 'public', 'active', true, 'secret-a@test.local', 2, $9),
           ($3::uuid, $4, 'Board B Public', 'public', 'active', false, 'secret-b@test.local', 1, $10),
           ($5::uuid, $6, 'Private Board', 'private', 'active', false, 'secret-priv@test.local', 1, $9),
           ($7::uuid, $8, 'Unlisted Board', 'unlisted', 'active', true, 'secret-unlist@test.local', 2, $9)`,
        [
          boardAId, boardASlug,
          boardBId, boardBSlug,
          boardPrivateId, boardPrivateSlug,
          boardUnlistedId, boardUnlistedSlug,
          ownerA, ownerB,
        ]
      );

      await client.query(
        `INSERT INTO public.board_members (board_id, user_id, role, invited_by)
         VALUES
           ($1::uuid, $5, 'owner', $5),
           ($1::uuid, $7, 'editor', $5),
           ($2::uuid, $6, 'owner', $6),
           ($3::uuid, $5, 'owner', $5),
           ($4::uuid, $5, 'owner', $5)`,
        [boardAId, boardBId, boardPrivateId, boardUnlistedId, ownerA, ownerB, editorA]
      );

      await client.query(
        `INSERT INTO public.board_roles (board_id, slug, label, plural, icon, tone, sort_order)
         VALUES
           ($1::uuid, 'member', 'Member', 'Members', '✦', 0, 0),
           ($2::uuid, 'member', 'Member', 'Members', '✦', 0, 0),
           ($3::uuid, 'member', 'Member', 'Members', '✦', 0, 0),
           ($4::uuid, 'member', 'Member', 'Members', '✦', 0, 0)`,
        [boardAId, boardBId, boardPrivateId, boardUnlistedId]
      );

      await client.query(
        `INSERT INTO public.stories (
           id, board_id, role_slug, status, quote, byline, place_name, country_name, region, created_by, published_at
         )
         VALUES
           ($1::uuid, $7::uuid, 'member', 'published', 'Public A quote', 'Ada', 'Cork', 'Ireland', 'Europe', $11, now()),
           ($2::uuid, $7::uuid, 'member', 'pending_review', 'Secret pending A quote', 'Bea', 'Oslo', 'Norway', 'Europe', $11, NULL),
           ($3::uuid, $8::uuid, 'member', 'published', 'Public B quote', 'Cal', 'Tokyo', 'Japan', 'Asia', $12, now()),
           ($4::uuid, $9::uuid, 'member', 'pending_review', 'Secret private pending quote', 'Dee', 'Lima', 'Peru', 'Americas', $11, NULL),
           ($5::uuid, $10::uuid, 'member', 'published', 'Unlisted published quote', 'Eli', 'Rome', 'Italy', 'Europe', $11, now()),
           ($6::uuid, $10::uuid, 'member', 'pending_review', 'Secret unlisted pending quote', 'Fay', 'Paris', 'France', 'Europe', $11, NULL)`,
        [
          storyAPubId, storyAPendingId, storyBPubId,
          storyPrivPendingId, storyUnlistPubId, storyUnlistPendingId,
          boardAId, boardBId, boardPrivateId, boardUnlistedId,
          ownerA, ownerB,
        ]
      );

      const checklist = JSON.stringify({
        shareStory: true,
        shareName: true,
        shareMedia: true,
        reviewedWording: true,
        noPrivateDetails: true,
      });

      await client.query(
        `INSERT INTO public.consent_records (
           id, story_id, board_id, subject_name, contact_email, checklist, ip_hash, recorded_by, person_consent_status
         )
         VALUES
           ($1::uuid, $5::uuid, $9::uuid, 'Subject A', 'sub-a@test.local', $13::jsonb, 'hash-a', $14, 'yes'),
           ($2::uuid, $6::uuid, $10::uuid, 'Subject B', 'sub-b@test.local', $13::jsonb, 'hash-b', $15, 'yes'),
           ($3::uuid, $7::uuid, $11::uuid, 'Subject Priv', 'sub-priv@test.local', $13::jsonb, 'hash-priv', $14, 'yes'),
           ($4::uuid, $8::uuid, $12::uuid, 'Subject Unlist', 'sub-unlist@test.local', $13::jsonb, 'hash-unlist', $14, 'yes')`,
        [
          consentAId, consentBId, consentPrivId, consentUnlistId,
          storyAPubId, storyBPubId, storyPrivPendingId, storyUnlistPubId,
          boardAId, boardBId, boardPrivateId, boardUnlistedId,
          checklist, ownerA, ownerB,
        ]
      );

      await client.query(
        `INSERT INTO public.invite_links (
           id, board_id, label, token_hash, is_active, max_submissions, created_by
         )
         VALUES ($1::uuid, $2::uuid, 'One-time integration invite', $3, true, 1, $4)`,
        [inviteId, boardAId, sha256Hex(rawInviteToken), ownerA]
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
    setTurnstileVerifierForTests(null);
    setRateLimiterForTests(null);
    setDbPoolForTests(null);
    process.env = { ...origEnv };

    if (pool) {
      const client = await pool.connect().catch(() => null);
      if (client) {
        try {
          await client.query("DELETE FROM public.platform_audit_log WHERE actor_user_id = $1", [
            superAdmin,
          ]);
          await client.query("DELETE FROM public.rate_limits WHERE bucket_key LIKE $1", [
            `%${suffix}%`,
          ]);
          await client.query("DELETE FROM public.boards WHERE id = ANY($1::uuid[])", [
            [boardAId, boardBId, boardPrivateId, boardUnlistedId],
          ]);
          await client.query("DELETE FROM public.accounts WHERE user_id = ANY($1::text[])", [
            [ownerA, ownerB, editorA, outsider, superAdmin],
          ]);
        } catch {
          /* best-effort cleanup */
        } finally {
          client.release();
        }
      }
      await pool.end().catch(() => {});
    }
  }, 30_000);

  it("1. blocks non-members from reading private boards, consent_records, or pending_review stories", async () => {
    // Direct Postgres RLS under corkfolk_app as outsider AND anonymous
    for (const actor of [null, outsider]) {
      const seen = await withAppRole(pool, actor, async (db) => {
        const priv = await db.query(
          `SELECT id FROM public.boards WHERE id = $1::uuid`,
          [boardPrivateId]
        );
        const consents = await db.query(
          `SELECT id FROM public.consent_records WHERE board_id = ANY($1::uuid[])`,
          [[boardAId, boardBId, boardPrivateId, boardUnlistedId]]
        );
        const pending = await db.query(
          `SELECT id FROM public.stories WHERE status = 'pending_review' AND board_id = ANY($1::uuid[])`,
          [[boardAId, boardBId, boardPrivateId, boardUnlistedId]]
        );
        return {
          privCount: priv.rows.length,
          consentCount: consents.rows.length,
          pendingCount: pending.rows.length,
        };
      });
      expect(seen).toEqual({ privCount: 0, consentCount: 0, pendingCount: 0 });
    }

    // Owner A CAN read their private board, consent record, and pending stories
    const ownerSeen = await withAppRole(pool, ownerA, async (db) => {
      const priv = await db.query(
        `SELECT id FROM public.boards WHERE id = $1::uuid`,
        [boardPrivateId]
      );
      const pending = await db.query(
        `SELECT id FROM public.stories WHERE id = ANY($1::uuid[])`,
        [[storyAPendingId, storyPrivPendingId]]
      );
      const consent = await db.query(
        `SELECT id FROM public.consent_records WHERE id = $1::uuid`,
        [consentAId]
      );
      return {
        privCount: priv.rows.length,
        pendingCount: pending.rows.length,
        consentCount: consent.rows.length,
      };
    });
    expect(ownerSeen).toEqual({ privCount: 1, pendingCount: 2, consentCount: 1 });

    // API handlers: private board hidden under RLS returns 404 (anti-enumeration) to anon & outsider
    const anonGet = await boardsGetHandler(
      new Request(`https://corkfolk.test/api/boards/${boardPrivateSlug}`),
      ctx
    );
    expect([401, 404]).toContain(anonGet.status);

    const outsiderGet = await boardsGetHandler(
      new Request(`https://corkfolk.test/api/boards/${boardPrivateSlug}`, {
        headers: { Authorization: `Bearer ${tokenFor(outsider)}` },
      }),
      ctx
    );
    expect([403, 404]).toContain(outsiderGet.status);

    const outsiderAdmin = await adminStoriesHandler(
      new Request(`https://corkfolk.test/api/boards/${boardASlug}/admin/stories`, {
        headers: { Authorization: `Bearer ${tokenFor(outsider)}` },
      }),
      ctx
    );
    expect(outsiderAdmin.status).toBe(403);
  }, 30_000);

  it("2. loads unlisted boards by exact slug via get_board_by_slug() while hiding them from anonymous list queries", async () => {
    const rlsCheck = await withAppRole(pool, null, async (db) => {
      const list = await db.query<{ slug: string }>(
        `SELECT slug FROM public.boards WHERE slug LIKE $1 ORDER BY slug`,
        [`%${suffix}%`]
      );
      const rpcUnlisted = await db.query<{ data: any }>(
        `SELECT public.get_board_by_slug($1) AS data`,
        [boardUnlistedSlug]
      );
      const rpcPrivate = await db.query<{ data: any }>(
        `SELECT public.get_board_by_slug($1) AS data`,
        [boardPrivateSlug]
      );
      return {
        listedSlugs: list.rows.map((r) => r.slug),
        unlistedData: rpcUnlisted.rows[0]?.data ?? null,
        privateData: rpcPrivate.rows[0]?.data ?? null,
      };
    });

    expect(rlsCheck.listedSlugs).toContain(boardASlug);
    expect(rlsCheck.listedSlugs).toContain(boardBSlug);
    expect(rlsCheck.listedSlugs).not.toContain(boardUnlistedSlug);
    expect(rlsCheck.listedSlugs).not.toContain(boardPrivateSlug);

    expect(rlsCheck.unlistedData).not.toBeNull();
    expect(rlsCheck.unlistedData.board.slug).toBe(boardUnlistedSlug);
    expect(rlsCheck.unlistedData.stories).toHaveLength(1);
    expect(rlsCheck.unlistedData.stories[0].id).toBe(storyUnlistPubId);
    const rpcText = JSON.stringify(rlsCheck.unlistedData);
    expect(rpcText).not.toContain("Secret unlisted pending quote");
    expect(rpcText).not.toContain("secret-unlist@test.local");
    expect(rpcText).not.toContain("Subject Unlist");
    expect(rpcText).not.toContain("hash-unlist");

    expect(rlsCheck.privateData).toBeNull();

    // Handler returns 200 and forces allowIndexing = false for unlisted boards
    const res = await boardsGetHandler(
      new Request(`https://corkfolk.test/api/boards/${boardUnlistedSlug}`),
      ctx
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.board.visibility).toBe("unlisted");
    expect(body.board.allowIndexing).toBe(false);
    const stories = Object.values(body.program).flatMap((g: any) => g.stories);
    expect(stories).toHaveLength(1);
  }, 30_000);

  it("3. prevents an editor on Board A from modifying or deleting Board B (or Board A metadata)", async () => {
    // Direct Postgres RLS check under corkfolk_app as editorA
    const rlsRes = await withAppRole(pool, editorA, async (db) => {
      const updB = await db.query(
        `UPDATE public.boards SET title = 'Hijacked B' WHERE id = $1::uuid`,
        [boardBId]
      );
      const delB = await db.query(
        `DELETE FROM public.boards WHERE id = $1::uuid`,
        [boardBId]
      );
      const updA = await db.query(
        `UPDATE public.boards SET title = 'Hijacked A' WHERE id = $1::uuid`,
        [boardAId]
      );
      const delA = await db.query(
        `DELETE FROM public.boards WHERE id = $1::uuid`,
        [boardAId]
      );
      return {
        updB: updB.rowCount ?? 0,
        delB: delB.rowCount ?? 0,
        updA: updA.rowCount ?? 0,
        delA: delA.rowCount ?? 0,
      };
    });
    expect(rlsRes).toEqual({ updB: 0, delB: 0, updA: 0, delA: 0 });

    // Cross-board INSERT into Board B stories must fail RLS
    await expect(
      withAppRole(pool, editorA, async (db) => {
        await db.query(
          `INSERT INTO public.stories (board_id, role_slug, status, quote, byline, place_name, region)
           VALUES ($1::uuid, 'member', 'published', 'Hack', 'Ed', 'Nowhere', 'Europe')`,
          [boardBId]
        );
      })
    ).rejects.toThrow();

    // Confirm Board B title unchanged and still exists
    const verifyB = await pool.query(`SELECT title FROM public.boards WHERE id = $1::uuid`, [
      boardBId,
    ]);
    expect(verifyB.rows[0]?.title).toBe("Board B Public");

    // API handlers: editorA cannot PATCH Board B (or Board A) and cannot DELETE Board B's story
    const patchB = await boardsPatchHandler(
      new Request(`https://corkfolk.test/api/boards/${boardBSlug}`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${tokenFor(editorA)}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ title: "Hijacked via API" }),
      }),
      ctx
    );
    expect(patchB.status).toBe(403);
    const verifyBAfterApi = await pool.query(`SELECT title FROM public.boards WHERE id = $1::uuid`, [
      boardBId,
    ]);
    expect(verifyBAfterApi.rows[0]?.title).toBe("Board B Public");

    const patchA = await boardsPatchHandler(
      new Request(`https://corkfolk.test/api/boards/${boardASlug}`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${tokenFor(editorA)}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ title: "Editor cannot rename board" }),
      }),
      ctx
    );
    expect(patchA.status).toBe(403);

    const delStoryB = await storiesDeleteHandler(
      new Request(`https://corkfolk.test/api/stories/${storyBPubId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${tokenFor(editorA)}` },
      }),
      ctx
    );
    expect([403, 404]).toContain(delStoryB.status);
  }, 30_000);

  it("4. allows superadmin endpoints only for allowlisted SUPERADMIN_USER_IDS and refuses everyone else", async () => {
    // Unauthenticated -> 401
    expect(
      (await superadminOverviewHandler(
        new Request("https://corkfolk.test/api/superadmin/overview"),
        ctx
      )).status
    ).toBe(401);

    // Non-allowlisted user (even though their email is in SUPERADMIN_EMAILS) -> 403
    for (const [label, res] of [
      [
        "overview",
        await superadminOverviewHandler(
          new Request("https://corkfolk.test/api/superadmin/overview", {
            headers: { Authorization: `Bearer ${tokenFor(outsider)}` },
          }),
          ctx
        ),
      ],
      [
        "users",
        await superadminUsersHandler(
          new Request("https://corkfolk.test/api/superadmin/users", {
            headers: { Authorization: `Bearer ${tokenFor(outsider)}` },
          }),
          ctx
        ),
      ],
      [
        "boards",
        await superadminBoardsHandler(
          new Request("https://corkfolk.test/api/superadmin/boards", {
            headers: { Authorization: `Bearer ${tokenFor(editorA)}` },
          }),
          ctx
        ),
      ],
    ] as const) {
      expect(res.status, `non-superadmin ${label}`).toBe(403);
    }

    // Allowlisted superadmin -> 200 and sees real rows
    const overviewRes = await superadminOverviewHandler(
      new Request("https://corkfolk.test/api/superadmin/overview", {
        headers: { Authorization: `Bearer ${tokenFor(superAdmin)}` },
      }),
      ctx
    );
    expect(overviewRes.status).toBe(200);

    const boardsRes = await superadminBoardsHandler(
      new Request(`https://corkfolk.test/api/superadmin/boards?q=${suffix}`, {
        headers: { Authorization: `Bearer ${tokenFor(superAdmin)}` },
      }),
      ctx
    );
    expect(boardsRes.status).toBe(200);
    const boardsBody = await boardsRes.json();
    expect(boardsBody.boards.length).toBeGreaterThanOrEqual(4);

    // Mutating superadmin endpoint writes platform_audit_log
    const patchRes = await superadminBoardsHandler(
      new Request(`https://corkfolk.test/api/superadmin/boards/${boardBId}`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${tokenFor(superAdmin)}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ allowIndexing: false }),
      }),
      ctx
    );
    expect(patchRes.status).toBe(200);

    const auditRes = await pool.query(
      `SELECT action, target_id FROM public.platform_audit_log WHERE actor_user_id = $1`,
      [superAdmin]
    );
    expect(auditRes.rows.length).toBeGreaterThanOrEqual(1);
    expect(auditRes.rows.some((r) => r.target_id === boardBId)).toBe(true);
  }, 30_000);

  it("5. forces invite-link submissions to land as pending_review in Neon dev", async () => {
    const res = await storiesSubmitHandler(
      new Request(`https://corkfolk.test/api/boards/${boardASlug}/stories`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": "198.51.100.42",
        },
        body: JSON.stringify({
          roleSlug: "member",
          quote: "Contributor quote via invite link",
          byline: "Guest Author",
          placeName: "Galway",
          countryName: "Ireland",
          region: "Europe",
          status: "published", // Must be ignored and forced to pending_review
          inviteToken: rawInviteToken,
          turnstileToken: "ok",
          consent: {
            shareStory: true,
            shareName: true,
            shareMedia: true,
            reviewedWording: true,
            noPrivateDetails: true, personConsentStatus: "yes",
            isMinor: false,
            guardianConfirmed: false,
            subjectName: "Guest Subject",
            contactEmail: "guest@test.local",
          },
        }),
      }),
      ctx
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.story.status).toBe("pending_review");

    const dbStory = await pool.query(
      `SELECT status, published_at, reviewed_by, invite_link_id
       FROM public.stories
       WHERE id = $1::uuid`,
      [body.story.id]
    );
    expect(dbStory.rows[0]).toMatchObject({
      status: "pending_review",
      published_at: null,
      reviewed_by: null,
      invite_link_id: inviteId,
    });

    // Replaying the 1-use invite must fail
    const replay = await storiesSubmitHandler(
      new Request(`https://corkfolk.test/api/boards/${boardASlug}/stories`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roleSlug: "member",
          quote: "Replay quote",
          byline: "Guest",
          placeName: "Galway",
          region: "Europe",
          inviteToken: rawInviteToken,
          turnstileToken: "ok",
          consent: {
            shareStory: true,
            shareName: true,
            shareMedia: true,
            reviewedWording: true,
            noPrivateDetails: true, personConsentStatus: "yes",
          },
        }),
      }),
      ctx
    );
    expect(replay.status).toBe(403);
  }, 30_000);

  it("6. prevents corkfolk_app from reading or writing consent_records across boards", async () => {
    const ownerASeen = await withAppRole(pool, ownerA, async (db) => {
      const res = await db.query<{ id: string; board_id: string }>(
        `SELECT id, board_id FROM public.consent_records WHERE id = ANY($1::uuid[])`,
        [[consentAId, consentBId, consentPrivId, consentUnlistId]]
      );
      return res.rows;
    });
    expect(ownerASeen.every((r) => r.board_id !== boardBId)).toBe(true);
    expect(ownerASeen.some((r) => r.board_id === boardAId)).toBe(true);

    const ownerBSeen = await withAppRole(pool, ownerB, async (db) => {
      const res = await db.query<{ id: string; board_id: string }>(
        `SELECT id, board_id FROM public.consent_records WHERE id = ANY($1::uuid[])`,
        [[consentAId, consentBId, consentPrivId, consentUnlistId]]
      );
      return res.rows;
    });
    expect(ownerBSeen.every((r) => r.board_id === boardBId)).toBe(true);
    expect(ownerBSeen).toHaveLength(1);

    // Owner A cannot insert a consent_record referencing Board B
    await expect(
      withAppRole(pool, ownerA, async (db) => {
        await db.query(
          `INSERT INTO public.consent_records (story_id, board_id, checklist)
           VALUES ($1::uuid, $2::uuid, '{}'::jsonb)`,
          [crypto.randomUUID(), boardBId]
        );
      })
    ).rejects.toThrow();
  }, 30_000);

  it("7. enforces Postgres-backed rate_limits atomically and denies corkfolk_app access", async () => {
    await expect(
      withAppRole(pool, ownerA, async (db) => {
        await db.query(`SELECT * FROM public.rate_limits`);
      })
    ).rejects.toThrow();

    await expect(consumeRateLimit(rateLimitBucket, 2, 60)).resolves.toBeUndefined();
    await expect(consumeRateLimit(rateLimitBucket, 2, 60)).resolves.toBeUndefined();

    let caught: unknown;
    try {
      await consumeRateLimit(rateLimitBucket, 2, 60);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ApiError);
    expect((caught as ApiError).status).toBe(429);
    expect((caught as ApiError).code).toBe("RATE_LIMITED");
  }, 30_000);
});
