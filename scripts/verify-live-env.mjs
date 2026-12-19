#!/usr/bin/env node
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { neon } from "@neondatabase/serverless";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, "..");

export const REQUIRED_TABLES = [
  "accounts",
  "boards",
  "board_roles",
  "board_members",
  "invite_links",
  "story_media",
  "stories",
  "consent_records",
  "audit_log",
  "platform_alerts",
  "platform_audit_log",
];

export const ALL_STATIC_ROUTES = [
  "/",
  "/board.html",
  "/map.html",
  "/guide.html",
  "/privacy.html",
  "/terms.html",
  "/login.html",
  "/create.html",
  "/submit.html",
  "/admin.html",
  "/superadmin.html",
];

export const NOINDEX_ROUTES = [
  "/login.html",
  "/create.html",
  "/submit.html",
  "/admin.html",
  "/superadmin.html",
  "/superadmin",
  "/b/demo-school/admin",
  "/b/demo-school/submit",
];

export function parseEnvText(text) {
  const result = {};
  for (const rawLine of String(text || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    result[key] = val;
  }
  return result;
}

async function loadLocalEnvFiles(envObj) {
  for (const file of [".env", ".env.local"]) {
    const full = resolve(rootDir, file);
    if (!existsSync(full)) continue;
    const raw = await readFile(full, "utf8");
    const parsed = parseEnvText(raw);
    for (const [k, v] of Object.entries(parsed)) {
      if (envObj[k] === undefined || envObj[k] === "") {
        envObj[k] = v;
      }
    }
  }
}

export function normalizeNeonEnv(env = process.env) {
  const out = { ...env };
  if (!String(out.NEON_AUTH_URL || "").trim() && String(out.NEON_AUTH_BASE_URL || "").trim()) {
    out.NEON_AUTH_URL = out.NEON_AUTH_BASE_URL;
  }
  if (!String(out.STORAGE_S3_ENDPOINT || "").trim() && String(out.AWS_ENDPOINT_URL_S3 || "").trim()) {
    out.STORAGE_S3_ENDPOINT = out.AWS_ENDPOINT_URL_S3;
  }
  if (!String(out.STORAGE_S3_REGION || "").trim() && String(out.AWS_REGION || "").trim()) {
    out.STORAGE_S3_REGION = out.AWS_REGION;
  }
  if (!String(out.STORAGE_ACCESS_KEY_ID || "").trim() && String(out.AWS_ACCESS_KEY_ID || "").trim()) {
    out.STORAGE_ACCESS_KEY_ID = out.AWS_ACCESS_KEY_ID;
  }
  if (!String(out.STORAGE_SECRET_ACCESS_KEY || "").trim() && String(out.AWS_SECRET_ACCESS_KEY || "").trim()) {
    out.STORAGE_SECRET_ACCESS_KEY = out.AWS_SECRET_ACCESS_KEY;
  }
  if (!String(out.STORAGE_BUCKET || "").trim() && String(out.STORAGE_S3_ENDPOINT || "").trim()) {
    out.STORAGE_BUCKET = "corkfolk-media";
  }
  if (
    !String(out.STORAGE_PUBLIC_BASE_URL || "").trim() &&
    String(out.STORAGE_S3_ENDPOINT || "").trim() &&
    String(out.STORAGE_BUCKET || "").trim()
  ) {
    out.STORAGE_PUBLIC_BASE_URL = `${String(out.STORAGE_S3_ENDPOINT).replace(/\/+$/, "")}/${String(out.STORAGE_BUCKET).trim()}`;
  }
  return out;
}

export function validateEnvContract(rawEnv = process.env) {
  const env = normalizeNeonEnv(rawEnv);
  const missing = [];
  const invalid = [];
  const warnings = [];

  const requiredKeys = [
    "DATABASE_URL",
    "NEON_AUTH_URL",
    "NEON_AUTH_JWKS_URL",
    "SUPERADMIN_EMAILS",
    "STORAGE_S3_ENDPOINT",
    "STORAGE_BUCKET",
    "STORAGE_ACCESS_KEY_ID",
    "STORAGE_SECRET_ACCESS_KEY",
    "STORAGE_PUBLIC_BASE_URL",
    "IP_HASH_SALT",
  ];

  for (const key of requiredKeys) {
    const val = String(env[key] || "").trim();
    if (!val) missing.push(key);
  }

  const dbUrl = String(env.DATABASE_URL || "").trim();
  if (dbUrl && !/^postgres(ql)?:\/\//i.test(dbUrl)) {
    invalid.push("DATABASE_URL must start with postgres:// or postgresql://");
  }

  for (const urlKey of [
    "NEON_AUTH_URL",
    "NEON_AUTH_JWKS_URL",
    "STORAGE_S3_ENDPOINT",
    "STORAGE_PUBLIC_BASE_URL",
  ]) {
    const raw = String(env[urlKey] || "").trim();
    if (!raw) continue;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        invalid.push(`${urlKey} must use http(s)://`);
      }
    } catch {
      invalid.push(`${urlKey} is not a valid URL`);
    }
  }

  const salt = String(env.IP_HASH_SALT || "").trim();
  if (salt && (salt.includes("change-me") || salt.length < 16)) {
    invalid.push("IP_HASH_SALT must be at least 16 random characters (not a placeholder)");
  }

  if (!String(env.MEDIA_TOKEN_SECRET || "").trim()) {
    warnings.push("MEDIA_TOKEN_SECRET is unset (falling back to IP_HASH_SALT)");
  }
  if (!String(env.TURNSTILE_SECRET_KEY || "").trim()) {
    warnings.push("TURNSTILE_SECRET_KEY is unset (Turnstile check skipped unless configured)");
  }
  if (!String(env.ALLOWED_ORIGIN || "").trim()) {
    warnings.push("ALLOWED_ORIGIN is unset");
  }

  return {
    ok: missing.length === 0 && invalid.length === 0,
    missing,
    invalid,
    warnings,
  };
}

