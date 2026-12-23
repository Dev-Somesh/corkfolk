import {
  isConfigured,
  sendSignInCode,
  verifySignInCode,
  getOAuthUrl,
  refreshSession,
  isGoogleEnabled,
  getSession,
  signOut,
} from "/src/lib/auth.js";
import { esc } from "/src/lib/sanitize.js";
import { initChrome } from "/src/lib/chrome.js";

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
    let inviteOnlyBlocked = false;
    if (session.access_token) {
      try {
        const meRes = await fetch("/api/me", {
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        if (meRes.status === 403) {
          const meErr = await meRes.json().catch(() => ({}));
          if (meErr?.error?.code === "INVITE_ONLY") {
            inviteOnlyBlocked = true;
            await signOut().catch(() => {});
          }
        }
      } catch {
        // Ignore network errors on optional invite-only check
      }
    }

    if (inviteOnlyBlocked) {
      signedInPanel.hidden = true;
      loginPanel.hidden = false;
      setBanner(
        statusBanner,
        "info",
        '<div><strong>Corkfolk is invite only for now.</strong> <a href="/index.html#early">Ask for early access</a> to get your invite.</div>'
      );
    } else {
      signedInPanel.hidden = false;
      loginPanel.hidden = true;
      const label = session.user?.email || session.user?.name || "Authenticated session";
      signedInUser.textContent = `Signed in as ${label}.`;
      continueLink.href = safeNext;
    }
  }

  signOutBtn?.addEventListener("click", async () => {
    await signOut();
    signedInPanel.hidden = true;
    loginPanel.hidden = false;
    setBanner(statusBanner, "info", "<div>You have been signed out.</div>");
  });

  const googleSignIn = document.getElementById("googleSignIn");
  const oauthUrl = isGoogleEnabled() ? getOAuthUrl("google", callbackURL) : null;
  if (googleSignIn && googleOAuthBtn && oauthUrl) {
    googleOAuthBtn.href = oauthUrl;
    googleSignIn.hidden = false;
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
        "<div>Neon Auth is not configured in this local/demo environment. Configure <code>VITE_NEON_AUTH_URL</code> to enable sign-in.</div>"
      );
      return;
    }

    magicSubmitBtn.disabled = true;
    magicSubmitBtn.textContent = "Sending code...";
    try {
      const result = await sendSignInCode(emailInput.value.trim());
      if (!result.ok) {
        setBanner(
          statusBanner,
          "error",
          `<div><strong>Could not send a code:</strong> ${esc(result.error || "Unknown error.")}</div>`
        );
      } else {
        setBanner(
          statusBanner,
          "success",
          `<div><strong>Check your inbox.</strong> We sent a 6-digit code to <strong>${esc(emailInput.value.trim())}</strong>.</div>`
        );
        form.hidden = true;
        codeForm.hidden = false;
        codeInput.focus();
      }
    } finally {
      magicSubmitBtn.disabled = false;
      magicSubmitBtn.textContent = "Email me a code";
    }
  });

  const codeForm = document.getElementById("codeForm");
  const codeInput = document.getElementById("loginCode");
  const codeSubmitBtn = document.getElementById("codeSubmitBtn");
  document.getElementById("codeBackBtn")?.addEventListener("click", () => {
    codeForm.hidden = true;
    form.hidden = false;
    codeInput.value = "";
    emailInput.focus();
  });
  codeForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(codeInput.value.replace(/\s+/g, ""))) {
      codeInput.classList.add("user-invalid-fallback");
      codeInput.setAttribute("aria-invalid", "true");
      codeInput.focus();
      return;
    }
    codeSubmitBtn.disabled = true;
    codeSubmitBtn.textContent = "Signing in...";
    try {
      const result = await verifySignInCode(emailInput.value.trim(), codeInput.value);
      if (result.ok) {
        window.location.assign(safeNext);
        return;
      }
      setBanner(statusBanner, "error", `<div><strong>Could not sign in:</strong> ${esc(result.error || "Unknown error.")}</div>`);
    } finally {
      codeSubmitBtn.disabled = false;
      codeSubmitBtn.textContent = "Sign in";
    }
  });
}

initChrome({ mode: "public", currentPage: "login.html" });
init();
