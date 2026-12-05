import { ApiError } from "./http";

export type TurnstileVerifier = (
  token: string,
  remoteIp?: string
) => Promise<boolean> | boolean;

let testVerifier: TurnstileVerifier | null = null;

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const rateLimitStore = new Map<string, RateLimitEntry>();
const MAX_RATE_LIMIT_ENTRIES = 10000;

export function setTurnstileVerifierForTests(
  fn: TurnstileVerifier | null
): void {
  testVerifier = fn;
}

export function resetRateLimitsForTests(): void {
  rateLimitStore.clear();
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
  const isProd =
    process.env.NODE_ENV === "production" ||
    process.env.CONTEXT === "production";

  if (!secret) {
    if (isProd) {
      throw new ApiError(
        503,
        "SERVICE_UNAVAILABLE",
        "Bot verification is not configured."
      );
    }
    return true;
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

export function enforceRateLimit(
  key: string,
  maxRequests: number,
  windowSeconds: number
): void {
  const now = Date.now();

  if (rateLimitStore.size > MAX_RATE_LIMIT_ENTRIES) {
    for (const [k, v] of rateLimitStore.entries()) {
      if (now >= v.resetAt) {
        rateLimitStore.delete(k);
      }
    }
  }

  const existing = rateLimitStore.get(key);
  if (!existing || now >= existing.resetAt) {
    rateLimitStore.set(key, {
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
