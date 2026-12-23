import {
  isConfigured,
  sendMagicLink,
  getOAuthUrl,
  refreshSession,
  getSession,
  signOut,
} from "/src/lib/auth.js";
import { esc } from "/src/lib/sanitize.js";

/**
 * Sanitize ?next= to a relative path starting with a single "/" (never "//" or external origin).
 */
export function sanitizeNextPath(rawNext, fallback = "/create.html") {
  const val = String(rawNext || "").trim();
  if (!val) return fallback;
  if (!val.startsWith("/")) return fallback;
  if (val.startsWith("//") || val.startsWith("/\\")) return fallback;
  try {
    const u = new URL(val, window.location.origin);
    if (u.origin !== window.location.origin) return fallback;
    return u.pathname + u.search + u.hash;
  } catch {
    return fallback;
  }
}

function initAccessibleValidation(root = document) {
  const announcer = document.createElement("div");
  announcer.setAttribute("aria-live", "polite");
  announcer.className = "visually-hidden";
  document.body.append(announcer);

  let timer;
  const linkError = (el, shown) => {
    const errorId = el.dataset?.error;
    if (!errorId) return;
    const ids = (el.getAttribute("aria-describedby") || "")
      .split(/\s+/)
      .filter((id) => id && id !== errorId);
    if (shown) ids.push(errorId);
    if (ids.length) el.setAttribute("aria-describedby", ids.join(" "));
    else el.removeAttribute("aria-describedby");
  };

  const sync = (el, announce = false) => {
    if (!el?.matches?.("input, select, textarea")) return;
    const invalid = el.matches(":user-invalid") || el.classList.contains("user-invalid-fallback");
    el.setAttribute("aria-invalid", invalid ? "true" : "false");
    linkError(el, invalid);
    if (invalid && announce) {
      const errNode = el.dataset?.error ? document.getElementById(el.dataset.error) : null;
      if (errNode) {
        clearTimeout(timer);
        announcer.textContent = "";
        timer = setTimeout(() => {
          announcer.textContent = errNode.textContent.trim();
        }, 350);
      }
    }
  };

  root.querySelectorAll("input, select, textarea").forEach((el) => {
    el.setAttribute("aria-invalid", "false");
  });
  root.addEventListener("blur", (e) => sync(e.target, true), true);
  root.addEventListener("input", (e) => {
    if (e.target?.getAttribute?.("aria-invalid") === "true") sync(e.target, false);
  });
  root.addEventListener("change", (e) => sync(e.target, true), true);
  root.addEventListener("invalid", (e) => {
    e.target?.classList?.add("user-invalid-fallback");
    sync(e.target, false);
  }, true);
}

function setBanner(el, type, html) {
  if (!el) return;
  el.className = `alert-banner ${type}`;
  el.innerHTML = html;
  el.hidden = false;
}

async function init() {
  initAccessibleValidation(document);

  const params = new URLSearchParams(window.location.search || "");
  const safeNext = sanitizeNextPath(params.get("next"), "/create.html");
  const callbackURL = window.location.origin + safeNext;

  let session = getSession();
  if (!session) {
    session = await refreshSession();
  }

  const configNotice = document.getElementById("configNotice");
  const statusBanner = document.getElementById("statusBanner");
  const signedInPanel = document.getElementById("signedInPanel");
  const signedInUser = document.getElementById("signedInUser");
  const continueLink = document.getElementById("continueLink");
  const signOutBtn = document.getElementById("signOutBtn");
  const loginPanel = document.getElementById("loginPanel");
  const navCreateBoard = document.getElementById("navCreateBoard");
  const form = document.getElementById("magicLinkForm");
  const emailInput = document.getElementById("loginEmail");
  const acceptTermsInput = document.getElementById("acceptTerms");
  const magicSubmitBtn = document.getElementById("magicSubmitBtn");
  const googleOAuthBtn = document.getElementById("googleOAuthBtn");

  const configured = isConfigured();
  if (navCreateBoard) {
    navCreateBoard.hidden = !configured;
  }
  if (!configured && configNotice) {
    configNotice.hidden = false;
    if (!session && loginPanel) {
      loginPanel.hidden = true;
    }
  }

  if (session) {
    signedInPanel.hidden = false;
    loginPanel.hidden = true;
    const label = session.user?.email || session.user?.name || "Authenticated session";
    signedInUser.textContent = `Signed in as ${label}.`;
    continueLink.href = safeNext;
  }

  signOutBtn?.addEventListener("click", async () => {
    await signOut();
    signedInPanel.hidden = true;
    loginPanel.hidden = false;
    setBanner(statusBanner, "info", "<div>You have been signed out.</div>");
  });

  const oauthUrl = getOAuthUrl("google", callbackURL);
  if (googleOAuthBtn) {
    if (oauthUrl) {
      googleOAuthBtn.href = oauthUrl;
    } else {
      googleOAuthBtn.setAttribute("aria-disabled", "true");
      googleOAuthBtn.addEventListener("click", (e) => {
        e.preventDefault();
        setBanner(
          statusBanner,
          "info",
          "<div>Google sign-in is unavailable while Neon Auth is unconfigured in demo mode.</div>"
        );
      });
    }
  }

  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!emailInput.checkValidity()) {
      emailInput.classList.add("user-invalid-fallback");
      emailInput.setAttribute("aria-invalid", "true");
      emailInput.focus();
      return;
    }

    if (acceptTermsInput && !acceptTermsInput.checkValidity()) {
      acceptTermsInput.classList.add("user-invalid-fallback");
      acceptTermsInput.setAttribute("aria-invalid", "true");
      acceptTermsInput.focus();
      return;
    }

    if (!configured) {
      setBanner(
        statusBanner,
        "info",
        "<div>Neon Auth is not configured in this local/demo environment. Configure <code>VITE_NEON_AUTH_URL</code> to enable magic links.</div>"
      );
      return;
    }

    magicSubmitBtn.disabled = true;
    magicSubmitBtn.textContent = "Sending link...";
    try {
      const result = await sendMagicLink(emailInput.value.trim(), callbackURL);
      if (!result.ok) {
        setBanner(
          statusBanner,
          "error",
          `<div><strong>Could not send sign-in link:</strong> ${esc(result.error || "Unknown error.")}</div>`
        );
      } else {
        setBanner(
          statusBanner,
          "success",
          `<div><strong>Check your inbox.</strong> We sent a magic sign-in link to <strong>${esc(emailInput.value.trim())}</strong>.</div>`
        );
      }
    } finally {
      magicSubmitBtn.disabled = false;
      magicSubmitBtn.textContent = "Send sign-in link";
    }
  });
}

init();
