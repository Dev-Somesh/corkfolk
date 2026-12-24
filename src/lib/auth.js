/**
 * Lightweight Neon Managed Better Auth client helper using fetch + localStorage.
 * Gracefully degrades when Neon Auth URL is not configured (demo mode).
 */

const SESSION_STORAGE_KEY = "corkfolk.auth.session";

function readConfig() {
  const win = typeof window !== "undefined" ? window : null;
  const envUrl =
    typeof import.meta !== "undefined" && import.meta.env
      ? import.meta.env.VITE_NEON_AUTH_URL
      : "";

  const url =
    win?.CORKFOLK_CONFIG?.neonAuthUrl ||
    win?.NEON_AUTH_URL ||
    win?.__CORKFOLK_ENV__?.VITE_NEON_AUTH_URL ||
    envUrl ||
    "";

  // On the live site, go through the same-origin /auth proxy (netlify.toml).
  // Cross-site, the browser hides the set-auth-jwt header and blocks the cookie.
  const host = win?.location?.hostname || "";
  const useProxy =
    url && win?.location?.protocol === "https:" && /(^|\.)corkfolk\.com$/.test(host);

  return {
    url: useProxy ? `${win.location.origin}/auth` : String(url || "").trim().replace(/\/+$/, ""),
  };
}

function getStorage() {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    /* private browsing or restricted origin */
  }
  return null;
}

function saveSession(session) {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    /* ignore */
  }
}

function clearStoredSession() {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Read the exp claim (seconds) from a JWT without verifying it. The server checks the
 * signature; the browser only needs to know when to refresh. Returns null if unreadable.
 */
export function jwtExpiry(token) {
  try {
    const part = String(token || "").split(".")[1];
    if (!part) return null;
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const text =
      typeof atob === "function" ? atob(padded) : Buffer.from(padded, "base64").toString("binary");
    const exp = Number(JSON.parse(text)?.exp);
    return Number.isFinite(exp) && exp > 0 ? Math.floor(exp) : null;
  } catch {
    return null;
  }
}

/** Session expiry: the JWT's own exp claim, else the given fallback (seconds). */
function expiresAtFor(token, fallback) {
  return jwtExpiry(token) ?? fallback;
}

/** Return true when Neon Managed Better Auth URL is configured. */
export function isConfigured() {
  return Boolean(readConfig().url);
}

/** Request an email magic link via Better Auth endpoint (`/sign-in/magic-link`). */
export async function sendMagicLink(email, callbackURL) {
  const { url } = readConfig();
  if (!url) {
    return { configured: false, ok: false, error: "Neon Auth is not configured." };
  }

  const trimmedEmail = String(email || "").trim();
  if (!trimmedEmail) {
    return { configured: true, ok: false, error: "Email address is required." };
  }

  try {
    const res = await fetch(`${url}/sign-in/magic-link`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: trimmedEmail,
        callbackURL: callbackURL || (typeof window !== "undefined" ? window.location.origin + "/create.html" : "/create.html"),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        configured: true,
        ok: false,
        status: res.status,
        error: data.message || data.error || "Unable to send magic link.",
      };
    }
    return { configured: true, ok: true };
  } catch (err) {
    return { configured: true, ok: false, error: err?.message || "Network error sending magic link." };
  }
}

