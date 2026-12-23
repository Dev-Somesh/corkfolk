import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  ALL_STATIC_ROUTES,
  NOINDEX_ROUTES,
  REQUIRED_TABLES,
  parseEnvText,
  runVerification,
  validateEnvContract,
  verifyAuthJwks,
  verifyDatabase,
  verifyPreviewDeployment,
  verifyStorage,
} from "../scripts/verify-live-env.mjs";

const COMPLETE_ENV = {
  DATABASE_URL: "postgres://user:pass@ep-demo.us-east-2.aws.neon.tech/neondb?sslmode=require",
  NEON_AUTH_URL: "https://ep-demo.neonauth.us-east-2.aws.neon.tech/neondb/auth",
  NEON_AUTH_JWKS_URL: "https://ep-demo.neonauth.us-east-2.aws.neon.tech/neondb/auth/.well-known/jwks.json",
  SUPERADMIN_EMAILS: "ceo@corkfolk.com",
  STORAGE_S3_ENDPOINT: "https://storage.neon.tech",
  STORAGE_S3_REGION: "auto",
  STORAGE_BUCKET: "corkfolk-media",
  STORAGE_ACCESS_KEY_ID: "test-access-key",
  STORAGE_SECRET_ACCESS_KEY: "test-secret-key",
  STORAGE_PUBLIC_BASE_URL: "https://cdn.corkfolk.com",
  IP_HASH_SALT: "0123456789abcdef0123456789abcdef",
  MEDIA_TOKEN_SECRET: "fedcba9876543210fedcba9876543210",
  ALLOWED_ORIGIN: "https://corkfolk.com",
};

