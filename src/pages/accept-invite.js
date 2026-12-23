import {
  getAccessToken,
  getSession,
  isConfigured,
  refreshSession,
} from "/src/lib/auth.js";
import { esc } from "/src/lib/sanitize.js";
import { initChrome } from "/src/lib/chrome.js";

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
  const acceptedPanel = document.getElementById("acceptedPanel");
  const acceptedSummary = document.getElementById("acceptedSummary");

  if (!token) {
    setBanner(
      inviteBanner,
      "error",
      "<div><strong>Missing invite token:</strong> Ask a workspace owner or admin to send you a fresh invite link.</div>"
    );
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

  if (!session) {
    const next = `/accept-invite.html?token=${encodeURIComponent(token)}`;
    if (signInLink) {
      signInLink.href = `/login.html?next=${encodeURIComponent(next)}`;
    }
    signInPrompt.hidden = false;
    return;
  }

  acceptAccountLabel.textContent = `Signed in as ${session.user?.email || "your account"}. Click below to accept your workspace invitation.`;
  acceptPanel.hidden = false;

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
        throw new Error(data?.error?.message || "Unable to accept invite.");
      }
      acceptPanel.hidden = true;
      acceptedSummary.textContent = `You joined ${data.workspaceName || "the workspace"} as ${data.role || "a member"}.`;
      acceptedPanel.hidden = false;
    } catch (err) {
      setBanner(
        inviteBanner,
        "error",
        `<div><strong>Could not accept invite:</strong> ${esc(err?.message || "Unknown error.")}</div>`
      );
      acceptInviteBtn.disabled = false;
      acceptInviteBtn.textContent = "Accept invitation";
    }
  });
}

if (typeof document !== "undefined") {
  initChrome({ mode: "auto", currentPage: "accept-invite.html" });
  init();
}