async function postAuth(path, body) {
  const { url } = readConfig();
  if (!url) return { configured: false, ok: false, error: "Neon Auth is not configured." };
  try {
    const res = await fetch(`${url}${path}`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { configured: true, ok: res.ok, status: res.status, data, res };
  } catch (err) {
    return { configured: true, ok: false, error: err?.message || "Network error." };
  }
}

/**
 * Parse a Retry-After header (seconds or HTTP date) or JSON body cooldown field into whole seconds.
 * Returns 0 when no valid positive wait is present.
 */
export function parseRetryAfterSeconds(headers, data) {
  const bodyVal =
    data?.retryAfter ??
    data?.retry_after ??
    data?.cooldownSeconds ??
    data?.waitSeconds;
  if (bodyVal !== undefined && bodyVal !== null && bodyVal !== "") {
    const n = Number(bodyVal);
    if (Number.isFinite(n) && n > 0) return Math.ceil(n);
  }

  const rawHeader =
    typeof headers?.get === "function"
      ? headers.get("retry-after") || headers.get("Retry-After")
      : headers?.["retry-after"] || headers?.["Retry-After"];
  if (!rawHeader) return 0;

  const trimmed = String(rawHeader).trim();
  if (/^\d+$/.test(trimmed)) {
    const secs = Number.parseInt(trimmed, 10);
    return secs > 0 ? secs : 0;
  }

  const parsedMs = Date.parse(trimmed);
  if (Number.isFinite(parsedMs)) {
    const diff = Math.ceil((parsedMs - Date.now()) / 1000);
    return diff > 0 ? diff : 0;
  }
  return 0;
}

/**
 * Map Neon Auth (Better Auth) HTTP status and payload into Corkfolk's designed auth states.
 * Copy follows DESIGN-DECISIONS.md: no fixed minutes or attempt counts.
 */
export function mapNeonAuthError(status, data, headers) {
  const code = String(data?.code || data?.error || "").toUpperCase();
  const rawMsg = String(data?.message || data?.error_description || "").toLowerCase();
  const retryAfterSeconds = parseRetryAfterSeconds(headers, data);

  if (
    status === 429 ||
    code.includes("TOO_MANY") ||
    code.includes("RATE_LIMIT") ||
    rawMsg.includes("too many") ||
    rawMsg.includes("rate limit") ||
    rawMsg.includes("locked")
  ) {
    return {
      errorCode: "TOO_MANY_ATTEMPTS",
      retryAfterSeconds,
      error: "Too many tries. Please wait a few minutes before trying again.",
    };
  }

  if (
    code.includes("EXPIRED") ||
    rawMsg.includes("expired")
  ) {
    return {
      errorCode: "CODE_EXPIRED",
      retryAfterSeconds,
      error: "This code has expired. Request a new one to continue.",
    };
  }

  if (
    code === "INVALID_OTP" ||
    code === "INVALID_CODE" ||
    code.includes("INVALID_OTP") ||
    rawMsg.includes("invalid otp") ||
    rawMsg.includes("invalid code") ||
    rawMsg.includes("incorrect") ||
    rawMsg.includes("wrong") ||
    status === 400 ||
    status === 401
  ) {
    return {
      errorCode: "WRONG_CODE",
      retryAfterSeconds,
      error: "That code does not match. Check the 6 digits in your email and try again.",
    };
  }

  return {
    errorCode: "UNKNOWN",
    retryAfterSeconds,
    error: data?.message || "Could not sign in. Please try again.",
  };
}

/** Email a one-time 6-digit sign-in code. Codes, unlike links, survive mail link scanners. */
export async function sendSignInCode(email) {
  const trimmed = String(email || "").trim();
  if (!trimmed) return { configured: isConfigured(), ok: false, errorCode: "INVALID_EMAIL", error: "Email address is required." };
  const r = await postAuth("/email-otp/send-verification-otp", { email: trimmed, type: "sign-in" });
  const retryAfterSeconds = parseRetryAfterSeconds(r.res?.headers, r.data);
  if (!r.ok) {
    if (!r.configured || r.error) {
      return { ...r, retryAfterSeconds, errorCode: "NETWORK" };
    }
    const mapped = mapNeonAuthError(r.status, r.data, r.res?.headers);
    const error =
      mapped.errorCode === "TOO_MANY_ATTEMPTS"
        ? mapped.error
        : r.data?.message || "Unable to send a sign-in code.";
    return { ...r, errorCode: mapped.errorCode, retryAfterSeconds: mapped.retryAfterSeconds, error };
  }
  return { ...r, retryAfterSeconds };
}

/** Exchange the emailed code for a session, and store the JWT for API calls. */
export async function verifySignInCode(email, code) {
  const r = await postAuth("/sign-in/email-otp", {
    email: String(email || "").trim(),
    otp: String(code || "").replace(/\s+/g, ""),
  });
  if (!r.ok) {
    if (!r.configured || r.error) {
      return { ...r, errorCode: "NETWORK", retryAfterSeconds: 0 };
    }
    const mapped = mapNeonAuthError(r.status, r.data, r.res?.headers);
    return { ...r, ...mapped };
  }
  const jwt = r.res?.headers?.get?.("set-auth-jwt") || "";
  if (jwt && r.data?.user) {
    const session = {
      access_token: jwt,
      user: r.data.user,
      expires_at: expiresAtFor(jwt, Math.floor(Date.now() / 1000) + 300),
    };
    saveSession(session);
    return { configured: true, ok: true, session };
  }
  const session = await refreshSession();
  if (session) return { configured: true, ok: true, session };
  return { configured: true, ok: false, errorCode: "SESSION_BLOCKED", error: "Signed in, but this browser blocked the session. Please try again or use another browser." };
}

/** Load /api/me for the current session (returns null on error/401). */
export async function fetchMe(accessToken) {
  const token = accessToken || getAccessToken();
  if (!token || typeof fetch !== "function") return null;
  try {
    const res = await fetch("/api/me", {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    return await res.json().catch(() => null);
  } catch {
    return null;
  }
}

/** Record acceptance of the current Terms of Use and Privacy Policy versions. */
export async function acceptTerms(accessToken, termsVersion, privacyVersion) {
  const token = accessToken || getAccessToken();
  if (!token || typeof fetch !== "function") {
    return { ok: false, error: "Not signed in." };
  }
  try {
    const res = await fetch("/api/me/accept-terms", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ termsVersion, privacyVersion }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, status: res.status, error: data.message || data.error || "Could not record Terms acceptance." };
    }
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err?.message || "Network error." };
  }
}

