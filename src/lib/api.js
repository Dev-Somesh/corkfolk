/**
 * Shared API client, error extraction, system state renderers (403, 500, session expired),
 * and toast helpers for Corkfolk.
 * Zero em dashes.
 */

import { getAccessToken } from "./auth.js";
import { esc } from "./sanitize.js";
import { roleTagHtml, sessionExpiredDialog, showToast } from "./ui.js";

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

  if (auth && !headers.Authorization) {
    const token = await Promise.resolve(getAccessToken());
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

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

  const res = await fetch(url, { ...rest, headers, body: finalBody });
  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    const info = extractErrorInfo(res, data);
    if (res.status === 401 && handleSessionExpired) {
      if (typeof onBeforeSessionExpired === "function") {
        onBeforeSessionExpired();
      }
      triggerSessionExpired();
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

function formatContactList(people) {
  if (!Array.isArray(people) || people.length === 0) return "";
  return people
    .map((p) => {
      if (typeof p === "string") return p.trim();
      const name = String(p?.name || "").trim();
      const email = String(p?.email || "").trim();
      if (name && email) return `${name} (${email})`;
      return name || email;
    })
    .filter(Boolean)
    .join(", ");
}

/**
 * Render the 403 No Access state into a container element.
 * Shows the signed-in person's role and who to ask (Owner and Admins of that workspace).
 */
export function renderForbiddenState(
  container,
  {
    role = "",
    roles = null,
    owners = [],
    admins = [],
    workspaceName = "",
    homeHref = "/workspace.html",
    homeLabel = "Go to workspace",
  } = {}
) {
  if (!container) return null;
  container.innerHTML = "";

  const panel = document.createElement("section");
  panel.className = "cf-panel cf-error-state";
  panel.setAttribute("role", "alert");

  const eyebrow = document.createElement("span");
  eyebrow.className = "cf-eyebrow";
  eyebrow.textContent = "403 · Access needed";

  const h = document.createElement("h1");
  h.style.marginTop = "8px";
  h.textContent = "You don't have access to this page";

  const roleLine = document.createElement("p");
  roleLine.className = "cf-lede";
  roleLine.style.marginTop = "10px";
  if (role) {
    roleLine.innerHTML = `Your role${workspaceName ? ` in ${esc(workspaceName)}` : ""} is ${roleTagHtml(role, roles)}.`;
  } else {
    roleLine.textContent = "You're signed in, but your account doesn't have permission to open this.";
  }

  const askLine = document.createElement("p");
  askLine.style.color = "var(--muted)";
  askLine.style.margin = "10px 0 22px";
  const ownerList = formatContactList(owners);
  const adminList = formatContactList(admins);
  const contacts = [ownerList, adminList].filter(Boolean).join(", ");
  askLine.textContent = contacts
    ? `Ask an Owner or Admin of this workspace for access: ${contacts}.`
    : "Ask an Owner or Admin of this workspace for access.";

  const actions = document.createElement("div");
  actions.className = "cf-actions-row";

  const homeBtn = document.createElement("a");
  homeBtn.className = "btn-primary";
  homeBtn.href = homeHref;
  homeBtn.textContent = homeLabel;

  const backBtn = document.createElement("button");
  backBtn.type = "button";
  backBtn.className = "btn-ghost";
  backBtn.textContent = "Go back";
  backBtn.addEventListener("click", () => {
    if (typeof window !== "undefined" && window.history.length > 1) {
      window.history.back();
    } else if (typeof window !== "undefined") {
      window.location.assign(homeHref);
    }
  });

  actions.append(homeBtn, backBtn);
  panel.append(eyebrow, h, roleLine, askLine, actions);
  container.appendChild(panel);
  container.hidden = false;
  return panel;
}

/**
 * Render the 500 Something Broke state with Error ID, Try again, and Contact.
 */
export function renderServerErrorState(
  container,
  {
    requestId = "",
    message = "",
    onRetry = null,
    contactEmail = DEFAULT_CONTACT_EMAIL,
  } = {}
) {
  if (!container) return null;
  container.innerHTML = "";

  const panel = document.createElement("section");
  panel.className = "cf-panel cf-error-state";
  panel.setAttribute("role", "alert");

  const eyebrow = document.createElement("span");
  eyebrow.className = "cf-eyebrow";
  eyebrow.textContent = "500 · Something broke";

  const h = document.createElement("h1");
  h.style.marginTop = "8px";
  h.textContent = "Something broke on our end";

  const p = document.createElement("p");
  p.className = "cf-lede";
  p.style.marginTop = "10px";
  p.textContent = message || "We couldn't complete that request right now. Your data is safe.";

  panel.append(eyebrow, h, p);

  if (requestId) {
    const idBox = document.createElement("p");
    idBox.style.margin = "14px 0 0";
    idBox.style.fontSize = "14px";
    idBox.style.color = "var(--muted)";
    idBox.innerHTML = `Error ID: <code style="user-select:all">${esc(requestId)}</code>`;
    panel.appendChild(idBox);
  }

  const actions = document.createElement("div");
  actions.className = "cf-actions-row";
  actions.style.marginTop = "22px";

  const retryBtn = document.createElement("button");
  retryBtn.type = "button";
  retryBtn.className = "btn-primary";
  retryBtn.textContent = "Try again";
  retryBtn.addEventListener("click", () => {
    if (typeof onRetry === "function") onRetry();
    else if (typeof window !== "undefined") window.location.reload();
  });

  const contactLink = document.createElement("a");
  contactLink.className = "btn-ghost";
  const subject = encodeURIComponent(requestId ? `Corkfolk error (${requestId})` : "Corkfolk error");
  contactLink.href = `mailto:${contactEmail}?subject=${subject}`;
  contactLink.textContent = "Contact";

  actions.append(retryBtn, contactLink);
  panel.appendChild(actions);
  container.appendChild(panel);
  container.hidden = false;
  return panel;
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
