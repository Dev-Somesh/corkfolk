import { initChrome } from "/src/lib/chrome.js";
import {
  confirmDialog,
  planTagHtml,
  renderEmptyState,
  renderSkeleton,
  roleTagHtml,
  sessionExpiredDialog,
  showToast,
  statusTagHtml,
  typedConfirmDialog,
  unsavedChangesDialog,
} from "/src/lib/ui.js";

const SAMPLE_PROFILES = {
  owner: {
    account: { userId: "u1", email: "maya@example.com", displayName: "Maya Arden", isSuperAdmin: false },
    activeWorkspace: { id: "w1", name: "Riverside Reunion", slug: "riverside", role: "owner" },
  },
  admin: {
    account: { userId: "u2", email: "priya@example.com", displayName: "Priya Shah", isSuperAdmin: false },
    activeWorkspace: { id: "w1", name: "Riverside Reunion", slug: "riverside", role: "admin" },
  },
  contributor: {
    account: { userId: "u3", email: "lena@example.com", displayName: "Lena Kowalski", isSuperAdmin: false },
    activeWorkspace: { id: "w1", name: "Riverside Reunion", slug: "riverside", role: "contributor" },
  },
  viewer: {
    account: { userId: "u4", email: "jun@example.com", displayName: "Jun Park", isSuperAdmin: false },
    activeWorkspace: { id: "w1", name: "Riverside Reunion", slug: "riverside", role: "viewer" },
  },
  super_admin: {
    account: { userId: "u5", email: "admin@example.com", displayName: "Sam Admin", isSuperAdmin: true },
    activeWorkspace: { id: "w1", name: "Corkfolk HQ", slug: "hq", role: "owner" },
  },
  signed_out: null,
};

function renderHeaderFor(key) {
  const me = SAMPLE_PROFILES[key] ?? null;
  initChrome({
    mode: me ? "app" : "public",
    me,
    unreadCount: me ? 3 : 0,
    currentPage: "styleguide.html",
  });
}

renderHeaderFor("owner");

document.getElementById("sgRoleSelect")?.addEventListener("change", (e) => {
  renderHeaderFor(e.target.value);
});

document.querySelectorAll("[data-toast]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const type = btn.dataset.toast;
    if (type === "success") showToast({ type: "success", message: "Story published to the board." });
    else if (type === "error") showToast({ type: "error", message: "Could not save. Check your connection." });
    else if (type === "info") showToast({ type: "info", message: "Invite sent to sam@example.com." });
    else if (type === "undo") {
      showToast({
        type: "undo",
        message: "Story archived.",
        actionLabel: "Undo",
        onAction: () => showToast({ type: "info", message: "Story restored." }),
      });
    }
  });
});

document.getElementById("sgConfirmBtn")?.addEventListener("click", async () => {
  const ok = await confirmDialog({
    title: "Publish story?",
    body: "Everyone with access to this board will see it. Consent is on file for both people named.",
    confirmLabel: "Publish",
  });
  showToast({ type: "info", message: ok ? "Confirmed publish." : "Cancelled." });
});

document.getElementById("sgTypedBtn")?.addEventListener("click", async () => {
  const ok = await typedConfirmDialog({
    title: "Delete board?",
    body: "This removes the board and its 24 stories for everyone. Type the board name to confirm.",
    expectedText: "Riverside Voices",
    inputLabel: "Type Riverside Voices",
    confirmLabel: "Delete board",
  });
  showToast({ type: ok ? "error" : "info", message: ok ? "Board deleted (demo)." : "Cancelled." });
});

document.getElementById("sgUnsavedBtn")?.addEventListener("click", async () => {
  const choice = await unsavedChangesDialog();
  showToast({ type: "info", message: `Choice: ${choice}` });
});

document.getElementById("sgSessionBtn")?.addEventListener("click", () => {
  sessionExpiredDialog();
});

const tagsHost = document.getElementById("sgTagsHost");
if (tagsHost) {
  tagsHost.innerHTML = [
    statusTagHtml("draft"),
    statusTagHtml("waiting_consent"),
    statusTagHtml("pending_review"),
    statusTagHtml("published"),
    statusTagHtml("archived"),
    statusTagHtml("taken_down"),
    planTagHtml("free"),
    planTagHtml("pro"),
    planTagHtml("team"),
    planTagHtml("trial", "Trial: 9 days left"),
    roleTagHtml("super_admin"),
    roleTagHtml("owner"),
    roleTagHtml("admin"),
    roleTagHtml("contributor"),
    roleTagHtml("viewer"),
  ].join("");
}

const emptyHost = document.getElementById("sgEmptyHost");
if (emptyHost) {
  emptyHost.append(
    renderEmptyState({
      icon: "📋",
      title: "No boards yet",
      body: "A board is a cork wall for one collection of stories. Start your first one in a minute.",
      actionLabel: "New board",
      actionHref: "/create.html",
    }),
    renderEmptyState({
      icon: "📌",
      title: "No stories pinned yet",
      body: "Add a story, or invite someone to share theirs. Each one waits for consent before it goes up.",
    })
  );
}

const skelHost = document.getElementById("sgSkeletonHost");
if (skelHost) {
  skelHost.append(
    renderSkeleton({ kind: "board", count: 3 }),
    renderSkeleton({ kind: "table", count: 3 })
  );
}