export async function verifyDatabase(databaseUrl, createSql = neon) {
  const sql = createSql(databaseUrl);
  await sql`SELECT 1 AS ok`;
  const rows = await sql`
    SELECT c.relname AS table_name, c.relrowsecurity AS rls_enabled
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
  `;

  const byName = new Map(
    (rows || []).map((r) => [String(r.table_name), Boolean(r.rls_enabled)])
  );
  const missingTables = REQUIRED_TABLES.filter((t) => !byName.has(t));
  const rlsDisabled = REQUIRED_TABLES.filter(
    (t) => byName.has(t) && byName.get(t) !== true
  );

  return {
    ok: missingTables.length === 0 && rlsDisabled.length === 0,
    tableCount: REQUIRED_TABLES.length - missingTables.length,
    missingTables,
    rlsDisabled,
  };
}

export async function verifyAuthJwks(jwksUrl, fetchImpl = fetch) {
  const res = await fetchImpl(jwksUrl, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`NEON_AUTH_JWKS_URL returned HTTP ${res.status}`);
  }
  const body = await res.json();
  if (!body || !Array.isArray(body.keys) || body.keys.length === 0) {
    throw new Error("NEON_AUTH_JWKS_URL JSON did not contain a non-empty keys array");
  }
  return { ok: true, keyCount: body.keys.length };
}

export async function verifyStorage(rawEnv, deps = {}) {
  const env = normalizeNeonEnv(rawEnv);
  const endpoint = String(env.STORAGE_S3_ENDPOINT || "").trim();
  const region = String(env.STORAGE_S3_REGION || "auto").trim();
  const bucket = String(env.STORAGE_BUCKET || "").trim();
  const accessKeyId = String(env.STORAGE_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = String(env.STORAGE_SECRET_ACCESS_KEY || "").trim();

  const client =
    deps.client ||
    new S3Client({
      endpoint,
      region,
      credentials: { accessKeyId, secretAccessKey },
      forcePathStyle: true,
    });
  const signGetUrl = deps.getSignedUrl || getSignedUrl;

  const probeKey = `_verify/corkfolk-probe-${Date.now()}.txt`;
  const payload = Buffer.from("corkfolk-live-verify", "utf8");
  const fetchImpl = deps.fetchImpl || fetch;
  const viaProxy =
    !deps.client && Boolean(process.env.HTTPS_PROXY || process.env.HTTP_PROXY);

  if (viaProxy) {
    const putUrl = await signGetUrl(
      client,
      new PutObjectCommand({
        Bucket: bucket,
        Key: probeKey,
        ContentType: "text/plain; charset=utf-8",
      }),
      { expiresIn: 60 }
    );
    const putRes = await fetchImpl(putUrl, {
      method: "PUT",
      headers: { "Content-Type": "text/plain; charset=utf-8" },
      body: payload,
    });
    if (!putRes.ok) {
      throw new Error(`Presigned PUT probe failed with HTTP ${putRes.status}`);
    }
    try {
      const signedUrl = await signGetUrl(
        client,
        new GetObjectCommand({ Bucket: bucket, Key: probeKey }),
        { expiresIn: 60 }
      );
      const getRes = await fetchImpl(signedUrl, { method: "GET" });
      if (!getRes.ok) {
        throw new Error(`Presigned GET probe failed with HTTP ${getRes.status}`);
      }
      return { ok: true, bucket, probeKey, presigned: true, viaProxy: true };
    } finally {
      const delUrl = await signGetUrl(
        client,
        new DeleteObjectCommand({ Bucket: bucket, Key: probeKey }),
        { expiresIn: 60 }
      );
      await fetchImpl(delUrl, { method: "DELETE" }).catch(() => {});
    }
  }

  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: probeKey,
      Body: payload,
      ContentType: "text/plain; charset=utf-8",
    })
  );

  try {
    await client.send(new HeadObjectCommand({ Bucket: bucket, Key: probeKey }));
    const signedUrl = await signGetUrl(
      client,
      new GetObjectCommand({ Bucket: bucket, Key: probeKey }),
      { expiresIn: 60 }
    );
    if (!signedUrl || !/^https?:\/\//i.test(signedUrl)) {
      throw new Error("Presigned GET URL generation failed");
    }
    return { ok: true, bucket, probeKey, presigned: true };
  } finally {
    await client
      .send(new DeleteObjectCommand({ Bucket: bucket, Key: probeKey }))
      .catch(() => {});
  }
}

