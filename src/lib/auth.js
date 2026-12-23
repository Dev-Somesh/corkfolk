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

  return {
    url: String(url || "").trim().replace(/\/+$/, ""),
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

/** Email a one-time 6-digit sign-in code. Codes, unlike links, survive mail link scanners. */
export async function sendSignInCode(email) {
  const trimmed = String(email || "").trim();
  if (!trimmed) return { configured: isConfigured(), ok: false, error: "Email address is required." };
  const r = await postAuth("/email-otp/send-verification-otp", { email: trimmed, type: "sign-in" });
  if (!r.ok && !r.error) r.error = r.data?.message || "Unable to send a sign-in code.";
  return r;
}

/** Exchange the emailed code for a session, and store the JWT for API calls. */
export async function verifySignInCode(email, code) {
  const r = await postAuth("/sign-in/email-otp", {
    email: String(email || "").trim(),
    otp: String(code || "").replace(/\s+/g, ""),
  });
  if (!r.ok) {
    return { ...r, error: r.error || (r.data?.code === "INVALID_OTP" ? "That code is not right or has expired." : r.data?.message || "Could not sign in.") };
  }
  const jwt = r.res?.headers?.get?.("set-auth-jwt") || "";
  if (jwt && r.data?.user) {
    const session = { access_token: jwt, user: r.data.user, expires_at: Math.floor(Date.now() / 1000) + 3600 };
    saveSession(session);
    return { configured: true, ok: true, session };
  }
  const session = await refreshSession();
  if (session) return { configured: true, ok: true, session };
  return { configured: true, ok: false, error: "Signed in, but this browser blocked the session. Please try again or use another browser." };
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
export async function refreshSession() {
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
    if (!token) token = data.session?.token || "";

    const session = {
      access_token: token,
      user: data.user,
      expires_at: data.session?.expiresAt ? Math.floor(new Date(data.session.expiresAt).getTime() / 1000) : Math.floor(Date.now() / 1000) + 3600,
    };
    if (session.access_token) saveSession(session);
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
