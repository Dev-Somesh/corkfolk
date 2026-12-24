import {
  getAccessToken,
  getSession,
  isConfigured,
  refreshSession,
  signOut,
} from "/src/lib/auth.js";
import { initChrome } from "/src/lib/chrome.js";
import { renderErrorScreen, showToast } from "/src/lib/ui.js";

function setBanner(el, type, html) {
  if (!el) return;
  el.className = `alert-banner ${type}`;
  el.innerHTML = html;
  el.hidden = false;
}

async function init() {
  const params = new URLSearchParams(window.location.search || "");
  const token = String(params.get("token") || "").trim();

  const inviteBanner = document.getElementById("inviteBanner");
  const signInPrompt = document.getElementById("signInPrompt");
  const signInLink = document.getElementById("signInLink");
  const acceptPanel = document.getElementById("acceptPanel");
  const acceptAccountLabel = document.getElementById("acceptAccountLabel");
  const acceptInviteBtn = document.getElementById("acceptInviteBtn");
  const expiredOrUsedPanel = document.getElementById("expiredOrUsedPanel");
  const expiredSummary = document.getElementById("expiredSummary");
  const differentEmailPanel = document.getElementById("differentEmailPanel");
  const differentEmailSummary = document.getElementById("differentEmailSummary");
  const switchAccountBtn = document.getElementById("switchAccountBtn");
  const acceptedPanel = document.getElementById("acceptedPanel");
  const acceptedSummary = document.getElementById("acceptedSummary");

  if (!token) {
    if (expiredSummary) {
      expiredSummary.textContent = "This invite link is missing its token. Ask a workspace owner or admin to send you a fresh invite link.";
    }
    if (expiredOrUsedPanel) expiredOrUsedPanel.hidden = false;
    return;
  }

  if (!isConfigured()) {
    setBanner(
      inviteBanner,
      "info",
      '<div><strong>Accounts open soon:</strong> Hosted sign-in is not enabled in this environment yet. <a href="/index.html#early">Request early access</a> or explore the <a href="/board.html">demo board</a>.</div>'
    );
    return;
  }

  let session = getSession();
  if (!session) {
    session = await refreshSession();
  }

  const nextUrl = `/accept-invite.html?token=${encodeURIComponent(token)}`;
  const loginHref = `/login.html?next=${encodeURIComponent(nextUrl)}`;

  if (!session) {
    if (signInLink) signInLink.href = loginHref;
    signInPrompt.hidden = false;
    return;
  }

  const signedInEmail = session.user?.email || "your account";
  acceptAccountLabel.textContent = `Signed in as ${signedInEmail}. Click below to accept your workspace invitation.`;
  acceptPanel.hidden = false;

  switchAccountBtn?.addEventListener("click", async () => {
    switchAccountBtn.disabled = true;
    await signOut();
    window.location.assign(loginHref);
  });

  acceptInviteBtn?.addEventListener("click", async () => {
    acceptInviteBtn.disabled = true;
    acceptInviteBtn.textContent = "Joining...";
    inviteBanner.hidden = true;
    try {
      const jwt = getAccessToken();
      const res = await fetch("/api/workspace-invites/accept", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}),
        },
        body: JSON.stringify({ token }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data?.error?.message || "Unable to accept invite.";
        if (res.status === 403 && /different email/i.test(msg)) {
          acceptPanel.hidden = true;
          if (differentEmailSummary) {
            differentEmailSummary.textContent = `You are signed in as ${signedInEmail}, but this invite was sent to another email address. Sign out and sign in with the invited email to accept.`;
          }
          if (differentEmailPanel) differentEmailPanel.hidden = false;
          return;
        }
        if (res.status === 404 || res.status === 409 || res.status === 410) {
          acceptPanel.hidden = true;
          if (expiredSummary) {
            expiredSummary.textContent =
              res.status === 409
                ? "This invitation has already been accepted. If you are already a member, open your workspaces below."
                : "This invite link has expired or is no longer valid. Ask your workspace owner or admin to send a fresh invite.";
          }
          if (expiredOrUsedPanel) expiredOrUsedPanel.hidden = false;
          return;
        }
        if (res.status === 403) {
          renderErrorScreen(403, { container: document.getElementById("main-content"), body: msg });
          return;
        }
        if (res.status >= 500) {
          renderErrorScreen(500, {
            container: document.getElementById("main-content"),
            requestId: String(data?.error?.requestId || res.headers.get("x-request-id") || ""),
          });
          return;
        }
        throw new Error(msg);
      }
      acceptPanel.hidden = true;
      acceptedSummary.textContent = `You joined ${data.workspaceName || "the workspace"} as ${data.role || "a member"}.`;
      acceptedPanel.hidden = false;
    } catch (err) {
      showToast({ type: "error", message: `Could not accept the invite. ${err?.message || "Check your connection and try again."}` });
      acceptInviteBtn.disabled = false;
      acceptInviteBtn.textContent = "Accept invitation";
    }
  });
}

if (typeof document !== "undefined") {
  initChrome({ mode: "auto", currentPage: "accept-invite.html" });
  init();
}