export async function verifyPreviewDeployment(baseUrl, fetchImpl = fetch) {
  const origin = String(baseUrl || "").replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(origin)) {
    throw new Error("Preview URL must start with http:// or https://");
  }

  const healthRes = await fetchImpl(`${origin}/api/health`);
  if (!healthRes.ok) {
    throw new Error(`Health endpoint failed with HTTP ${healthRes.status}`);
  }
  const healthJson = await healthRes.json();
  if (!healthJson?.ok || healthJson?.db !== "ok") {
    throw new Error(
      `Health endpoint reported db=${healthJson?.db || "unknown"} (expected "ok")`
    );
  }

  const failedRoutes = [];
  const missingHeaders = [];

  for (const route of ALL_STATIC_ROUTES) {
    const res = await fetchImpl(`${origin}${route}`, { method: "GET" });
    if (!res.ok) {
      failedRoutes.push(`${route} (${res.status})`);
      continue;
    }
    const requiredHeaders = [
      "x-content-type-options",
      "referrer-policy",
      "x-frame-options",
      "content-security-policy",
    ];
    for (const h of requiredHeaders) {
      if (!res.headers.get(h)) {
        missingHeaders.push(`${route} missing ${h}`);
      }
    }
  }

  for (const route of NOINDEX_ROUTES) {
    const res = await fetchImpl(`${origin}${route}`, { method: "GET" });
    if (!res.ok) {
      failedRoutes.push(`${route} (${res.status})`);
      continue;
    }
    const robots = res.headers.get("x-robots-tag") || "";
    if (!robots.toLowerCase().includes("noindex")) {
      missingHeaders.push(`${route} missing X-Robots-Tag: noindex`);
    }
  }

  return {
    ok: failedRoutes.length === 0 && missingHeaders.length === 0,
    health: healthJson,
    failedRoutes,
    missingHeaders,
  };
}

export async function runVerification(argv = process.argv.slice(2), deps = {}) {
  const env = deps.env || process.env;
  if (!deps.skipDotEnv) {
    await loadLocalEnvFiles(env);
  }
  const normalizedEnv = normalizeNeonEnv(env);

  const dryRun = argv.includes("--dry-run");
  const strict = argv.includes("--strict");
  const previewIdx = argv.indexOf("--check-preview");
  const previewUrl = previewIdx >= 0 ? argv[previewIdx + 1] : null;

  const report = {
    mode: dryRun ? "dry-run" : previewUrl ? "preview" : "live",
    envContract: validateEnvContract(env),
    localArtifacts: {
      migrationInit: existsSync(resolve(rootDir, "db/migrations/0001_init.sql")),
      migrationRls: existsSync(resolve(rootDir, "db/migrations/0002_rls.sql")),
      distIndex: existsSync(resolve(rootDir, "dist/index.html")),
    },
  };

  if (dryRun) {
    if (
      !report.localArtifacts.migrationInit ||
      !report.localArtifacts.migrationRls
    ) {
      throw new Error("Missing SQL migration files under db/migrations/");
    }
    if (strict && !report.envContract.ok) {
      throw new Error(
        `Strict dry-run failed. Missing: [${report.envContract.missing.join(", ")}]; Invalid: [${report.envContract.invalid.join("; ")}]`
      );
    }
    return report;
  }

  if (previewUrl) {
    report.preview = await verifyPreviewDeployment(previewUrl, deps.fetchImpl);
    if (!report.preview.ok) {
      throw new Error(
        `Preview check failed: routes=[${report.preview.failedRoutes.join(", ")}] headers=[${report.preview.missingHeaders.join(", ")}]`
      );
    }
    return report;
  }

  if (!report.envContract.ok) {
    throw new Error(
      `Live verification aborted. Missing env vars: [${report.envContract.missing.join(", ")}]. Invalid: [${report.envContract.invalid.join("; ")}]`
    );
  }

  report.database = await verifyDatabase(normalizedEnv.DATABASE_URL, deps.createSql);
  if (!report.database.ok) {
    throw new Error(
      `Database check failed. Missing tables: [${report.database.missingTables.join(", ")}]. RLS disabled: [${report.database.rlsDisabled.join(", ")}]`
    );
  }

  report.auth = await verifyAuthJwks(normalizedEnv.NEON_AUTH_JWKS_URL, deps.fetchImpl);
  report.storage = await verifyStorage(normalizedEnv, deps.storageDeps);
  return report;
}

const isEntrypoint =
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isEntrypoint) {
  runVerification()
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
    })
    .catch((err) => {
      console.error(`[verify-live-env] ${err.message}`);
      process.exit(1);
    });
}
