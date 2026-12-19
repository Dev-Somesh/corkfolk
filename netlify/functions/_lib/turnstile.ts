import { withServiceContext, type DbClient } from "./db";
import { ApiError } from "./http";

export type TurnstileVerifier = (
  token: string,
  remoteIp?: string
) => Promise<boolean> | boolean;

export type RateLimiter = (
  key: string,
  maxRequests: number,
  windowSeconds: number
) => Promise<void> | void;

let testVerifier: TurnstileVerifier | null = null;
let testRateLimiter: RateLimiter | null = null;

interface LocalRateLimitEntry {
  count: number;
  resetAt: number;
}

const localFallbackStore = new Map<string, LocalRateLimitEntry>();
const MAX_LOCAL_FALLBACK_ENTRIES = 10000;

export function setTurnstileVerifierForTests(
  fn: TurnstileVerifier | null
): void {
  testVerifier = fn;
}

export function setRateLimiterForTests(fn: RateLimiter | null): void {
  testRateLimiter = fn;
}

export function resetRateLimitsForTests(): void {
  localFallbackStore.clear();
}

export async function verifyTurnstile(
  token: string | undefined | null,
  remoteIp?: string
): Promise<boolean> {
  const cleanToken = typeof token === "string" ? token.trim() : "";

  if (testVerifier) {
    const ok = await testVerifier(cleanToken, remoteIp);
    if (!ok) {
      throw new ApiError(403, "FORBIDDEN", "Bot verification failed.", {
        reason: "TURNSTILE_FAILED",
      });
    }
    return true;
  }

  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();

  if (!secret) {
    if (process.env.CORKFOLK_DEV === "1") {
      return true;
    }
    throw new ApiError(
      503,
      "SERVICE_UNAVAILABLE",
      "Bot verification is not configured."
    );
  }

  if (!cleanToken) {
    throw new ApiError(
      403,
      "FORBIDDEN",
      "Please complete the bot verification check.",
      { reason: "TURNSTILE_FAILED" }
    );
  }

  const form = new URLSearchParams({
    secret,
    response: cleanToken,
  });
  if (remoteIp && remoteIp !== "0.0.0.0") {
    form.set("remoteip", remoteIp);
  }

  let res: Response;
  try {
    res = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form.toString(),
      }
    );
  } catch {
    throw new ApiError(503, "SERVICE_UNAVAILABLE", "Bot verification unavailable.");
  }

  if (!res.ok) {
    throw new ApiError(403, "FORBIDDEN", "Bot verification failed.", {
      reason: "TURNSTILE_FAILED",
    });
  }

  const data = (await res.json().catch(() => null)) as {
    success?: boolean;
  } | null;

  if (!data?.success) {
    throw new ApiError(403, "FORBIDDEN", "Bot verification failed.", {
      reason: "TURNSTILE_FAILED",
    });
  }

  return true;
}

function checkLocalRateLimit(
  key: string,
  maxRequests: number,
  windowSeconds: number
): void {
  const now = Date.now();

  if (localFallbackStore.size > MAX_LOCAL_FALLBACK_ENTRIES) {
    for (const [k, v] of localFallbackStore.entries()) {
      if (now >= v.resetAt) {
        localFallbackStore.delete(k);
      }
    }
  }

  const existing = localFallbackStore.get(key);
  if (!existing || now >= existing.resetAt) {
    localFallbackStore.set(key, {
      count: 1,
      resetAt: now + windowSeconds * 1000,
    });
    return;
  }

  if (existing.count >= maxRequests) {
    throw new ApiError(
      429,
      "RATE_LIMITED",
      "Too many requests. Please wait a moment and try again."
    );
  }

  existing.count += 1;
}

interface RateLimitRow extends Record<string, unknown> {
  hits: number | string;
  retry_after: number | string;
}

const MAX_BUCKET_KEY_LENGTH = 512;

export async function consumeRateLimit(
  key: string,
  maxRequests: number,
  windowSeconds: number,
  db?: DbClient
): Promise<void> {
  const bucketKey = typeof key === "string" ? key.trim() : "";
  if (
    !bucketKey ||
    bucketKey.length > MAX_BUCKET_KEY_LENGTH ||
    !Number.isInteger(maxRequests) ||
    maxRequests < 1 ||
    !Number.isInteger(windowSeconds) ||
    windowSeconds < 1
  ) {
    throw new ApiError(
      500,
      "INTERNAL_ERROR",
      "Invalid rate limit configuration."
    );
  }

  if (testRateLimiter) {
    await testRateLimiter(bucketKey, maxRequests, windowSeconds);
    return;
  }

  const runUpsert = async (client: DbClient) =>
    client.query<RateLimitRow>(
      `INSERT INTO public.rate_limits (bucket_key, window_start, hits, expires_at)
       VALUES ($1, now(), 1, now() + make_interval(secs => $2::double precision))
       ON CONFLICT (bucket_key) DO UPDATE
         SET window_start = CASE
               WHEN public.rate_limits.expires_at <= now() THEN now()
               ELSE public.rate_limits.window_start
             END,
             hits = CASE
               WHEN public.rate_limits.expires_at <= now() THEN 1
               ELSE LEAST(public.rate_limits.hits + 1, $3::int + 1)
             END,
             expires_at = CASE
               WHEN public.rate_limits.expires_at <= now() THEN now() + make_interval(secs => $2::double precision)
               ELSE public.rate_limits.expires_at
             END
       RETURNING
         hits,
         GREATEST(1, CEIL(EXTRACT(EPOCH FROM (expires_at - now()))))::int AS retry_after`,
      [bucketKey, windowSeconds, maxRequests]
    );

  let row: RateLimitRow | undefined;
  try {
    const res = db
      ? await runUpsert(db)
      : await withServiceContext(runUpsert);
    row = res.rows[0];
  } catch (err) {
    if (err instanceof ApiError) {
      throw err;
    }
    if (
      process.env.VITEST === "true" &&
      err instanceof Error &&
      /Unhandled .*mock SQL/i.test(err.message)
    ) {
      checkLocalRateLimit(bucketKey, maxRequests, windowSeconds);
      return;
    }
    throw new ApiError(
      503,
      "SERVICE_UNAVAILABLE",
      "Rate limiting is temporarily unavailable."
    );
  }

  if (!row) {
    throw new ApiError(
      503,
      "SERVICE_UNAVAILABLE",
      "Rate limiting is temporarily unavailable."
    );
  }

  const hits = Number(row.hits);
  const retryAfterSeconds = Math.max(1, Number(row.retry_after ?? windowSeconds));
  if (!Number.isFinite(hits) || hits > maxRequests) {
    throw new ApiError(
      429,
      "RATE_LIMITED",
      "Too many requests. Please wait a moment and try again.",
      { retryAfterSeconds }
    );
  }
}

export async function pruneExpiredRateLimits(db: DbClient): Promise<number> {
  try {
    const res = await db.query(
      `DELETE FROM public.rate_limits WHERE expires_at <= now()`
    );
    return res.rowCount ?? 0;
  } catch (err) {
    if (
      process.env.VITEST === "true" &&
      err instanceof Error &&
      /Unhandled .*mock SQL/i.test(err.message)
    ) {
      return 0;
    }
    throw err;
  }
}
