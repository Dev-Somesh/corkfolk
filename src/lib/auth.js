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

/** Build Better Auth social sign-in URL (Google), or return null if unconfigured. */
export function getOAuthUrl(provider = "google", callbackURL) {
  const { url } = readConfig();
  if (!url) return null;
  const params = new URLSearchParams({ provider: String(provider || "google") });
  if (callbackURL) params.set("callbackURL", String(callbackURL));
  return `${url}/sign-in/social?${params.toString()}`;
}

/**
 * Fetch current Neon Auth session (`get-session`) and JWT (`token`) when signed in via cookies,
 * or parse a token passed in the URL hash/query and strip it from the address bar.
 */
export async function refreshSession() {
  const { url } = readConfig();
  if (!url || typeof fetch !== "function") return null;
  try {
    const res = await fetch(`${url}/get-session`, { credentials: "include" });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!data?.user) return null;

    let token = data.session?.token || "";
    try {
      const tokenRes = await fetch(`${url}/token`, { credentials: "include" });
      if (tokenRes.ok) {
        const tJson = await tokenRes.json().catch(() => null);
        if (tJson?.token) token = tJson.token;
      }
    } catch {
      /* fallback to session token */
    }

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

export function parseSessionFromHash(rawHash) {
  const fromWindow = rawHash === undefined;
  const hashStr = fromWindow
    ? typeof window !== "undefined" && window.location
      ? window.location.hash
      : ""
    : String(rawHash || "");

  if (!hashStr || hashStr.length < 2) return null;
  const params = new URLSearchParams(hashStr.replace(/^#/, ""));
  const accessToken = params.get("access_token") || params.get("token");
  if (!accessToken) return null;

  const expiresIn = Number(params.get("expires_in")) || 3600;
  const expiresAtParam = Number(params.get("expires_at"));
  const expiresAt = Number.isFinite(expiresAtParam) && expiresAtParam > 0
    ? expiresAtParam
    : Math.floor(Date.now() / 1000) + expiresIn;

  const session = {
    access_token: accessToken,
    expires_in: expiresIn,
    expires_at: expiresAt,
  };
  saveSession(session);

  if (fromWindow && typeof window !== "undefined" && window.history?.replaceState) {
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }
  return session;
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