describe("verify-live-env contract and checks", () => {
  it("parses .env key=value lines with quotes and comments", () => {
    const parsed = parseEnvText(`
      # comment
      DATABASE_URL="postgres://u:p@host/db"
      SUPERADMIN_EMAILS='a@b.com,c@d.com'
      EMPTY=
    `);
    expect(parsed.DATABASE_URL).toBe("postgres://u:p@host/db");
    expect(parsed.SUPERADMIN_EMAILS).toBe("a@b.com,c@d.com");
    expect(parsed.EMPTY).toBe("");
  });

  it("validates complete env contract and flags missing or placeholder values", () => {
    expect(validateEnvContract(COMPLETE_ENV).ok).toBe(true);

    const bad = validateEnvContract({
      DATABASE_URL: "mysql://wrong",
      IP_HASH_SALT: "change-me-to-a-random-32-char-secret",
    });
    expect(bad.ok).toBe(false);
    expect(bad.missing).toContain("STORAGE_BUCKET");
    expect(bad.invalid.length).toBeGreaterThanOrEqual(2);
  });

  it("verifies all 11 tables exist and have RLS enabled", async () => {
    const goodSql = () => async (strings) => {
      const q = strings.join(" ");
      if (q.includes("SELECT 1")) return [{ ok: 1 }];
      return REQUIRED_TABLES.map((t) => ({ table_name: t, rls_enabled: true }));
    };
    const ok = await verifyDatabase(COMPLETE_ENV.DATABASE_URL, goodSql);
    expect(ok).toEqual({
      ok: true,
      tableCount: 11,
      missingTables: [],
      rlsDisabled: [],
    });

    const missingAndDisabledSql = () => async (strings) => {
      const q = strings.join(" ");
      if (q.includes("SELECT 1")) return [{ ok: 1 }];
      return REQUIRED_TABLES.slice(0, 10).map((t, idx) => ({
        table_name: t,
        rls_enabled: idx !== 0,
      }));
    };
    const broken = await verifyDatabase(COMPLETE_ENV.DATABASE_URL, missingAndDisabledSql);
    expect(broken.ok).toBe(false);
    expect(broken.missingTables).toEqual(["platform_audit_log"]);
    expect(broken.rlsDisabled).toEqual(["accounts"]);
  });

  it("validates JWKS response keys", async () => {
    const okFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ keys: [{ kid: "k1", kty: "RSA" }] }),
    }));
    await expect(
      verifyAuthJwks(COMPLETE_ENV.NEON_AUTH_JWKS_URL, okFetch as unknown as typeof fetch)
    ).resolves.toEqual({ ok: true, keyCount: 1 });

    const emptyFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ keys: [] }),
    }));
    await expect(
      verifyAuthJwks(COMPLETE_ENV.NEON_AUTH_JWKS_URL, emptyFetch as unknown as typeof fetch)
    ).rejects.toThrow(/non-empty keys/i);
  });

  it("runs S3 put/head/presign/delete probe and always deletes probe object", async () => {
    const sent = [];
    const client = {
      send: vi.fn(async (cmd) => {
        sent.push(cmd.constructor.name);
        if (cmd.constructor.name === "HeadObjectCommand") {
          throw new Error("head error");
        }
        return {};
      }),
    };
    await expect(
      verifyStorage(COMPLETE_ENV, {
        client,
        getSignedUrl: async () => "https://signed.example/obj",
      })
    ).rejects.toThrow("head error");
    expect(sent).toEqual([
      "PutObjectCommand",
      "HeadObjectCommand",
      "DeleteObjectCommand",
    ]);

    sent.length = 0;
    const okClient = {
      send: vi.fn(async (cmd) => {
        sent.push(cmd.constructor.name);
        return {};
      }),
    };
    const res = await verifyStorage(COMPLETE_ENV, {
      client: okClient,
      getSignedUrl: async () => "https://signed.example/obj",
    });
    expect(res.ok).toBe(true);
    expect(sent).toEqual([
      "PutObjectCommand",
      "HeadObjectCommand",
      "DeleteObjectCommand",
    ]);
  });

  it("checks preview deployment health, security headers, and noindex routes", async () => {
    const fetchMock = vi.fn(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === "/api/health") {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, db: "ok" }),
          headers: new Headers(),
        };
      }
      const isNoindex = NOINDEX_ROUTES.includes(path);
      return {
        ok: ALL_STATIC_ROUTES.includes(path) || isNoindex,
        status: 200,
        headers: new Headers({
          "x-content-type-options": "nosniff",
          "referrer-policy": "strict-origin-when-cross-origin",
          "x-frame-options": "SAMEORIGIN",
          "content-security-policy": "object-src 'none'",
          ...(isNoindex ? { "x-robots-tag": "noindex" } : {}),
        }),
      };
    });

    const result = await verifyPreviewDeployment(
      "https://preview--corkfolk.netlify.app",
      fetchMock as unknown as typeof fetch
    );
    expect(result.ok).toBe(true);
    expect(result.failedRoutes).toEqual([]);
    expect(result.missingHeaders).toEqual([]);
  });

  it("runs dry-run contract check cleanly and rejects strict dry-run with missing vars", async () => {
    const dry = await runVerification(["--dry-run"], { env: {}, skipDotEnv: true });
    expect(dry.mode).toBe("dry-run");
    expect(dry.localArtifacts.migrationInit).toBe(true);

    await expect(
      runVerification(["--dry-run", "--strict"], { env: {}, skipDotEnv: true })
    ).rejects.toThrow(/Strict dry-run failed/i);
  });

  it("enforces hardened security headers and explicit API redirects in netlify.toml", () => {
    const toml = fs.readFileSync(
      path.resolve(process.cwd(), "netlify.toml"),
      "utf8"
    );
    expect(toml).not.toMatch(/from\s*=\s*"\/api\/\*"/);
    expect(toml).not.toMatch(/cleanup-media/);
    expect(toml).toContain(
      'Strict-Transport-Security = "max-age=31536000; includeSubDomains"'
    );

    const cspMatch = toml.match(/Content-Security-Policy\s*=\s*"([^"]+)"/);
    expect(cspMatch).not.toBeNull();
    const csp = cspMatch![1];
    expect(csp).toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).toContain("https://challenges.cloudflare.com");
    expect(csp).toContain("https://gc.zgo.at");
    expect(csp).toContain("img-src 'self' data: blob:");
    expect(csp).toContain("https://images.pexels.com");
    expect(csp).toContain("https://i.ytimg.com");
    expect(csp).toContain("https://img.youtube.com");
    expect(csp).toContain("https://cdn.corkfolk.com");
    expect(csp).toContain("https://*.aws.neon.tech");
    // Browsers only allow a wildcard at the start of a host; "*.x.*.y" is ignored and blocks requests.
    expect(csp).not.toMatch(/\*\.[a-z0-9-]+\.\*/);
    expect(csp).toContain("https://drive.google.com");
    expect(csp).toContain("https://lh3.googleusercontent.com");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("https://corkfolk.goatcounter.com");
    expect(csp).toContain("https://*.r2.cloudflarestorage.com");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'none'");
  });
});