/** Build Better Auth social sign-in URL (Google), or return null if unconfigured. */
export function getOAuthUrl(provider = "google", callbackURL) {
  const { url } = readConfig();
  if (!url) return null;
  const params = new URLSearchParams({ provider: String(provider || "google") });
  if (callbackURL) params.set("callbackURL", String(callbackURL));
  return `${url}/sign-in/social?${params.toString()}`;
}

const SESSION_VERIFIER_PARAM = "neon_auth_session_verifier";

function readVerifierFromLocation() {
  if (typeof window === "undefined" || !window.location) return "";
  try {
    return new URLSearchParams(window.location.search || "").get(SESSION_VERIFIER_PARAM) || "";
  } catch {
    return "";
  }
}

function stripVerifierFromLocation() {
  if (typeof window === "undefined" || !window.location || !window.history?.replaceState) return;
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(SESSION_VERIFIER_PARAM)) return;
    url.searchParams.delete(SESSION_VERIFIER_PARAM);
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  } catch {
    /* ignore */
  }
}

/**
 * Fetch the current Neon Auth session. After a magic link or Google redirect, Neon Auth adds a
 * one-time `neon_auth_session_verifier` to the callback URL; forwarding it to `get-session` lets
 * the session load even when the browser blocks cross-site cookies. The JWT for our API comes
 * back in the `set-auth-jwt` header, with `/token` as a fallback.
 */
let refreshInFlight = null;

/**
 * Refresh once at a time: parallel callers share the same /auth/get-session request.
 */
