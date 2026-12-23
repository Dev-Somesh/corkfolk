import type { Context } from "@netlify/functions";
import { afterEach, describe, expect, it } from "vitest";
import { setDbPoolForTests, type DbClient } from "../netlify/functions/_lib/db";
import { setEmailSenderForTests, type EmailPayload } from "../netlify/functions/_lib/email";
import { errorResponse, redactLogText, withErrorHandling } from "../netlify/functions/_lib/http";
import healthHandler, { resetHealthAlertCooldownForTests } from "../netlify/functions/health";
import {
  resetRateLimitsForTests,
  setRateLimiterForTests,
  setTurnstileVerifierForTests,
} from "../netlify/functions/_lib/turnstile";
import boardsCreateHandler from "../netlify/functions/boards-create";
import boardsGetHandler from "../netlify/functions/boards-get";
import boardsPatchHandler from "../netlify/functions/boards-patch";
import earlyAccessHandler from "../netlify/functions/early-access";
import invitesHandler from "../netlify/functions/invites";
import mediaFinalizeHandler from "../netlify/functions/media-finalize";
import mediaUploadUrlHandler from "../netlify/functions/media-upload-url";
import membersHandler from "../netlify/functions/members";
import storiesReviewHandler from "../netlify/functions/stories-review";
import storiesSubmitHandler from "../netlify/functions/stories-submit";
import workspacesHandler from "../netlify/functions/workspaces";

const ctx = {} as Context;

describe("S1: Top-level error envelope & malformed GET handling", () => {
  it("returns standard 400 JSON envelope when GET /api/boards/:slug carries Content-Length > 0", async () => {
    const req = new Request("https://corkfolk.test/api/boards/demo", {
      method: "GET",
      headers: { "Content-Length": "18" },
    });
    const res = await boardsGetHandler(req, ctx);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: { code?: string; message?: string } };
    expect(body.error?.code).toBe("BAD_REQUEST");
    expect(body.error?.message).toMatch(/must not include a request body/i);
  });

  it("returns standard 400 JSON envelope when GET /api/boards/:slug carries Transfer-Encoding", async () => {
    const req = new Request("https://corkfolk.test/api/boards/demo", {
      method: "GET",
      headers: { "Transfer-Encoding": "chunked" },
    });
    const res = await boardsGetHandler(req, ctx);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: { code?: string; message?: string } };
    expect(body.error?.code).toBe("BAD_REQUEST");
  });

  it("catches unexpected thrown errors in withErrorHandling without leaking stack traces", async () => {
    const wrapped = withErrorHandling(async () => {
      throw new Error("secret internal stack detail");
    });
    const res = await wrapped(new Request("https://corkfolk.test/api/test"));
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain("secret internal stack detail");
    const body = JSON.parse(text) as { error?: { code?: string; message?: string; requestId?: string } };
    expect(body.error?.code).toBe("INTERNAL_ERROR");
    expect(body.error?.requestId).toBeTruthy();
    expect(res.headers.get("x-request-id")).toBeTruthy();
  });

  it("G13: redacts Bearer tokens and email addresses from structured error logs", () => {
    const cleaned = redactLogText("Failed for alice@example.com with Bearer secret.jwt.token");
    expect(cleaned).not.toContain("alice@example.com");
    expect(cleaned).not.toContain("secret.jwt.token");
    expect(cleaned).toContain("[REDACTED_EMAIL]");
    expect(cleaned).toContain("Bearer [REDACTED]");
    const res = errorResponse(new Error("boom"), "req-123");
    expect(res.headers.get("x-request-id")).toBe("req-123");
  });
});

