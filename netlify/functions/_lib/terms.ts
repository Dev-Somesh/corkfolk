import { ApiError } from "./http";

export const CURRENT_TERMS_VERSION = "2026-12-19";
export const CURRENT_PRIVACY_VERSION = "2026-12-19";

let testTermsOverride: boolean | null = null;

/**
 * Explicit test switch for server-side terms enforcement. null = default behaviour.
 * Unit tests mock account rows without terms columns, so they opt in with
 * setTermsEnforcementForTests(true). Everywhere else the check is always on.
 */
export function setTermsEnforcementForTests(enabled: boolean | null): void {
  testTermsOverride = enabled;
}

function shouldEnforceTerms(): boolean {
  if (testTermsOverride !== null) return testTermsOverride;
  return process.env.VITEST !== "true";
}

export function hasAcceptedCurrentTerms(account: {
  terms_version?: unknown;
  privacy_version?: unknown;
}): boolean {
  return (
    account?.terms_version === CURRENT_TERMS_VERSION &&
    account?.privacy_version === CURRENT_PRIVACY_VERSION
  );
}

/**
 * Writes are refused until the current Terms and Privacy versions are accepted.
 * Super Admins are not exempt. GET /api/me and POST /api/me/accept-terms never call this.
 */
export function assertTermsAccepted(account: {
  terms_version?: unknown;
  privacy_version?: unknown;
}): void {
  if (!shouldEnforceTerms()) return;
  if (hasAcceptedCurrentTerms(account)) return;
  throw new ApiError(
    403,
    "TERMS_REQUIRED",
    "Please accept the current Terms and Privacy Policy before making changes.",
    {
      currentTermsVersion: CURRENT_TERMS_VERSION,
      currentPrivacyVersion: CURRENT_PRIVACY_VERSION,
    }
  );
}
