/**
 * Shared API client, error extraction, system state renderers (403, 500, session expired),
 * and toast helpers for Corkfolk.
 * Zero em dashes.
 */

import { getFreshAccessToken, refreshSession } from "./auth.js";
import { openDialog, renderErrorScreen, sessionExpiredDialog, showToast } from "./ui.js";

const DEFAULT_CONTACT_EMAIL = "corkfolk@someshbhardwaj.dev";

export class ApiClientError extends Error {
  /**
   * @param {string} message
   * @param {{ status?: number, code?: string, requestId?: string, details?: unknown }} [meta]
   */
  constructor(message, meta = {}) {
    super(message);
    this.name = "ApiClientError";
    this.status = meta.status ?? 0;
    this.code = meta.code || "UNKNOWN_ERROR";
    this.requestId = meta.requestId || "";
    this.details = meta.details;
  }
}

/**
 * Extract structured error metadata (including requestId for 500s) from a Response + parsed JSON.
 */
export function extractErrorInfo(res, data) {
  const errObj = data && typeof data.error === "object" ? data.error : null;
  const code = errObj?.code || (res?.status === 401 ? "UNAUTHORIZED" : res?.status === 403 ? "FORBIDDEN" : "INTERNAL_ERROR");
  const message =
    errObj?.message ||
    (typeof data?.error === "string" ? data.error : "") ||
    data?.message ||
    (res?.status ? `Request failed (${res.status}).` : "Network request failed.");
  const headerReqId = res?.headers?.get?.("x-request-id") || res?.headers?.get?.("X-Request-Id") || "";
  const requestId = String(errObj?.requestId || data?.requestId || headerReqId || "").trim();
  const details = errObj?.details;
  return { code, message, requestId, details };
}

let activeSessionPrompt = null;

/**
 * Prompt the user to sign in again once if their session expired (401).
 * Dispatches `corkfolk:session-expired` first so pages can flush unsaved drafts.
 */
export function triggerSessionExpired(options = {}) {
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent("corkfolk:session-expired"));
    } catch {
      /* ignore */
    }
  }
  if (typeof document === "undefined") {
    return Promise.resolve(false);
  }
  if (!activeSessionPrompt) {
    activeSessionPrompt = Promise.resolve(sessionExpiredDialog(options)).finally(() => {
      activeSessionPrompt = null;
    });
  }
  return activeSessionPrompt;
}

let activeTermsPrompt = null;

/**
 * A 403 with code TERMS_REQUIRED means the person has not accepted the current terms.
 * Show one short sheet that sends them to the sign-in page (which shows the terms step)
 * and brings them back here afterwards.
 */
export function triggerTermsRequired() {
  if (typeof document === "undefined") return Promise.resolve(false);
  if (!activeTermsPrompt) {
    const next = encodeURIComponent(window.location.pathname + window.location.search);
    activeTermsPrompt = openDialog({
      title: "Please accept the updated terms",
      body: "Our terms have changed since you last signed in. Have a quick look and accept them to carry on. We'll bring you back here.",
      variant: "confirm",
      actions: [
        { label: "Not now", value: "later", variant: "ghost" },
        {
          label: "Review terms",
          value: "terms",
          variant: "primary",
          autofocus: true,
          onClick: (dlg) => {
            dlg.close("terms");
            window.location.href = `/login.html?next=${next}`;
          },
        },
      ],
    }).then((v) => v === "terms").finally(() => {
      activeTermsPrompt = null;
    });
  }
  return activeTermsPrompt;
}

async function checkTermsRequired(res) {
  if (!res || res.status !== 403 || typeof res.clone !== "function") return;
  try {
    const data = await res.clone().json();
    if (data?.error?.code === "TERMS_REQUIRED") triggerTermsRequired();
  } catch {
    /* not JSON */
  }
}

/**
 * fetch() with the signed-in person's token. Refreshes the token first if it expires within
 * 60 seconds, and on a 401 refreshes once and retries once. The retry is never retried, so
 * there is no loop. Returns the raw Response; callers handle a final 401 themselves.
 */