export function refreshSession() {
  if (!refreshInFlight) {
    refreshInFlight = doRefreshSession().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

async function doRefreshSession() {
  const { url } = readConfig();
  if (!url || typeof fetch !== "function") return null;
  try {
    const verifier = readVerifierFromLocation();
    const sessionUrl = new URL(`${url}/get-session`);
    if (verifier) sessionUrl.searchParams.set(SESSION_VERIFIER_PARAM, verifier);

    const res = await fetch(sessionUrl.toString(), { credentials: "include" });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!data?.user) return null;
    if (verifier) stripVerifierFromLocation();

    let token = res.headers?.get?.("set-auth-jwt") || "";
    if (!token) {
      try {
        const tokenRes = await fetch(`${url}/token`, { credentials: "include" });
        if (tokenRes.ok) {
          const tJson = await tokenRes.json().catch(() => null);
          if (tJson?.token) token = tJson.token;
        }
      } catch {
        /* fall back to session token below */
      }
    }
    // Never fall back to the opaque session id: the API only accepts JWTs.

    const session = {
      access_token: token,
      user: data.user,
      // The JWT usually expires well before the session cookie, so trust its exp claim.
      expires_at: expiresAtFor(token, Math.floor(Date.now() / 1000) + 300),
    };
    if (!session.access_token) return null;
    saveSession(session);
    return session;
  } catch {
    return null;
  }
}

/** True only when Google sign-in has been switched on for this build (VITE_AUTH_GOOGLE=true). */
export function isGoogleEnabled() {
  if (!isConfigured()) return false;
  const win = typeof window !== "undefined" ? window : null;
  const flag =
    win?.CORKFOLK_CONFIG?.googleSignIn ??
    (typeof import.meta !== "undefined" && import.meta.env ? import.meta.env.VITE_AUTH_GOOGLE : "");
  return flag === true || String(flag || "").toLowerCase() === "true";
}

export function parseSessionFromHash(rawHash) {
  // Never accept bearer tokens from URL fragments; Neon Auth uses cookies + /token.
  const fromWindow = rawHash === undefined;
  const hashStr = fromWindow
    ? typeof window !== "undefined" && window.location
      ? window.location.hash
      : ""
    : String(rawHash || "");

  if (fromWindow && hashStr && typeof window !== "undefined" && window.history?.replaceState) {
    const params = new URLSearchParams(hashStr.replace(/^#/, ""));
    if (params.has("access_token") || params.has("token")) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  }
  return null;
}

export function getSession() {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw);
    if (!session || !session.access_token) return null;
    // Only signed JWTs work with our API. Drop anything else (an old opaque session id).
    if (String(session.access_token).split(".").length !== 3) {
      clearStoredSession();
      return null;
    }
    if (session.expires_at && Number(session.expires_at) * 1000 <= Date.now()) {
      clearStoredSession();
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

export function getAccessToken() {
  return getSession()?.access_token || null;
}

/** Seconds before expiry at which we refresh instead of sending the token. */
export const REFRESH_SKEW_SECONDS = 60;

function hadStoredSession() {
  const storage = getStorage();
  if (!storage) return false;
  try {
    return Boolean(storage.getItem(SESSION_STORAGE_KEY));
  } catch {
    return false;
  }
}

/**
 * Access token for an API call. If the stored token expires within 60 seconds (or already
 * has), refresh through /auth/get-session first. Only refreshes when this browser had a
 * session, so signed-out visitors never trigger auth requests.
 */
export async function getFreshAccessToken() {
  const had = hadStoredSession();
  const session = getSession();
  const now = Math.floor(Date.now() / 1000);
  if (session?.access_token) {
    const exp = Number(session.expires_at) || jwtExpiry(session.access_token);
    if (!exp || exp - now > REFRESH_SKEW_SECONDS) return session.access_token;
  } else if (!had) {
    return null;
  }
  const refreshed = await refreshSession();
  if (refreshed?.access_token) return refreshed.access_token;
  // Refresh failed: send what we still have (if not yet expired) and let the API decide.
  return session?.access_token || null;
}

export async function signOut() {
  clearStoredSession();
  const { url } = readConfig();
  if (!url) return { configured: false, ok: true };
  if (typeof fetch === "function") {
    try {
      await fetch(`${url}/sign-out`, { method: "POST", credentials: "include" });
    } catch {
      /* local session already cleared */
    }
  }
  return { configured: true, ok: true };
}

/**
 * Sign out on every device. Asks Neon Auth (Better Auth) to revoke all of this person's
 * sessions, then clears the local one. Returns { ok } so the page can say if the server
 * did not confirm. API tokens already issued stay valid until they expire (a few minutes).
 */
export async function signOutEverywhere() {
  const { url } = readConfig();
  let ok = false;
  if (url && typeof fetch === "function") {
    try {
      const res = await fetch(`${url}/revoke-sessions`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      ok = res.ok;
    } catch {
      ok = false;
    }
  }
  await signOut();
  return { configured: Boolean(url), ok };
}
