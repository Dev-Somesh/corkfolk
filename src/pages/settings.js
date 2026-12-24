import { getSession, isConfigured, refreshSession, signOut, signOutEverywhere } from "/src/lib/auth.js";
import { initChrome, getInitials } from "/src/lib/chrome.js";
import { apiFetch } from "/src/lib/api.js";
import { renderLoadError, renderSkeleton, showToast, typedConfirmDialog, confirmDialog } from "/src/lib/ui.js";

const SECTIONS = ["profile", "notifications"];
const PHONE = window.matchMedia("(max-width: 760px)");

const state = { account: null, savedName: "" };

const $ = (id) => document.getElementById(id);

/** Which section the hash asks for. On a phone, no hash means the section list. */
function currentSection() {
  const h = window.location.hash.replace(/^#/, "");
  if (SECTIONS.includes(h)) return h;
  return PHONE.matches ? "home" : "profile";
}

function showSection() {
  const section = currentSection();
  $("st-home").hidden = section !== "home";
  for (const s of SECTIONS) $(`st-${s}`).hidden = s !== section;
  document.querySelectorAll(".st-side-link[data-section]").forEach((a) => {
    if (a.dataset.section === section) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  document.body.dataset.stSection = section;
}

function fillAccount(account) {
  state.account = account;
  state.savedName = account.displayName || "";
  const name = account.displayName || account.email || "";
  $("stHomeName").textContent = name;
  $("stHomeEmail").textContent = account.email || "";
  $("stHomeAvatar").textContent = getInitials(account.displayName, account.email);
  $("stDisplayName").value = state.savedName;
  $("stEmail").value = account.email || "";
  $("stNotifEmail").textContent = account.email || "your email";
}

async function loadNotifications() {
  const inputs = document.querySelectorAll("[data-pref]");
  inputs.forEach((i) => (i.disabled = true));
  try {
    const data = await apiFetch("/api/me/notifications");
    inputs.forEach((i) => {
      i.checked = Boolean(data.prefs?.[i.dataset.pref]);
      i.disabled = false;
    });
    $("stEmailOff").hidden = data.emailConfigured !== false;
  } catch {
    showToast({ type: "error", message: "We couldn't load your email choices. Please refresh to try again." });
  }
}

function bindNotifications() {
  document.querySelectorAll("[data-pref]").forEach((input) => {
    input.addEventListener("change", async () => {
      const key = input.dataset.pref;
      const want = input.checked;
      input.disabled = true;
      try {
        const data = await apiFetch("/api/me/notifications", { method: "PUT", body: { [key]: want } });
        input.checked = Boolean(data.prefs?.[key]);
        showToast({ type: "success", message: want ? "Email turned on." : "Email turned off." });
      } catch (err) {
        input.checked = !want;
        showToast({ type: "error", message: err?.message || "That didn't save. Please try again." });
      } finally {
        input.disabled = false;
      }
    });
  });
}

function bindProfile() {
  const form = $("stProfileForm");
  const input = $("stDisplayName");
  const error = $("stDisplayNameError");
  const save = $("stProfileSave");

  $("stProfileCancel").addEventListener("click", () => {
    input.value = state.savedName;
    error.textContent = "";
    input.removeAttribute("aria-invalid");
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name) {
      error.textContent = "Please enter the name you'd like people to see.";
      input.setAttribute("aria-invalid", "true");
      input.focus();
      return;
    }
    error.textContent = "";
    input.removeAttribute("aria-invalid");
    if (name === state.savedName) {
      showToast({ type: "info", message: "Nothing to save yet." });
      return;
    }
    save.disabled = true;
    try {
      const data = await apiFetch("/api/me", { method: "PATCH", body: { displayName: name } });
      fillAccount({ ...state.account, displayName: data.account?.displayName || name });
      showToast({ type: "success", message: "Your name is saved." });
    } catch (err) {
      showToast({ type: "error", message: err?.message || "That didn't save. Please try again." });
    } finally {
      save.disabled = false;
    }
  });

  document.querySelectorAll('[data-action="sign-out"]').forEach((btn) =>
    btn.addEventListener("click", async () => {
      await signOut();
      window.location.href = "/login.html";
    })
  );

  $("stSignOutAll").addEventListener("click", async () => {
    const ok = await confirmDialog({
      title: "Sign out everywhere?",
      body: "You'll be signed out on every phone and computer, including this one. You can sign back in with a code sent to your email.",
      confirmLabel: "Sign out everywhere",
    });
    if (!ok) return;
    const res = await signOutEverywhere();
    window.location.href = res.ok ? "/login.html?signedOut=all" : "/login.html";
  });

  $("stDeleteAccount").addEventListener("click", async () => {
    const ok = await typedConfirmDialog({
      title: "Delete your account?",
      body: "This removes your account, the boards you created, and their stories and photos. It can't be undone.",
      expectedText: "DELETE",
      inputLabel: "Type DELETE to confirm",
      confirmLabel: "Delete my account",
    });
    if (!ok) return;
    try {
      await apiFetch("/api/me", { method: "DELETE" });
      await signOut();
      window.location.href = "/index.html?accountDeleted=1";
    } catch (err) {
      showToast({ type: "error", message: err?.message || "We couldn't delete your account. Please try again." });
    }
  });
}

async function init() {
  initChrome({ mode: "auto", currentPage: "settings.html" });

  let session = getSession();
  if (!session && isConfigured()) session = await refreshSession();
  if (!session) {
    $("stAuthPrompt").hidden = false;
    return;
  }

  renderSkeleton({ container: $("stLoading"), kind: "list", count: 3, label: "Loading your settings" });
  try {
    const me = await apiFetch("/api/me");
    fillAccount(me.account || {});
  } catch (err) {
    $("stLoading").innerHTML = "";
    $("stError").hidden = false;
    renderLoadError(err, { container: $("stError") });
    return;
  }
  $("stLoading").innerHTML = "";

  bindProfile();
  bindNotifications();
  showSection();
  window.addEventListener("hashchange", showSection);
  PHONE.addEventListener?.("change", showSection);
  loadNotifications();
}

init();
