import crypto from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { resolve } from "node:path";
import { neon } from "@neondatabase/serverless";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, describe, expect, it } from "vitest";
import {
  isSuperAdminUser,
  setJwtVerifierForTests,
  verifyBearerToken,
} from "../netlify/functions/_lib/auth";
import {
  hashIp,
  signMediaFinalizeToken,
  verifyMediaFinalizeToken,
} from "../netlify/functions/_lib/http";
import {
  setTurnstileVerifierForTests,
  verifyTurnstile,
} from "../netlify/functions/_lib/turnstile";
import { setDbPoolForTests, type DbClient } from "../netlify/functions/_lib/db";
import type { Context } from "@netlify/functions";
import { runCleanupMedia } from "../netlify/functions/cleanup-media";
import boardsGetHandler from "../netlify/functions/boards-get";
import membersHandler from "../netlify/functions/members";

function makeContext(): Context {
  return { params: {} } as unknown as Context;
}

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
    const k = line.slice(0, idx).trim();
    let v = line.slice(idx + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (k === "DATABASE_URL" && v) return v;
  }
  return null;
}

describe("Must-Fix security controls", () => {
  const origEnv = { ...process.env };

  afterEach(() => {
    setJwtVerifierForTests(null);
    setTurnstileVerifierForTests(null);
    setDbPoolForTests(null);
    process.env = { ...origEnv };
  });

  it("verifies real EdDSA JWTs against JWKS and rejects unverified emails from superadmin", async () => {
    const { publicKey, privateKey } = await generateKeyPair("EdDSA");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "test-key-1";
    jwk.use = "sig";
    jwk.alg = "EdDSA";

    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ keys: [jwk] }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as { port: number }).port;

    try {
      process.env.NO_PROXY = "127.0.0.1,localhost";
      process.env.no_proxy = "127.0.0.1,localhost";
      process.env.NEON_AUTH_JWKS_URL = `http://127.0.0.1:${port}/.well-known/jwks.json`;
      process.env.NEON_AUTH_URL = "https://auth.corkfolk.test";
      process.env.SUPERADMIN_EMAILS = "ceo@corkfolk.test";
      process.env.SUPERADMIN_USER_IDS = "user-id-allowlisted";

      // Missing email_verified must be treated as false, and SUPERADMIN_EMAILS must NOT grant superadmin
      const missingVerifiedJwt = await new SignJWT({
        email: "ceo@corkfolk.test",
      })
        .setProtectedHeader({ alg: "EdDSA", kid: "test-key-1" })
        .setSubject("attacker-sub")
        .setIssuer("https://auth.corkfolk.test")
        .setExpirationTime("5m")
        .sign(privateKey);

      const missingVerifiedClaims = await verifyBearerToken(
        new Request("https://corkfolk.test/api/superadmin/overview", {
          headers: { Authorization: `Bearer ${missingVerifiedJwt}` },
        })
      );
      expect(missingVerifiedClaims?.emailVerified).toBe(false);
      expect(isSuperAdminUser(missingVerifiedClaims!.userId)).toBe(false);

      // Even with email_verified: true, email-based allowlist does NOT grant superadmin
      const verifiedEmailOnlyJwt = await new SignJWT({
        email: "ceo@corkfolk.test",
        email_verified: true,
      })
        .setProtectedHeader({ alg: "EdDSA", kid: "test-key-1" })
        .setSubject("ceo-sub")
        .setIssuer("https://auth.corkfolk.test")
        .setExpirationTime("5m")
        .sign(privateKey);

      const verifiedClaims = await verifyBearerToken(
        new Request("https://corkfolk.test/api/superadmin/overview", {
          headers: { Authorization: `Bearer ${verifiedEmailOnlyJwt}` },
        })
      );
      expect(verifiedClaims?.emailVerified).toBe(true);
      expect(isSuperAdminUser(verifiedClaims!.userId)).toBe(false);

      // SUPERADMIN_USER_IDS matches by immutable sub
      expect(isSuperAdminUser("user-id-allowlisted")).toBe(true);
    } finally {
      server.close();
    }
  });

  it("fails closed on missing, placeholder, or short secrets and Turnstile unless CORKFOLK_DEV=1", async () => {
    delete process.env.CORKFOLK_DEV;
    delete process.env.IP_HASH_SALT;
    delete process.env.MEDIA_TOKEN_SECRET;
    delete process.env.TURNSTILE_SECRET_KEY;

    expect(() => hashIp("1.2.3.4")).toThrow();
    expect(() =>
      signMediaFinalizeToken({
        mediaId: "m1",
        boardId: "b1",
        exp: Math.floor(Date.now() / 1000) + 60,
      })
    ).toThrow();
    await expect(verifyTurnstile("tok")).rejects.toThrow(/not configured/i);

    process.env.IP_HASH_SALT = "change-me-something-random-over-32-chars";
    expect(() => hashIp("1.2.3.4")).toThrow();

    process.env.IP_HASH_SALT = "too-short";
    expect(() => hashIp("1.2.3.4")).toThrow();

    process.env.CORKFOLK_DEV = "1";
    delete process.env.IP_HASH_SALT;
    const tok = signMediaFinalizeToken({
      mediaId: "m1",
      boardId: "b1",
      exp: Math.floor(Date.now() / 1000) + 60,
    });
    expect(verifyMediaFinalizeToken(tok).mediaId).toBe("m1");
    await expect(verifyTurnstile("")).resolves.toBe(true);
  });

  it("returns identical generic errors in members.ts for missing vs banned accounts", async () => {
    setJwtVerifierForTests(async () => ({
      sub: "owner-1",
      email: "owner@corkfolk.test",
      email_verified: true,
    }));

    const buildPool = (targetRows: Array<Record<string, unknown>>) => ({
      connect: async (): Promise<DbClient & { release(): void }> => ({
        release() {},
        async query(sql: string) {
          if (sql.includes("INSERT INTO public.accounts")) {
            return {
              rows: [
                {
                  user_id: "owner-1",
                  email: "owner@corkfolk.test",
                  display_name: "Owner",
                  company_name: null,
                  plan_tier: "free",
                  status: "active",
                  billing_ref: null,
                  max_boards: null,
                  max_stories_per_board: null,
                  max_media_per_board: null,
                  max_storage_bytes: null,
                  max_editors_per_board: null,
                  last_active_at: null,
                  created_at: new Date().toISOString(),
                  updated_at: new Date().toISOString(),
                },
              ],
              rowCount: 1,
            };
          }
          if (sql.includes("FROM public.boards b")) {
            return {
              rows: [
                {
                  id: "10000000-0000-4000-8000-000000000001",
                  slug: "my-board",
                  title: "My Board",
                  member_role: "owner",
                  owner_status: "active",
                  status: "active",
                  visibility: "unlisted",
                  created_by: "owner-1",
                  story_count: 0,
                  media_count: 0,
                  storage_bytes_used: 0,
                  egress_bytes_month: 0,
                },
              ],
              rowCount: 1,
            };
          }
          if (sql.includes("FROM public.accounts")) {
            return { rows: targetRows, rowCount: targetRows.length };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
    });

    setDbPoolForTests(buildPool([]));
    const resMissing = await membersHandler(
      new Request("https://corkfolk.test/api/boards/my-board/members", {
        method: "POST",
        headers: {
          Authorization: "Bearer tok",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email: "nobody@corkfolk.test", role: "editor" }),
      }),
      makeContext()
    );

    setDbPoolForTests(
      buildPool([
        {
          user_id: "banned-1",
          email: "banned@corkfolk.test",
          display_name: "Banned",
          status: "banned",
        },
      ])
    );
    const resBanned = await membersHandler(
      new Request("https://corkfolk.test/api/boards/my-board/members", {
        method: "POST",
        headers: {
          Authorization: "Bearer tok",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email: "banned@corkfolk.test", role: "editor" }),
      }),
      makeContext()
    );

    expect(resMissing.status).toBe(400);
    expect(resBanned.status).toBe(400);
    expect(await resMissing.json()).toEqual(await resBanned.json());
  });

  const devDbUrl = loadDevDatabaseUrl();
  const itDev = devDbUrl ? it : it.skip;

  itDev(
    "enforces non-owner corkfolk_app RLS on Neon dev branch",
    async () => {
      const sql = neon(devDbUrl!);
      const suffix = crypto.randomBytes(4).toString("hex");
      const userA = `rls-user-a-${suffix}`;
      const userB = `rls-user-b-${suffix}`;
      const boardPrivateId = crypto.randomUUID();
      const boardPublicId = crypto.randomUUID();

      try {
        await sql`
          INSERT INTO public.accounts (user_id, email)
          VALUES (${userA}, ${`${userA}@test.local`}), (${userB}, ${`${userB}@test.local`})
        `;
        await sql`
          INSERT INTO public.boards (id, slug, title, visibility, status, created_by)
          VALUES
            (${boardPrivateId}::uuid, ${`priv-${suffix}`}, 'Private Test', 'private', 'active', ${userA}),
            (${boardPublicId}::uuid, ${`pub-${suffix}`}, 'Public Test', 'public', 'active', ${userB})
        `;
        await sql`
          INSERT INTO public.board_members (board_id, user_id, role)
          VALUES (${boardPrivateId}::uuid, ${userA}, 'owner'), (${boardPublicId}::uuid, ${userB}, 'owner')
        `;

        // Verify both ENABLE and FORCE ROW LEVEL SECURITY are active on all public tables (12+ with rate_limits)
        const rlsFlags = await sql`
          SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
          FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relkind = 'r'
          ORDER BY c.relname
        `;
        expect(rlsFlags.length).toBeGreaterThanOrEqual(12);
        for (const row of rlsFlags) {
          expect(row.relrowsecurity).toBe(true);
          expect(row.relforcerowsecurity).toBe(true);
        }

        // Check RLS inside a single atomic transaction via Neon HTTP batch
        const results = await sql.transaction([
          sql`SET LOCAL ROLE corkfolk_app`,
          sql`SELECT set_config('app.current_user_id', '', true)`,
          sql`SELECT id FROM public.boards WHERE id = ${boardPrivateId}::uuid`,
          sql`SELECT id FROM public.boards WHERE id = ${boardPublicId}::uuid`,
          sql`SELECT id FROM public.platform_audit_log`,
          sql`SELECT set_config('app.current_user_id', ${userA}, true)`,
          sql`SELECT id FROM public.boards WHERE id = ${boardPrivateId}::uuid`,
          sql`SELECT set_config('app.current_user_id', ${userB}, true)`,
          sql`SELECT id FROM public.boards WHERE id = ${boardPrivateId}::uuid`,
        ]);

        expect(results[2].length).toBe(0); // anon cannot see private board
        expect(results[3].length).toBe(1); // anon sees public board
        expect(results[4].length).toBe(0); // anon cannot see platform_audit_log
        expect(results[6].length).toBe(1); // userA sees their private board
        expect(results[8].length).toBe(0); // userB cannot see userA's private board

        // Cross-tenant write as userB against userA's private board must fail under corkfolk_app RLS
        await expect(
          sql.transaction([
            sql`SET LOCAL ROLE corkfolk_app`,
            sql`SELECT set_config('app.current_user_id', ${userB}, true)`,
            sql`INSERT INTO public.board_roles (board_id, slug, label, plural) VALUES (${boardPrivateId}::uuid, 'hack', 'Hack', 'Hacks')`,
          ])
        ).rejects.toThrow();
      } finally {
        await sql`DELETE FROM public.boards WHERE id IN (${boardPrivateId}::uuid, ${boardPublicId}::uuid)`.catch(
          () => {}
        );
        await sql`DELETE FROM public.accounts WHERE user_id IN (${userA}, ${userB})`.catch(
          () => {}
        );
      }
    },
    30_000
  );

  it("never exposes allowIndexing=true for unlisted boards in boards-get.ts", async () => {
    setDbPoolForTests({
      connect: async (): Promise<DbClient & { release(): void }> => ({
        release() {},
        async query(sql: string) {
          if (sql.includes("FROM public.boards")) {
            return {
              rows: [
                {
                  id: "20000000-0000-4000-8000-000000000001",
                  slug: "unlisted-board",
                  title: "Unlisted Board",
                  tagline: "Private link",
                  story_noun: "story",
                  template_key: "community",
                  visibility: "unlisted",
                  status: "active",
                  allow_indexing: true,
                  map_active_label: "Has stories",
                  map_inactive_label: "No stories",
                  created_by: "owner-1",
                },
              ],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
    });

    const res = await boardsGetHandler(
      new Request("https://corkfolk.test/api/boards/unlisted-board"),
      makeContext()
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { board: { visibility: string; allowIndexing: boolean } };
    expect(body.board.visibility).toBe("unlisted");
    expect(body.board.allowIndexing).toBe(false);
  });

  it("cleanup-media purges both stale pending and unattached ready media (>24h)", async () => {
    const deletedKeys: string[] = [];
    const executedSql: string[] = [];
    const mockDb: DbClient = {
      async query(sql: string) {
        executedSql.push(sql);
        if (sql.includes("FROM public.story_media")) {
          return {
            rows: [
              {
                id: "m-pending",
                board_id: "b-1",
                status: "pending",
                processed_bytes: null,
                raw_key: "raw/b-1/m-pending",
                display_key: null,
                thumb_key: null,
              },
              {
                id: "m-orphan-ready",
                board_id: "b-1",
                status: "ready",
                processed_bytes: 12345,
                raw_key: null,
                display_key: "public/b-1/m-orphan-ready/display.webp",
                thumb_key: "public/b-1/m-orphan-ready/thumb.webp",
              },
            ] as any,
            rowCount: 2,
          };
        }
        if (sql.includes("UPDATE public.story_media")) {
          return { rows: [{ id: "m-pending" }, { id: "m-orphan-ready" }] as any, rowCount: 2 };
        }
        return { rows: [], rowCount: 1 };
      },
    };

    const result = await runCleanupMedia(mockDb, {
      async createSignedUploadUrl() {
        return { url: "", expiresAt: "" };
      },
      async getObjectBuffer() {
        return Buffer.alloc(0);
      },
      async putPublicObject() {
        return "";
      },
      async deleteObjects(keys) {
        deletedKeys.push(...keys);
      },
    });

    expect(result.cleaned).toBe(2);
    expect(deletedKeys).toEqual([
      "raw/b-1/m-pending",
      "public/b-1/m-orphan-ready/display.webp",
      "public/b-1/m-orphan-ready/thumb.webp",
    ]);
    expect(executedSql.some((q) => q.includes("UPDATE public.boards"))).toBe(true);
  });
});
