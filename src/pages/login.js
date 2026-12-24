import {
  acceptTerms,
  fetchMe,
  getOAuthUrl,
  getSession,
  isConfigured,
  isGoogleEnabled,
  refreshSession,
  sendSignInCode,
  signOut,
  verifySignInCode,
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

function resolveDestination(hasExplicitNext, safeNext, meData) {
  // Super Admins go to the internal dashboard, unless they were heading to a specific
  // page other than the default board creator.
  if (meData?.isSuperAdmin && (!hasExplicitNext || safeNext.startsWith("/create.html"))) {
    return "/superadmin.html";
  }
  if (hasExplicitNext) return safeNext;
  if (meData && Array.isArray(meData.workspaces) && meData.workspaces.length > 0) {
    return "/workspace.html";
  }
  return safeNext;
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

  root.querySelectorAll("input:not(.cf-otp-digit), select, textarea").forEach((el) => {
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

function clearBanner(el) {
  if (!el) return;
  el.hidden = true;
  el.innerHTML = "";
}

function formatCooldown(seconds) {
  const s = Math.max(0, Math.ceil(Number(seconds) || 0));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

async function init() {
  initAccessibleValidation(document);

  const params = new URLSearchParams(window.location.search || "");
  const rawNext = params.get("next");
  const safeNext = sanitizeNextPath(rawNext, "/create.html");
  const hasExplicitNext = Boolean(rawNext && sanitizeNextPath(rawNext, "") !== "");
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
  const termsPanel = document.getElementById("termsPanel");
  const termsForm = document.getElementById("termsForm");
  const acceptTermsCheckbox = document.getElementById("acceptTermsCheckbox");
  const acceptTermsBtn = document.getElementById("acceptTermsBtn");
  const termsSignOutBtn = document.getElementById("termsSignOutBtn");
  const loginPanel = document.getElementById("loginPanel");
  const navCreateBoard = document.getElementById("navCreateBoard");
  const form = document.getElementById("magicLinkForm");
  const emailInput = document.getElementById("loginEmail");
  const magicSubmitBtn = document.getElementById("magicSubmitBtn");
  const codeForm = document.getElementById("codeForm");
  const codeSentTo = document.getElementById("codeSentTo");
  const codeErrorEl = document.getElementById("loginCodeError");
  const codeSubmitBtn = document.getElementById("codeSubmitBtn");
  const codeBackBtn = document.getElementById("codeBackBtn");
  const resendCodeBtn = document.getElementById("resendCodeBtn");
  const resendCooldownEl = document.getElementById("resendCooldown");
  const googleOAuthBtn = document.getElementById("googleOAuthBtn");
  const otpDigits = Array.from(document.querySelectorAll(".cf-otp-digit"));
  const codeHeading = document.getElementById("code-heading");
  const codeNotice = document.getElementById("codeNotice");
  const redirectPanel = document.getElementById("redirectPanel");
  const redirectLink = document.getElementById("redirectLink");
  const inviteOnlyPanel = document.getElementById("inviteOnlyPanel");
  const inviteOnlyEmail = document.getElementById("inviteOnlyEmail");
  const lockoutPanel = document.getElementById("lockoutPanel");
  const lockoutEmail = document.getElementById("lockoutEmail");
  const lockoutNote = document.getElementById("lockoutNote");
  const googleSignInEl = document.getElementById("googleSignIn");

  // Extra designed states (invite only, too many tries, redirecting) sit beside the main panels.
  let lockoutTimer = null;
  const hideStatePanels = () => {
    if (redirectPanel) redirectPanel.hidden = true;
    if (inviteOnlyPanel) inviteOnlyPanel.hidden = true;
    if (lockoutPanel) lockoutPanel.hidden = true;
    if (lockoutTimer) {
      clearInterval(lockoutTimer);
      lockoutTimer = null;
    }
  };
  const showStatePanel = (panel) => {
    hideStatePanels();
    if (loginPanel) loginPanel.hidden = true;
    if (signedInPanel) signedInPanel.hidden = true;
    if (termsPanel) termsPanel.hidden = true;
    if (panel) panel.hidden = false;
  };
  const setCodeView = (mode, email) => {
    const target = esc(email || "your email");
    if (mode === "expired") {
      if (codeHeading) codeHeading.textContent = "That code has expired";
      if (codeSentTo) codeSentTo.innerHTML = `Codes only work for a short while. We can send a fresh one to <strong>${target}</strong>.`;
    } else {
      if (codeHeading) codeHeading.textContent = "Check your email";
      if (codeSentTo) codeSentTo.innerHTML = `We sent a 6-digit code to <strong>${target}</strong>. It works for a few minutes.`;
    }
  };
  const setCodeNotice = (text, tone = "warn") => {
    if (!codeNotice) return;
    codeNotice.className = `auth-note ${tone}`;
    codeNotice.textContent = text || "";
    codeNotice.hidden = !text;
  };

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

  let pendingTermsVersions = null;
  let cooldownTimer = null;
  let activeEmail = "";

  const stopCooldown = () => {
    if (cooldownTimer) {
      clearInterval(cooldownTimer);
      cooldownTimer = null;
    }
    if (resendCodeBtn) {
      resendCodeBtn.disabled = false;
      resendCodeBtn.hidden = false;
    }
    if (resendCooldownEl) resendCooldownEl.textContent = "";
  };

  const startCooldown = (seconds) => {
    stopCooldown();
    let remaining = Math.ceil(Number(seconds) || 0);
    if (remaining <= 0) return;

    const render = () => {
      if (!resendCodeBtn || !resendCooldownEl) return;
      if (remaining <= 0) {
        stopCooldown();
        return;
      }
      resendCodeBtn.disabled = true;
      resendCodeBtn.hidden = true;
      resendCooldownEl.textContent = `Resend code in ${formatCooldown(remaining)}`;
    };

    render();
    cooldownTimer = setInterval(() => {
      remaining -= 1;
      render();
    }, 1000);
  };

  const clearOtpError = () => {
    otpDigits.forEach((d) => d.setAttribute("aria-invalid", "false"));
    if (codeErrorEl) codeErrorEl.style.display = "none";
  };

  const showOtpError = (msg) => {
    otpDigits.forEach((d) => d.setAttribute("aria-invalid", "true"));
    if (codeErrorEl) {
      codeErrorEl.textContent = msg;
      codeErrorEl.style.display = "block";
    }
  };

  const getOtpValue = () => otpDigits.map((d) => d.value.replace(/\D/g, "")).join("");

  const clearOtpInputs = () => {
    otpDigits.forEach((d) => {
      d.value = "";
    });
    clearOtpError();
  };

  const fillOtpFromIndex = (startIdx, rawDigits) => {
    const digits = String(rawDigits || "").replace(/\D/g, "");
    if (!digits) return;
    let idx = digits.length >= 6 ? 0 : startIdx;
    for (const ch of digits) {
      if (idx >= otpDigits.length) break;
      otpDigits[idx].value = ch;
      idx += 1;
    }
    const nextFocus = Math.min(idx, otpDigits.length - 1);
    otpDigits[nextFocus]?.focus();
    clearOtpError();
  };

  otpDigits.forEach((input, idx) => {
    input.addEventListener("input", (e) => {
      const cleaned = input.value.replace(/\D/g, "");
      if (cleaned.length > 1) {
        fillOtpFromIndex(idx, cleaned);
        return;
      }
      input.value = cleaned;
      clearOtpError();
      if (cleaned && idx < otpDigits.length - 1) {
        otpDigits[idx + 1]?.focus();
      }
    });

    input.addEventListener("paste", (e) => {
      const text = e.clipboardData?.getData("text") || "";
      const digits = text.replace(/\D/g, "");
      if (!digits) return;
      e.preventDefault();
      fillOtpFromIndex(idx, digits);
    });

    input.addEventListener("keydown", (e) => {
      if (e.key === "Backspace") {
        if (!input.value && idx > 0) {
          e.preventDefault();
          otpDigits[idx - 1].value = "";
          otpDigits[idx - 1].focus();
        } else {
          clearOtpError();
        }
      } else if (e.key === "ArrowLeft" && idx > 0) {
        e.preventDefault();
        otpDigits[idx - 1].focus();
      } else if (e.key === "ArrowRight" && idx < otpDigits.length - 1) {
        e.preventDefault();
        otpDigits[idx + 1].focus();
      }
    });
  });

  const handleAuthenticated = async (activeSession, { redirectOnComplete = false } = {}) => {
    // Invite-only beta: /api/me answers 403 INVITE_ONLY for accounts without an invite.
    let meData = null;
    if (activeSession?.access_token) {
      try {
        const meRes = await fetch("/api/me", {
          headers: { Authorization: `Bearer ${activeSession.access_token}` },
        });
        if (meRes.status === 403) {
          const meErr = await meRes.json().catch(() => ({}));
          if (meErr?.error?.code === "INVITE_ONLY") {
            await signOut().catch(() => {});
            if (form) form.hidden = false;
            if (codeForm) codeForm.hidden = true;
            clearBanner(statusBanner);
            if (inviteOnlyEmail) {
              inviteOnlyEmail.textContent = activeSession.user?.email || activeEmail || "this email";
            }
            showStatePanel(inviteOnlyPanel);
            return;
          }
        } else if (meRes.status === 401) {
          // The stored session doesn't work any more: start a fresh sign-in.
          await signOut().catch(() => {});
          hideStatePanels();
          if (signedInPanel) signedInPanel.hidden = true;
          if (termsPanel) termsPanel.hidden = true;
          if (loginPanel) loginPanel.hidden = false;
          if (form) form.hidden = false;
          if (codeForm) codeForm.hidden = true;
          return;
        } else if (meRes.ok) {
          meData = await meRes.json().catch(() => null);
        }
      } catch {
        meData = null;
      }
    }
    if (meData?.needsTermsAcceptance) {
      pendingTermsVersions = {
        termsVersion: meData.currentTermsVersion,
        privacyVersion: meData.currentPrivacyVersion,
      };
      if (loginPanel) loginPanel.hidden = true;
      if (signedInPanel) signedInPanel.hidden = true;
      if (termsPanel) termsPanel.hidden = false;
      clearBanner(statusBanner);
      acceptTermsCheckbox?.focus();
      return;
    }

    const dest = resolveDestination(hasExplicitNext, safeNext, meData);
    if (redirectOnComplete) {
      if (redirectLink) redirectLink.href = dest;
      clearBanner(statusBanner);
      showStatePanel(redirectPanel);
      window.location.assign(dest);
      return;
    }

    if (signedInPanel) signedInPanel.hidden = false;
    if (loginPanel) loginPanel.hidden = true;
    if (termsPanel) termsPanel.hidden = true;
    const label = activeSession.user?.email || activeSession.user?.name || "Authenticated session";
    if (signedInUser) signedInUser.textContent = `Signed in as ${label}.`;
    if (continueLink) continueLink.href = dest;
  };

  if (session) {
    await handleAuthenticated(session, { redirectOnComplete: false });
  }

  const handleSignOut = async () => {
    await signOut();
    stopCooldown();
    hideStatePanels();
    pendingTermsVersions = null;
    if (signedInPanel) signedInPanel.hidden = true;
    if (termsPanel) termsPanel.hidden = true;
    if (loginPanel) loginPanel.hidden = !configured;
    if (form) form.hidden = false;
    if (codeForm) codeForm.hidden = true;
    clearOtpInputs();
    setBanner(statusBanner, "info", "<div>You have been signed out.</div>");
  };

  signOutBtn?.addEventListener("click", handleSignOut);

  const backToEmail = () => {
    stopCooldown();
    hideStatePanels();
    clearBanner(statusBanner);
    if (loginPanel) loginPanel.hidden = !configured;
    if (codeForm) codeForm.hidden = true;
    if (form) form.hidden = false;
    if (googleSignInEl && googleOAuthBtn?.getAttribute("href") !== "#") googleSignInEl.hidden = false;
    clearOtpInputs();
    emailInput?.focus();
  };
  document.getElementById("inviteOnlyBackBtn")?.addEventListener("click", backToEmail);
  document.getElementById("lockoutBackBtn")?.addEventListener("click", backToEmail);
  termsSignOutBtn?.addEventListener("click", handleSignOut);

  const googleSignIn = document.getElementById("googleSignIn");
  const oauthUrl = isGoogleEnabled() ? getOAuthUrl("google", callbackURL) : null;
  if (googleSignIn && googleOAuthBtn && oauthUrl) {
    googleOAuthBtn.href = oauthUrl;
    googleSignIn.hidden = false;
  }

  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearBanner(statusBanner);
    if (!emailInput.checkValidity()) {
      emailInput.classList.add("user-invalid-fallback");
      emailInput.setAttribute("aria-invalid", "true");
      emailInput.focus();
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

    activeEmail = emailInput.value.trim();
    magicSubmitBtn.disabled = true;
    magicSubmitBtn.textContent = "Sending code...";
    try {
      const result = await sendSignInCode(activeEmail);
      if (!result.ok) {
        if (result.retryAfterSeconds > 0) startCooldown(result.retryAfterSeconds);
        setBanner(
          statusBanner,
          "error",
          `<div><strong>Could not send a code:</strong> ${esc(result.error || "Unknown error.")}</div>`
        );
      } else {
        setCodeView("sent", activeEmail);
        setCodeNotice("");
        form.hidden = true;
        if (googleSignInEl) googleSignInEl.hidden = true;
        codeForm.hidden = false;
        clearOtpInputs();
        if (result.retryAfterSeconds > 0) startCooldown(result.retryAfterSeconds);
        otpDigits[0]?.focus();
      }
    } finally {
      magicSubmitBtn.disabled = false;
      magicSubmitBtn.textContent = "Email me a code";
    }
  });

  codeBackBtn?.addEventListener("click", () => {
    stopCooldown();
    clearBanner(statusBanner);
    codeForm.hidden = true;
    form.hidden = false;
    if (googleSignInEl && googleOAuthBtn?.getAttribute("href") !== "#") googleSignInEl.hidden = false;
    clearOtpInputs();
    emailInput.focus();
  });

  resendCodeBtn?.addEventListener("click", async () => {
    if (!activeEmail) return;
    clearBanner(statusBanner);
    resendCodeBtn.disabled = true;
    resendCodeBtn.textContent = "Sending...";
    try {
      const result = await sendSignInCode(activeEmail);
      if (!result.ok) {
        if (result.retryAfterSeconds > 0) {
          startCooldown(result.retryAfterSeconds);
        } else {
          resendCodeBtn.disabled = false;
        }
        setBanner(
          statusBanner,
          "error",
          `<div><strong>Could not send a new code:</strong> ${esc(result.error || "Please try again shortly.")}</div>`
        );
      } else {
        clearOtpInputs();
        setCodeView("sent", activeEmail);
        setCodeNotice("A new code is on its way. Use the newest email from Corkfolk.", "");
        if (result.retryAfterSeconds > 0) {
          startCooldown(result.retryAfterSeconds);
        } else {
          resendCodeBtn.disabled = false;
        }
        otpDigits[0]?.focus();
      }
    } finally {
      resendCodeBtn.textContent = "Resend code";
    }
  });

  const showLockout = (seconds) => {
    stopCooldown();
    clearBanner(statusBanner);
    if (lockoutEmail) lockoutEmail.textContent = activeEmail || "this email";
    showStatePanel(lockoutPanel);
    let remaining = Math.ceil(Number(seconds) || 0);
    const base = "Any codes already sent may no longer work.";
    const render = () => {
      if (!lockoutNote) return;
      if (remaining > 0) {
        lockoutNote.textContent = `You can try again in ${formatCooldown(remaining)}. ${base}`;
      } else {
        lockoutNote.textContent = `Please wait a few minutes, then ask for a fresh code. ${base}`;
      }
    };
    render();
    if (remaining > 0) {
      lockoutTimer = setInterval(() => {
        remaining -= 1;
        render();
        if (remaining <= 0 && lockoutTimer) {
          clearInterval(lockoutTimer);
          lockoutTimer = null;
          if (lockoutNote) lockoutNote.textContent = "You can try again now. Use a different email, or ask for a fresh code.";
        }
      }, 1000);
    }
  };

  codeForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearBanner(statusBanner);
    const code = getOtpValue();
    if (!/^\d{6}$/.test(code)) {
      showOtpError("Please enter all 6 digits from your email.");
      const firstEmpty = otpDigits.find((d) => !d.value) || otpDigits[0];
      firstEmpty?.focus();
      return;
    }

    codeSubmitBtn.disabled = true;
    codeSubmitBtn.textContent = "Signing in...";
    try {
      const result = await verifySignInCode(activeEmail, code);
      if (result.ok) {
        stopCooldown();
        await handleAuthenticated(result.session, { redirectOnComplete: true });
        return;
      }

      const errMsg = result.error || "Could not sign in.";
      if (result.errorCode === "TOO_MANY_ATTEMPTS") {
        showLockout(result.retryAfterSeconds);
        return;
      }
      if (result.retryAfterSeconds > 0) startCooldown(result.retryAfterSeconds);
      if (result.errorCode === "WRONG_CODE") {
        showOtpError(errMsg);
        return;
      }
      if (result.errorCode === "CODE_EXPIRED") {
        setCodeView("expired", activeEmail);
        setCodeNotice("Ask for a fresh code below. Only the newest code will work.");
        clearOtpInputs();
        return;
      }
      setBanner(statusBanner, "error", `<div>${esc(errMsg)}</div>`);
    } finally {
      codeSubmitBtn.disabled = false;
      codeSubmitBtn.textContent = "Sign in";
    }
  });

  termsForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearBanner(statusBanner);
    if (!acceptTermsCheckbox?.checkValidity()) {
      acceptTermsCheckbox?.classList.add("user-invalid-fallback");
      acceptTermsCheckbox?.setAttribute("aria-invalid", "true");
      acceptTermsCheckbox?.focus();
      return;
    }

    if (!pendingTermsVersions) {
      window.location.assign(safeNext);
      return;
    }

    acceptTermsBtn.disabled = true;
    acceptTermsBtn.textContent = "Saving...";
    try {
      const activeSession = getSession();
      const res = await acceptTerms(
        activeSession?.access_token,
        pendingTermsVersions.termsVersion,
        pendingTermsVersions.privacyVersion
      );
      if (!res.ok) {
        setBanner(
          statusBanner,
          "error",
          `<div><strong>Could not save your acceptance:</strong> ${esc(res.error || "Please try again.")}</div>`
        );
        return;
      }
      const meData = await fetchMe(activeSession?.access_token);
      window.location.assign(resolveDestination(hasExplicitNext, safeNext, meData));
    } finally {
      acceptTermsBtn.disabled = false;
      acceptTermsBtn.textContent = "Agree and continue";
    }
  });
}

initChrome({ mode: "public", currentPage: "login.html" });
init();