export async function authedFetch(url, init = {}) {
  const baseHeaders = { ...(init.headers || {}) };
  delete baseHeaders.Authorization;
  const send = (token) =>
    fetch(url, {
      ...init,
      headers: token ? { ...baseHeaders, Authorization: `Bearer ${token}` } : baseHeaders,
    });

  const token = await getFreshAccessToken();
  const res = await send(token);
  if (res.status !== 401 || !token) {
    await checkTermsRequired(res);
    return res;
  }

  const refreshed = await refreshSession();
  if (!refreshed?.access_token || refreshed.access_token === token) return res;
  const retried = await send(refreshed.access_token);
  await checkTermsRequired(retried);
  return retried;
}

/**
 * Fetch wrapper with automatic Bearer token, JSON parsing, requestId extraction,
 * and 401 session-expired handling.
 */
export async function apiFetch(url, options = {}) {
  const {
    auth = true,
    handleSessionExpired = true,
    onBeforeSessionExpired,
    headers: customHeaders = {},
    body,
    ...rest
  } = options;

  const headers = {
    Accept: "application/json",
    ...customHeaders,
  };

  let finalBody = body;
  if (
    body !== undefined &&
    body !== null &&
    typeof body === "object" &&
    !(body instanceof FormData) &&
    !(body instanceof Blob) &&
    !(body instanceof URLSearchParams)
  ) {
    if (!headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    finalBody = JSON.stringify(body);
  }

  const res = auth && !headers.Authorization
    ? await authedFetch(url, { ...rest, headers, body: finalBody })
    : await fetch(url, { ...rest, headers, body: finalBody });

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    const info = extractErrorInfo(res, data);
    if (res.status === 401 && handleSessionExpired) {
      if (typeof onBeforeSessionExpired === "function") {
        onBeforeSessionExpired();
      }
      triggerSessionExpired({ draftSaved: typeof onBeforeSessionExpired === "function" });
    }
    if (res.status === 403 && info.code === "TERMS_REQUIRED") {
      if (typeof onBeforeSessionExpired === "function") onBeforeSessionExpired();
      triggerTermsRequired();
    }
    throw new ApiClientError(info.message, {
      status: res.status,
      code: info.code,
      requestId: info.requestId,
      details: info.details,
    });
  }

  return data;
}

function toHelper(p, role) {
  if (typeof p === "string") return { name: p.trim(), email: p.includes("@") ? p.trim() : "", role };
  return { name: String(p?.name || "").trim(), email: String(p?.email || "").trim(), role };
}

/**
 * Render the 403 No Access screen into a container (shared screen from ui.js).
 * Shows the signed-in person's role and who can help (owner and admins).
 */
export function renderForbiddenState(
  container,
  { role = "", roles = null, owners = [], admins = [], workspaceName = "", email = "", homeHref = "/workspace.html", homeLabel = "Back to workspace" } = {}
) {
  if (!container) return null;
  const helpers = [
    ...(Array.isArray(owners) ? owners : []).map((p) => toHelper(p, "owner")),
    ...(Array.isArray(admins) ? admins : []).map((p) => toHelper(p, "admin")),
  ];
  return renderErrorScreen(403, { container, role, roles, workspaceName, email, helpers, homeHref, homeLabel });
}

/** Render the 500 screen with the request id, Try again and a contact link. */
export function renderServerErrorState(
  container,
  { requestId = "", message = "", onRetry = null, contactEmail = DEFAULT_CONTACT_EMAIL } = {}
) {
  if (!container) return null;
  return renderErrorScreen(500, { container, requestId, body: message || undefined, onRetry, contactEmail });
}

export function notifySaved(message = "Saved.") {
  return showToast({ type: "success", message });
}

export function notifyFailed(message = "Could not save changes.", requestId = "") {
  const full = requestId ? `${message} (Error ID: ${requestId})` : message;
  return showToast({ type: "error", message: full });
}

export function notifyUndo(message, onUndo) {
  return showToast({
    type: "undo",
    message,
    actionLabel: "Undo",
    onAction: onUndo,
  });
}