describe("S2: Authentication runs before schema validation", () => {
  const emptyJsonPost = (url: string, method = "POST") =>
    new Request(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

  it("returns 401 (never 400 schema error) on unauthenticated mutation endpoints", async () => {
    const cases: Array<[string, () => Promise<Response>, number, string]> = [
      ["POST /api/boards", () => boardsCreateHandler(emptyJsonPost("https://corkfolk.test/api/boards"), ctx), 401, "UNAUTHORIZED"],
      ["PATCH /api/boards/demo", () => boardsPatchHandler(emptyJsonPost("https://corkfolk.test/api/boards/demo", "PATCH"), ctx), 401, "UNAUTHORIZED"],
      ["POST /api/boards/demo/invites", () => invitesHandler(emptyJsonPost("https://corkfolk.test/api/boards/demo/invites"), ctx), 401, "UNAUTHORIZED"],
      ["POST /api/boards/demo/members", () => membersHandler(emptyJsonPost("https://corkfolk.test/api/boards/demo/members"), ctx), 401, "UNAUTHORIZED"],
      ["POST /api/stories/id/review", () => storiesReviewHandler(emptyJsonPost("https://corkfolk.test/api/stories/10000000-0000-4000-8000-000000000001/review"), ctx), 401, "UNAUTHORIZED"],
      ["POST /api/workspaces", () => workspacesHandler(emptyJsonPost("https://corkfolk.test/api/workspaces"), ctx), 401, "UNAUTHORIZED"],
      ["POST /api/media/upload-url", () => mediaUploadUrlHandler(emptyJsonPost("https://corkfolk.test/api/media/upload-url"), ctx), 401, "UNAUTHORIZED"],
      ["POST /api/media/finalize", () => mediaFinalizeHandler(emptyJsonPost("https://corkfolk.test/api/media/finalize"), ctx), 403, "FORBIDDEN"],
      ["POST /api/boards/demo/stories", () => storiesSubmitHandler(emptyJsonPost("https://corkfolk.test/api/boards/demo/stories"), ctx), 401, "UNAUTHORIZED"],
    ];

    for (const [label, run, expectedStatus, expectedCode] of cases) {
      const res = await run();
      expect(res.status, label).toBe(expectedStatus);
      const body = (await res.json()) as { error?: { code?: string; details?: unknown } };
      expect(body.error?.code, label).toBe(expectedCode);
      expect(body.error?.details, label).toBeUndefined();
    }
  });
});

describe("S6: /api/early-access insert-only, per-IP rate limit, and Turnstile fail-closed", () => {
  const savedTurnstileSecret = process.env.TURNSTILE_SECRET_KEY;
  const savedDev = process.env.CORKFOLK_DEV;
  const savedIpSalt = process.env.IP_HASH_SALT;

  afterEach(() => {
    setDbPoolForTests(null);
    setRateLimiterForTests(null);
    setTurnstileVerifierForTests(null);
    resetRateLimitsForTests();
    if (savedTurnstileSecret === undefined) delete process.env.TURNSTILE_SECRET_KEY;
    else process.env.TURNSTILE_SECRET_KEY = savedTurnstileSecret;
    if (savedDev === undefined) delete process.env.CORKFOLK_DEV;
    else process.env.CORKFOLK_DEV = savedDev;
    if (savedIpSalt === undefined) delete process.env.IP_HASH_SALT;
    else process.env.IP_HASH_SALT = savedIpSalt;
  });

  it("fails closed when TURNSTILE_SECRET_KEY is missing outside dev mode, rate-limits per IP, and only inserts", async () => {
    process.env.IP_HASH_SALT = "test-salt-value-at-least-32-chars-long";
    delete process.env.CORKFOLK_DEV;
    delete process.env.TURNSTILE_SECRET_KEY;

    const executedSql: string[] = [];
    const rateCounts = new Map<string, number>();
    setDbPoolForTests({
      connect: async (): Promise<DbClient & { release(): void }> => ({
        release() {},
        async query<T extends Record<string, unknown>>(sql: string, params?: unknown[]) {
          executedSql.push(sql);
          if (sql.includes("INSERT INTO public.rate_limits")) {
            const key = String(params?.[0] ?? "");
            const next = (rateCounts.get(key) ?? 0) + 1;
            rateCounts.set(key, next);
            return {
              rows: [{ hits: next, retry_after: 60 } as unknown as T],
              rowCount: 1,
            };
          }
          if (sql.includes("INSERT INTO public.early_access_signups")) {
            return {
              rows: [{ id: "ea-1", created_at: "2026-12-23T00:00:00Z" } as unknown as T],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
    });

    const makeReq = (email: string, token?: string) =>
      new Request("https://corkfolk.test/api/early-access", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-nf-client-connection-ip": "203.0.113.10",
        },
        body: JSON.stringify({
          email,
          audience: "A community or club",
          ...(token ? { turnstileToken: token } : {}),
        }),
      });

    // 1. Missing TURNSTILE_SECRET_KEY outside dev mode -> 503 SERVICE_UNAVAILABLE (fail closed)
    const noSecretRes = await earlyAccessHandler(makeReq("a@example.com", "tok"), ctx);
    expect(noSecretRes.status).toBe(503);
    expect(executedSql.filter((s) => s.includes("early_access_signups"))).toHaveLength(0);

    // 2. With verifier active: missing token fails closed (403), no insert
    setTurnstileVerifierForTests((tok) => tok === "valid-token");
    const missingTokRes = await earlyAccessHandler(makeReq("b@example.com"), ctx);
    expect(missingTokRes.status).toBe(403);
    expect(executedSql.filter((s) => s.includes("early_access_signups"))).toHaveLength(0);

    // 3. Valid requests succeed up to per-IP limit (5 per hour total), 6th is 429 RATE_LIMITED
    for (let i = 0; i < 3; i++) {
      const okRes = await earlyAccessHandler(makeReq(`user${i}@example.com`, "valid-token"), ctx);
      expect(okRes.status).toBe(201);
    }
    const rateLimitedRes = await earlyAccessHandler(makeReq("user3@example.com", "valid-token"), ctx);
    expect(rateLimitedRes.status).toBe(429);

    const insertQueries = executedSql.filter((s) =>
      s.includes("early_access_signups")
    );
    expect(insertQueries).toHaveLength(3);
    for (const q of insertQueries) {
      expect(q.trim().toUpperCase().startsWith("INSERT INTO PUBLIC.EARLY_ACCESS_SIGNUPS")).toBe(true);
    }
    expect(
      executedSql.some((s) => s.includes("INSERT INTO public.rate_limits"))
    ).toBe(true);
    expect(Array.from(rateCounts.keys()).some((k) => k.startsWith("early-access:ip:"))).toBe(true);
  });
});

describe("G15: /api/health configuration, DB ping, and owner alert", () => {
  const savedDb = process.env.DATABASE_URL;
  const savedOwnerEmail = process.env.OWNER_ALERT_EMAIL;

  afterEach(() => {
    setEmailSenderForTests(null);
    resetHealthAlertCooldownForTests();
    if (savedDb === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = savedDb;
    if (savedOwnerEmail === undefined) delete process.env.OWNER_ALERT_EMAIL;
    else process.env.OWNER_ALERT_EMAIL = savedOwnerEmail;
  });

  it("reports configured=false when DATABASE_URL is unset and 503 + owner email on unreachable DB", async () => {
    delete process.env.DATABASE_URL;
    const unconf = await healthHandler(new Request("https://corkfolk.test/api/health"), ctx);
    expect(unconf.status).toBe(200);
    const unconfBody = (await unconf.json()) as { ok: boolean; db: string; configured: boolean };
    expect(unconfBody.ok).toBe(true);
    expect(unconfBody.db).toBe("unconfigured");
    expect(unconfBody.configured).toBe(false);

    const alerts: EmailPayload[] = [];
    setEmailSenderForTests(async (p) => {
      alerts.push(p);
      return { sent: true, id: "alert-1" };
    });
    process.env.DATABASE_URL = "postgres://invalid:invalid@127.0.0.1:1/nonexistent";
    process.env.OWNER_ALERT_EMAIL = "owner@corkfolk.com";

    const down = await healthHandler(new Request("https://corkfolk.test/api/health"), ctx);
    expect(down.status).toBe(503);
    const downBody = (await down.json()) as { ok: boolean; db: string; configured: boolean };
    expect(downBody.ok).toBe(false);
    expect(downBody.db).toBe("error");
    expect(downBody.configured).toBe(true);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].template).toBe("health-alert");
  });
});
