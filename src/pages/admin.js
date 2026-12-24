import {
  isConfigured,
  getSession,
  refreshSession,
  signOut,
} from "/src/lib/auth.js";
import {
  ALLOWED_SHAPES,
  esc,
  safeImgUrl,
  safeShape,
  safeTape,
} from "/src/lib/sanitize.js";
import { initChrome } from "/src/lib/chrome.js";
import { authedFetch } from "/src/lib/api.js";
import { confirmDialog, deleteBoardDialog, emptyStateHtml, openDialog, renderLoadError, renderSkeleton, showToast } from "/src/lib/ui.js";

const ROLE_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

const STORY_STATUS_LABELS = {
  pending_review: "Waiting",
  published: "Approved",
  rejected: "Declined",
  archived: "Archived",
  draft: "Draft",
  all: "All",
};

const MEMBER_ROLE_LABELS = {
  owner: "Owner",
  editor: "Editor",
};

const REVIEW_ACTION_MESSAGES = {
  approve: "Story approved and pinned to the board.",
  request_changes: "Changes asked for. If the sender left an email address, we will email them your note.",
  reject: "Story declined.",
  archive: "Story archived.",
};

const CHECKLIST_LABELS = {
  shareStory: "Agreed to share story",
  shareName: "Agreed to display name",
  shareMedia: "Agreed to share photo/video",
  reviewedWording: "Reviewed final wording",
  noPrivateDetails: "No private details exposed",
};

export function storyStatusLabel(status) {
  const key = String(status || "").trim();
  if (STORY_STATUS_LABELS[key]) return STORY_STATUS_LABELS[key];
  return key ? key.replace(/_/g, " ") : STORY_STATUS_LABELS.pending_review;
}

export function storyRoleLabel(roleSlug, roles = []) {
  const slug = String(roleSlug || "").trim();
  const list = Array.isArray(roles) ? roles : [];
  if (!slug) {
    return list[0]?.label || "Member";
  }
  const match = list.find((r) => (r?.slug || r?.id) === slug);
  if (match?.label) return match.label;
  return slug;
}

export function memberRoleLabel(role) {
  const key = String(role || "").trim().toLowerCase();
  if (MEMBER_ROLE_LABELS[key]) return MEMBER_ROLE_LABELS[key];
  return role ? String(role) : "Editor";
}

function toAsciiRoleSlug(raw, fallback = "member") {
  let s = String(raw || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/-+$/g, "")
    .slice(0, 32);
  if (!s || s === "all") {
    s = s === "all" ? "all-role" : fallback;
  }
  return s;
}

export function detectAdminSlug(loc = window.location) {
  const params = new URLSearchParams(loc.search || "");
  const q = (params.get("b") || "").trim();
  if (q) return q;
  const m = (loc.pathname || "").match(/^\/b\/([^/]+)\/admin/);
  if (m && m[1]) {
    try {
      return decodeURIComponent(m[1]).trim();
    } catch {
      return m[1].trim();
    }
  }
  return "";
}

function setBanner(el, type, html) {
  if (!el) return;
  if (type === "success" && el.id === "adminBanner") {
    const tmp = document.createElement("div");
    tmp.innerHTML = html;
    showToast({ type: "success", message: tmp.textContent.trim() });
    el.hidden = true;
    return;
  }
  el.className = `alert-banner ${type}`;
  el.innerHTML = html;
  el.hidden = false;
}

function initAccessibleValidation(root = document) {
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

  const sync = (el) => {
    if (!el?.matches?.("input, select, textarea")) return;
    if (el.checkValidity()) {
      el.classList.remove("user-invalid-fallback");
    }
    let userInvalid = false;
    try {
      userInvalid = el.matches(":user-invalid");
    } catch {
      userInvalid = false;
    }
    const invalid = userInvalid || el.classList.contains("user-invalid-fallback");
    el.setAttribute("aria-invalid", invalid ? "true" : "false");
    linkError(el, invalid);
  };

  root.querySelectorAll("input, select, textarea").forEach((el) => {
    el.setAttribute("aria-invalid", "false");
  });
  root.addEventListener("blur", (e) => sync(e.target), true);
  root.addEventListener("input", (e) => {
    if (e.target?.setCustomValidity) e.target.setCustomValidity("");
    if (e.target?.getAttribute?.("aria-invalid") === "true") sync(e.target);
  });
  root.addEventListener("change", (e) => sync(e.target), true);
  root.addEventListener(
    "invalid",
    (e) => {
      e.target?.classList?.add("user-invalid-fallback");
      sync(e.target);
    },
    true
  );
}

function resetFormValidation(form) {
  if (!form) return;
  form.querySelectorAll("input, select, textarea").forEach((el) => {
    if (el.setCustomValidity) el.setCustomValidity("");
    el.classList.remove("user-invalid-fallback");
    el.setAttribute("aria-invalid", "false");
  });
}

function markFormInvalidFields(form) {
  if (!form) return null;
  let firstInvalid = null;
  form.querySelectorAll("input, select, textarea").forEach((el) => {
    if (!el.checkValidity()) {
      el.classList.add("user-invalid-fallback");
      el.setAttribute("aria-invalid", "true");
      if (!firstInvalid) firstInvalid = el;
    }
  });
  return firstInvalid;
}

function getOrCreateDialogAlert(dialogEl, id) {
  if (!dialogEl) return null;
  let alertEl = document.getElementById(id);
  if (!alertEl) {
    alertEl = document.createElement("div");
    alertEl.id = id;
    alertEl.className = "alert-banner error";
    alertEl.setAttribute("role", "alert");
    alertEl.hidden = true;
    const body = dialogEl.querySelector(".cf-dialog-body");
    if (body) body.prepend(alertEl);
  }
  return alertEl;
}

function clearDialogError(dialogEl, id) {
  const alertEl = document.getElementById(id) || getOrCreateDialogAlert(dialogEl, id);
  if (!alertEl) return;
  alertEl.hidden = true;
  alertEl.innerHTML = "";
}

function formatBytesMb(bytes) {
  const n = Number(bytes || 0);
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function normalizeStory(s) {
  return {
    id: s.id,
    status: s.status || "pending_review",
    roleSlug: s.roleSlug ?? s.role_slug ?? "",
    quote: s.quote ?? "",
    teaser: s.teaser ?? "",
    fullStory: s.fullStory ?? s.full_story ?? "",
    byline: s.byline ?? "",
    placeName: s.placeName ?? s.place_name ?? "",
    countryName: s.countryName ?? s.country_name ?? "",
    countryIso: s.countryIso ?? s.country_iso ?? "",
    region: s.region ?? "Europe",
    lat: s.lat ?? null,
    lng: s.lng ?? null,
    photoCaption: s.photoCaption ?? s.photo_caption ?? "",
    youtubeId: s.youtubeId ?? s.youtube_id ?? "",
    cardShape: safeShape(s.cardShape ?? s.card_shape),
    cardTape: safeTape(s.cardTape ?? s.card_tape),
    cardWidth: Number(s.cardWidth ?? s.card_width ?? 240),
    thumbUrl: s.thumbUrl ?? s.thumb_url ?? s.displayUrl ?? s.display_url ?? s.externalImg ?? s.external_img ?? "",
    displayUrl: s.displayUrl ?? s.display_url ?? s.externalImg ?? s.external_img ?? "",
    consent: s.consent ?? s.consentSummary ?? null,
    createdAt: s.createdAt ?? s.created_at ?? "",
  };
}

async function apiJson(url, options = {}) {
  const headers = {
    Accept: "application/json",
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...(options.headers || {}),
  };
  const res = await authedFetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Request failed (${res.status}).`);
    err.status = res.status;
    err.code = data?.error?.code;
    err.requestId = String(data?.error?.requestId || data?.requestId || res.headers?.get?.("x-request-id") || "");
    throw err;
  }
  return data;
}

async function init() {
  initAccessibleValidation(document);
  let session = getSession();
  if (!session) {
    session = await refreshSession();
  }

  const slug = detectAdminSlug();
  const authPrompt = document.getElementById("authPrompt");
  const authLoginLink = document.getElementById("authLoginLink");
  const slugPromptPanel = document.getElementById("slugPromptPanel");
  const slugPickerForm = document.getElementById("slugPickerForm");
  const slugPickerInput = document.getElementById("slugPickerInput");
  const adminBanner = document.getElementById("adminBanner");
  const quotaWarningBanner = document.getElementById("quotaWarningBanner");
  const quotaWarningText = document.getElementById("quotaWarningText");
  const adminWorkspace = document.getElementById("adminWorkspace");
  const refreshAdminBtn = document.getElementById("refreshAdminBtn");
  const signOutBtn = document.getElementById("signOutBtn");

  const nextUrl = window.location.pathname + window.location.search;
  if (authLoginLink) {
    authLoginLink.href = `/login.html?next=${encodeURIComponent(nextUrl || "/admin.html")}`;
  }

  if (!session) {
    if (!isConfigured() && authPrompt) {
      authPrompt.innerHTML =
        '<div><strong>Accounts open soon:</strong> Board admin opens once hosted accounts are enabled. <a href="/index.html#early">Request early access</a> on the home page.<div class="cf-actions-row"><a class="btn-primary" href="/index.html#early">Get early access</a></div></div>';
    }
    authPrompt.hidden = false;
  } else {
    if (signOutBtn) {
      signOutBtn.hidden = false;
      signOutBtn.addEventListener("click", async () => {
        await signOut();
        window.location.assign(`/login.html?next=${encodeURIComponent(nextUrl || "/admin.html")}`);
      });
    }

    if (!slug) {
      slugPromptPanel.hidden = false;
      slugPickerForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const chosen = slugPickerInput.value.trim();
        if (chosen) {
          window.location.assign(`/b/${encodeURIComponent(chosen)}/admin`);
        }
      });
      return;
    }

    const navViewBoard = document.getElementById("navViewBoard");
    const navViewMap = document.getElementById("navViewMap");
    const navSubmitStory = document.getElementById("navSubmitStory");
    if (navViewBoard) navViewBoard.href = `/b/${encodeURIComponent(slug)}`;
    if (navViewMap) navViewMap.href = `/b/${encodeURIComponent(slug)}/map`;
    if (navSubmitStory) navSubmitStory.href = `/b/${encodeURIComponent(slug)}/submit`;

    refreshAdminBtn.hidden = false;
  }

  const editCardShape = document.getElementById("editCardShape");
  Array.from(ALLOWED_SHAPES).forEach((shape) => {
    const opt = document.createElement("option");
    opt.value = shape;
    opt.textContent = shape.replace("shape-", "");
    editCardShape.append(opt);
  });

  // Tab switching
  const tabs = [
    { tab: "tabStories", panel: "panelStories" },
    { tab: "tabInvites", panel: "panelInvites" },
    { tab: "tabMembers", panel: "panelMembers" },
    { tab: "tabSettings", panel: "panelSettings" },
    { tab: "tabTakedowns", panel: "panelTakedowns" },
  ];
  function activateTab(tabId) {
    tabs.forEach((item) => {
      const active = item.tab === tabId;
      document.getElementById(item.tab)?.setAttribute("aria-selected", active ? "true" : "false");
      const panel = document.getElementById(item.panel);
      if (panel) panel.hidden = !active;
    });
  }
  tabs.forEach(({ tab }) => {
    document.getElementById(tab)?.addEventListener("click", () => activateTab(tab));
  });
  document.getElementById("jumpToTakedownsBtn")?.addEventListener("click", () => {
    activateTab("tabTakedowns");
    document.getElementById("panelTakedowns")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });

  // Dialog close handlers
  document.querySelectorAll("[data-close-dialog]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const dlg = document.getElementById(btn.dataset.closeDialog);
      if (dlg?.open) {
        dlg.returnValue = "";
        dlg.close();
      }
    });
  });

  let state = {
    board: null,
    roles: [],
    stories: [],
    invites: [],
    members: [],
    takedowns: [],
    quota: null,
    alerts: [],
    statusFilter: "pending_review",
    settingsRoles: [],
    pendingDeleteStoryId: null,
    selectedStoryId: null,
  };

  function renderQuotaMeters() {
    const container = document.getElementById("quotaMeters");
    const q = state.quota || {};
    const stories = q.stories || { used: 0, limit: 25, pct: 0 };
    const media = q.media || { used: 0, limit: 25, pct: 0 };
    const storage = q.storageBytes || { used: 0, limit: 26214400, pct: 0 };
    const editors = q.editors || { used: 0, limit: 2, pct: 0 };

    // A limit of -1 means unlimited (Super Admin plan): show "Unlimited", not "x / y".
    const meter = (label, m, fmt = (v) => v) =>
      Number(m.limit) < 0
        ? { label, val: `${fmt(m.used)} / Unlimited`, pct: 0 }
        : { label, val: `${fmt(m.used)} / ${fmt(m.limit)}`, pct: m.pct ?? Math.round((m.used / Math.max(1, m.limit)) * 100) };
    const items = [
      meter("Stories", stories),
      meter("Media items", media),
      meter("Storage", storage, formatBytesMb),
      meter("Editors", editors),
    ];

    container.innerHTML = items.map((m) => {
      const pct = Math.min(100, Math.max(0, Number(m.pct) || 0));
      const tone = pct >= 95 ? "danger" : pct >= 80 ? "warn" : "";
      return `
        <div class="cf-meter-card">
          <div class="cf-meter-head">
            <span class="cf-meter-label">${esc(m.label)}</span>
            <span class="cf-meter-val">${esc(m.val)}</span>
          </div>
          <div class="cf-progress" aria-label="${esc(m.label)} usage ${pct}%">
            <div class="cf-progress-fill ${tone}" style="width: ${pct}%"></div>
          </div>
          <div class="cf-meter-sub">${pct.toFixed(1)}% used</div>
        </div>
      `;
    }).join("");
  }

  function timeAgo(iso) {
    const t = new Date(iso || "").getTime();
    if (!Number.isFinite(t)) return "";
    const mins = Math.round((Date.now() - t) / 60000);
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"} ago`;
    const hrs = Math.round(mins / 60);
    if (hrs < 24) return `${hrs} hour${hrs === 1 ? "" : "s"} ago`;
    const days = Math.round(hrs / 24);
    if (days === 1) return "Yesterday";
    if (days < 30) return `${days} days ago`;
    return new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  }

  function formatDay(iso) {
    const t = new Date(iso || "").getTime();
    return Number.isFinite(t) ? new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "Not recorded";
  }

  // Consent state for the queue pill. Only Owners and Editors receive consent data.
  function consentState(story) {
    const c = story.consent;
    if (!c) return { tone: "danger", label: "No consent record" };
    if ((c.isMinor ?? c.is_minor) && !(c.guardianConfirmed ?? c.guardian_confirmed)) {
      return { tone: "danger", label: "Guardian needed" };
    }
    const status = c.personConsentStatus ?? c.person_consent_status;
    if (status && status !== "yes") return { tone: "danger", label: "Consent pending" };
    return { tone: "ok", label: "Consent given" };
  }

  const METHOD_LABELS = { in_person: "In person", message: "By message or email", phone: "By phone", writing: "In writing" };
  const methodLabel = (m) => (m ? METHOD_LABELS[m] || String(m).replace(/_/g, " ") : "Not recorded");

  function storyTitle(story) {
    return story.quote || story.teaser || "Untitled story";
  }

  function placeLabel(story) {
    return [story.placeName, story.countryName].filter(Boolean).join(", ");
  }

  function renderStories() {
    const queueEl = document.getElementById("storyQueue");
    const detailEl = document.getElementById("storyDetail");
    const counts = {};
    state.stories.forEach((s) => { counts[s.status] = (counts[s.status] || 0) + 1; });
    document.querySelectorAll("#storyStatusFilters [data-status-filter]").forEach((btn) => {
      const n = counts[btn.dataset.statusFilter] || 0;
      const c = btn.querySelector("[data-count]");
      if (c) c.textContent = String(n);
    });
    const waiting = counts.pending_review || 0;
    document.getElementById("reviewHeading").textContent =
      waiting === 0 ? "Nothing waiting" : `${waiting} ${waiting === 1 ? "story" : "stories"} waiting`;
    document.getElementById("reviewViewOnly").hidden = !state.readOnly;
    document.getElementById("reviewLede").textContent = state.readOnly
      ? "You can read every story here. Owners and editors approve them."
      : "Nothing appears on the board until you approve it.";

    const filtered = state.stories.filter((s) => s.status === state.statusFilter);
    if (!filtered.some((s) => s.id === state.selectedStoryId)) {
      state.selectedStoryId = filtered[0]?.id || null;
    }

    if (filtered.length === 0) {
      const empty = {
        pending_review: { title: "All caught up", body: "No stories are waiting for review. New ones will show up here as soon as someone sends one." },
        published: { title: "No approved stories yet", body: "Stories you approve are pinned to the board and listed here." },
        rejected: { title: "Nothing declined", body: "Stories you decline are kept here so you can look back at them." },
        archived: { title: "Nothing archived", body: "Archived stories come off the board but stay here, so you can bring them back." },
      }[state.statusFilter] || { title: "No stories", body: "" };
      queueEl.innerHTML = "";
      detailEl.innerHTML = emptyStateHtml({ icon: "pin", title: empty.title, body: empty.body });
      document.getElementById("storiesList").classList.add("is-empty");
      return;
    }
    document.getElementById("storiesList").classList.remove("is-empty");

    queueEl.innerHTML = filtered.map((story) => {
      const selected = story.id === state.selectedStoryId;
      const cs = consentState(story);
      const place = story.placeName || "";
      return `
        <button type="button" role="listitem" class="cf-story-card cf-queue-item${selected ? " is-selected" : ""}" data-select-story="${esc(story.id)}" aria-current="${selected ? "true" : "false"}">
          <span class="cf-queue-title">${esc(storyTitle(story))}</span>
          <span class="cf-queue-meta">${esc(story.byline)}${story.createdAt ? ` · ${esc(timeAgo(story.createdAt))}` : ""}</span>
          <span class="cf-queue-tags">
            ${state.readOnly ? "" : `<span class="cf-pill ${cs.tone}">${esc(cs.label)}</span>`}
            ${place ? `<span class="cf-place-tag">${esc(place)}</span>` : ""}
          </span>
        </button>`;
    }).join("");

    const story = filtered.find((s) => s.id === state.selectedStoryId);
    renderStoryDetail(detailEl, story);
  }

  function renderStoryDetail(detailEl, story) {
    const thumb = safeImgUrl(story.displayUrl || story.thumbUrl);
    const c = story.consent;
    const canEdit = !state.readOnly;
    const role = storyRoleLabel(story.roleSlug, state.roles);
    const sender = c?.contactEmail ?? c?.contact_email;
    const pending = story.status === "pending_review";

    let consentBox = "";
    if (canEdit) {
      if (!c) {
        consentBox = `<div class="cf-consent-box is-missing"><h3>Consent</h3><p>No consent record was saved with this story. Check with the person who sent it before you approve it.</p></div>`;
      } else {
        const isMinor = Boolean(c.isMinor ?? c.is_minor);
        const guardianOk = Boolean(c.guardianConfirmed ?? c.guardian_confirmed);
        const subject = c.subjectName ?? c.subject_name;
        const named = c.peopleNamed ?? c.people_named;
        const status = c.personConsentStatus ?? c.person_consent_status;
        const lines = [
          status === "yes"
            ? `${named || subject || "Everyone named or pictured"} agreed to share this story${c.consentMethod ?? c.consent_method ? ` (${methodLabel(c.consentMethod ?? c.consent_method).toLowerCase()})` : ""}`
            : "Not everyone named has agreed yet",
          ...(isMinor ? [guardianOk ? "A parent or guardian agreed for the person under 18" : "A parent or guardian has not agreed yet"] : []),
        ];
        const ok = [status === "yes", ...(isMinor ? [guardianOk] : [])];
        consentBox = `
          <div class="cf-consent-box">
            <h3>Consent</h3>
            <ul>${lines.map((l, i) => `<li class="${ok[i] ? "ok" : "no"}">${esc(l)}</li>`).join("")}</ul>
            <div class="cf-consent-foot">
              <span class="hint" data-consent-version>Consent form ${esc(c.consentVersion ?? c.consent_version ?? "v1")}</span>
              <button type="button" class="btn-link" data-action="consent" data-story-id="${esc(story.id)}">View consent record</button>
            </div>
          </div>`;
      }
    }

    const decide = canEdit ? `
      ${pending ? `
      <div class="field cf-review-note">
        <label for="reviewNote">Note to the contributor</label>
        <textarea id="reviewNote" rows="3" maxlength="1000" placeholder="Needed if you ask for changes. Optional otherwise."></textarea>
        <span class="error-msg" id="reviewNoteError" hidden>Please say what should change.</span>
      </div>` : ""}
      <div class="cf-review-actions">
        <div class="cf-review-secondary">
          <button type="button" class="btn-link" data-action="edit" data-story-id="${esc(story.id)}">${pending ? "Edit before approving" : "Edit"}</button>
          ${story.status !== "archived" ? `<button type="button" class="btn-link" data-action="archive" data-story-id="${esc(story.id)}">Archive</button>` : ""}
          <button type="button" class="btn-link danger" data-action="delete" data-story-id="${esc(story.id)}">Delete</button>
        </div>
        <div class="cf-review-primary">
          ${pending ? `<button type="button" class="btn-ghost" data-action="request_changes" data-story-id="${esc(story.id)}">Ask for changes</button>` : ""}
          ${story.status === "pending_review" ? `<button type="button" class="btn-danger" data-action="reject" data-story-id="${esc(story.id)}">Decline</button>` : ""}
          ${story.status !== "published" ? `<button type="button" class="btn-primary" data-action="approve" data-story-id="${esc(story.id)}">${story.status === "archived" ? "Put back on the board" : "Approve and pin to board"}</button>` : ""}
        </div>
      </div>` : `<p class="cf-viewonly-note">View only. Ask an owner or editor if this story needs a change.</p>`;

    detailEl.innerHTML = `
      <article class="cf-review-card">
        <p class="cf-review-sub">${esc(state.board?.title || "")}${story.byline ? ` · sent by ${esc(story.byline)}` : ""}${canEdit && sender ? ` (${esc(sender)})` : ""}${story.createdAt ? ` · ${esc(timeAgo(story.createdAt))}` : ""}</p>
        <h3 class="cf-review-title">${esc(storyTitle(story))}</h3>
        <div class="cf-review-body${thumb ? "" : " no-photo"}">
          ${thumb ? `<img class="cf-review-photo" src="${esc(thumb)}" alt="${esc(story.photoCaption || "Photo with this story")}" loading="lazy" />` : ""}
          <div class="cf-review-text">
            ${story.teaser && story.teaser !== story.quote ? `<p class="cf-review-teaser">${esc(story.teaser)}</p>` : ""}
            ${story.fullStory ? story.fullStory.split(/\n{2,}/).map((p) => `<p>${esc(p)}</p>`).join("") : `<p class="hint">No longer story was added.</p>`}
            ${story.photoCaption ? `<p class="hint">Photo: ${esc(story.photoCaption)}</p>` : ""}
          </div>
        </div>
        <dl class="cf-review-facts">
          <div><dt>Place</dt><dd>${esc(placeLabel(story) || "Not given")}</dd></div>
          ${canEdit ? `<div><dt>People named</dt><dd>${esc((c?.peopleNamed ?? c?.people_named) || (c?.subjectName ?? c?.subject_name) || "None given")}</dd></div>` : ""}
          <div><dt>Shown as</dt><dd>${esc(role)}</dd></div>
        </dl>
        ${consentBox}
        ${decide}
      </article>`;
  }

  function renderInvites() {
    const wrap = document.getElementById("invitesList");
    if (!state.invites.length) {
      wrap.innerHTML = '<p class="hint">No invite links created yet.</p>';
      return;
    }

    wrap.innerHTML = `
      <div tabindex="0" role="region" aria-labelledby="invitesCaption" class="table-wrapper">
        <table class="cf-table">
          <caption id="invitesCaption">Contributor invite links</caption>
          <thead>
            <tr>
              <th>Label</th>
              <th>Status</th>
              <th>Submissions</th>
              <th>Expires</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${state.invites.map((inv) => {
              const active = inv.isActive ?? inv.is_active;
              const subs = inv.submissionCount ?? inv.submission_count ?? 0;
              const maxSubs = inv.maxSubmissions ?? inv.max_submissions;
              const exp = inv.expiresAt ?? inv.expires_at;
              return `
                <tr>
                  <th>${esc(inv.label || "Invite")}</th>
                  <td data-label="Status"><span class="cf-pill ${active ? "ok" : "danger"}">${active ? "Active" : "Inactive"}</span></td>
                  <td data-label="Submissions">${esc(String(subs))}${maxSubs ? ` / ${esc(String(maxSubs))}` : ""}</td>
                  <td data-label="Expires">${exp ? esc(new Date(exp).toLocaleDateString()) : "Never"}</td>
                  <td data-label="Actions">
                    ${active ? `<button type="button" class="btn-ghost btn-sm" data-revoke-invite="${esc(inv.id)}">Deactivate</button>` : '<span class="hint">Revoked</span>'}
                  </td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderMembers() {
    const wrap = document.getElementById("membersList");
    if (!state.members.length) {
      wrap.innerHTML = '<p class="hint">No members found.</p>';
      return;
    }

    wrap.innerHTML = `
      <div tabindex="0" role="region" aria-labelledby="membersCaption" class="table-wrapper">
        <table class="cf-table">
          <caption id="membersCaption">Board owners and editors</caption>
          <thead>
            <tr>
              <th>Member</th>
              <th>Email</th>
              <th>Role</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${state.members.map((m) => {
              const userId = m.userId ?? m.user_id;
              const name = m.displayName ?? m.display_name ?? m.email ?? userId;
              return `
                <tr>
                  <th>${esc(name)}</th>
                  <td data-label="Email">${esc(m.email || "")}</td>
                  <td data-label="Role"><span class="cf-pill ${m.role === "owner" ? "info" : "ok"}">${esc(memberRoleLabel(m.role))}</span></td>
                  <td data-label="Actions">
                    <button type="button" class="btn-ghost btn-sm" data-remove-member="${esc(userId)}">Remove</button>
                  </td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderSettingsRoles() {
    const wrap = document.getElementById("settingsRolesList");
    wrap.innerHTML = "";
    state.settingsRoles.forEach((role, idx) => {
      const row = document.createElement("div");
      row.className = "cf-role-row";
      row.innerHTML = `
        <input type="text" aria-label="Role icon" data-srole-field="icon" data-idx="${idx}" maxlength="8" value="${esc(role.icon || "✦")}" />
        <input type="text" aria-label="Role label" data-srole-field="label" data-idx="${idx}" maxlength="32" required value="${esc(role.label || "")}" />
        <input type="text" aria-label="Role plural" data-srole-field="plural" data-idx="${idx}" maxlength="36" required value="${esc(role.plural || "")}" />
        <input type="text" aria-label="Role ASCII slug" data-srole-field="slug" data-idx="${idx}" maxlength="32" required value="${esc(role.slug || role.id || "")}" />
        <select aria-label="Role tone" data-srole-field="tone" data-idx="${idx}">
          <option value="0" ${Number(role.tone) === 0 ? "selected" : ""}>Sky</option>
          <option value="1" ${Number(role.tone) === 1 ? "selected" : ""}>Mint</option>
          <option value="2" ${Number(role.tone) === 2 ? "selected" : ""}>Warm</option>
          <option value="3" ${Number(role.tone) === 3 ? "selected" : ""}>Rose</option>
        </select>
        <button type="button" class="btn-ghost btn-sm" data-srole-remove="${idx}" ${state.settingsRoles.length <= 1 ? "disabled" : ""}>Remove</button>
      `;
      wrap.append(row);
      row.querySelectorAll("input, select, textarea").forEach((el) => {
        el.setAttribute("aria-invalid", "false");
      });
    });
  }

  function formatTakedownDue(dueAt, createdAt) {
    const targetMs = dueAt
      ? new Date(dueAt).getTime()
      : new Date(createdAt || Date.now()).getTime() + 48 * 3600 * 1000;
    const diffMs = targetMs - Date.now();
    if (!Number.isFinite(diffMs)) return "48-hour aim";
    if (diffMs <= 0) {
      const overHours = Math.max(1, Math.ceil(Math.abs(diffMs) / 3600000));
      return `Overdue by ${overHours}h`;
    }
    const hrs = Math.floor(diffMs / 3600000);
    const mins = Math.floor((diffMs % 3600000) / 60000);
    return `${hrs}h ${mins}m left`;
  }

  async function openTakedownNoteDialog({ title, label, hint, confirmLabel }) {
    const wrap = document.createElement("div");
    wrap.className = "field";
    const lbl = document.createElement("label");
    const inputId = `td-note-${Math.random().toString(36).slice(2, 8)}`;
    lbl.setAttribute("for", inputId);
    lbl.textContent = label;
    const hintEl = document.createElement("span");
    hintEl.className = "hint";
    hintEl.textContent = hint;
    const textarea = document.createElement("textarea");
    textarea.id = inputId;
    textarea.rows = 4;
    textarea.required = true;
    textarea.minLength = 5;
    textarea.maxLength = 2000;
    const errEl = document.createElement("span");
    errEl.className = "error-msg";
    errEl.textContent = "Please write at least 5 characters.";
    errEl.hidden = true;
    wrap.append(lbl, hintEl, textarea, errEl);

    const choice = await openDialog({
      title,
      contentNode: wrap,
      actions: [
        { label: "Cancel", value: "", variant: "ghost" },
        { label: confirmLabel, value: "submit", variant: "primary" },
      ],
    });
    if (choice !== "submit") return null;
    const value = textarea.value.trim();
    if (value.length < 5) {
      setBanner(adminBanner, "error", "<div>Please write at least 5 characters for your message.</div>");
      return null;
    }
    return value;
  }

  function renderTakedowns() {
    const list = document.getElementById("takedownsList");
    const countBadge = document.getElementById("adminTakedownCount");
    const noticeBanner = document.getElementById("takedownNoticeBanner");
    const noticeText = document.getElementById("takedownNoticeText");
    if (!list) return;

    const items = Array.isArray(state.takedowns) ? state.takedowns : [];
    const openItems = items.filter((t) => t.status === "open");
    if (countBadge) {
      countBadge.textContent = String(openItems.length);
      countBadge.hidden = openItems.length === 0;
    }
    if (noticeBanner && noticeText) {
      if (openItems.length > 0) {
        noticeText.textContent = `${openItems.length} open takedown ${openItems.length === 1 ? "request needs" : "requests need"} your review.`;
        noticeBanner.hidden = false;
      } else {
        noticeBanner.hidden = true;
      }
    }

    list.innerHTML = "";
    if (!items.length) {
      list.innerHTML = `<div class="cf-empty">No takedown requests for this board.</div>`;
      return;
    }

    items.forEach((td) => {
      const card = document.createElement("article");
      card.className = "cf-story-item";

      const isOpen = td.status === "open";
      const decisionLabel =
        td.owner_decision === "hidden"
          ? "Hidden"
          : td.owner_decision === "removed"
            ? "Removed by Super Admin"
            : td.owner_decision === "kept"
              ? "Kept with reason"
              : td.owner_decision === "replied"
                ? "Replied (open)"
                : td.status === "resolved"
                  ? "Resolved"
                  : td.status === "dismissed"
                    ? "Dismissed"
                    : "Open";

      const statusTone = isOpen ? "pending_review" : td.owner_decision === "kept" ? "rejected" : "published";
      const about = td.about_person || td.requester_name || "Not specified";
      const typeLabel = td.request_type === "edit" ? "Edit request" : "Removal request";
      const dueText = isOpen ? formatTakedownDue(td.due_at, td.created_at) : "";

      card.innerHTML = `
        <div class="cf-story-body">
          <div class="cf-story-meta">
            <span class="status-pill ${esc(statusTone)}">${esc(decisionLabel)}</span>
            <span class="cf-tag">${esc(typeLabel)}</span>
            ${dueText ? `<span class="cf-tag">${esc(dueText)}</span>` : ""}
            <span>About: <strong>${esc(about)}</strong></span>
            ${td.requester_email ? `<span>Requester: ${esc(td.requester_email)}</span>` : ""}
            <span>${esc(new Date(td.created_at).toLocaleString())}</span>
          </div>
          ${td.story_quote ? `<p class="cf-story-quote">"${esc(td.story_quote)}" <span class="hint">by ${esc(td.story_byline || "Unknown")} (${esc(td.story_status || "")})</span></p>` : ""}
          <p class="cf-story-text"><strong>Reason:</strong> ${esc(td.reason)}</p>
          ${td.resolution_note ? `<p class="cf-story-text"><strong>Note sent:</strong> ${esc(td.resolution_note)}</p>` : ""}
        </div>
        <div class="cf-story-actions"></div>
      `;

      const actionsEl = card.querySelector(".cf-story-actions");
      // Only Owners and Admins decide takedowns; the API says so with canDecide.
      if (isOpen && state.takedownsCanDecide) {
        const hideBtn = document.createElement("button");
        hideBtn.type = "button";
        hideBtn.className = "btn-danger btn-sm";
        hideBtn.textContent = "Hide now";
        hideBtn.addEventListener("click", async () => {
          hideBtn.disabled = true;
          try {
            await apiJson(`/api/takedowns/${encodeURIComponent(td.id)}/resolve`, {
              method: "POST",
              body: JSON.stringify({ action: "hide" }),
            });
            await loadAll();
            setBanner(adminBanner, "success", "<div>Story hidden from the board and map, and requester notified.</div>");
          } catch (err) {
            hideBtn.disabled = false;
            setBanner(adminBanner, "error", `<div><strong>Could not hide story:</strong> ${esc(err.message)}</div>`);
          }
        });

        const replyBtn = document.createElement("button");
        replyBtn.type = "button";
        replyBtn.className = "btn-ghost btn-sm";
        replyBtn.textContent = "Reply";
        replyBtn.addEventListener("click", async () => {
          const note = await openTakedownNoteDialog({
            title: "Reply to requester",
            label: "Your reply",
            hint: "Sent by email to the person who made this request.",
            confirmLabel: "Send reply",
          });
          if (!note) return;
          try {
            await apiJson(`/api/takedowns/${encodeURIComponent(td.id)}/resolve`, {
              method: "POST",
              body: JSON.stringify({ action: "reply", reason: note }),
            });
            await loadAll();
            setBanner(adminBanner, "success", "<div>Reply sent to the requester.</div>");
          } catch (err) {
            setBanner(adminBanner, "error", `<div><strong>Could not send reply:</strong> ${esc(err.message)}</div>`);
          }
        });

        const keepBtn = document.createElement("button");
        keepBtn.type = "button";
        keepBtn.className = "btn-ghost btn-sm";
        keepBtn.textContent = "Keep with reason";
        keepBtn.addEventListener("click", async () => {
          const note = await openTakedownNoteDialog({
            title: "Keep story with a written reason",
            label: "Written reason",
            hint: "This reason is emailed to the requester and visible to the Super Admin, who can overrule it.",
            confirmLabel: "Keep story & send reason",
          });
          if (!note) return;
          try {
            await apiJson(`/api/takedowns/${encodeURIComponent(td.id)}/resolve`, {
              method: "POST",
              body: JSON.stringify({ action: "keep", reason: note }),
            });
            await loadAll();
            setBanner(adminBanner, "success", "<div>Decision recorded and sent to the requester.</div>");
          } catch (err) {
            setBanner(adminBanner, "error", `<div><strong>Could not save decision:</strong> ${esc(err.message)}</div>`);
          }
        });

        actionsEl.append(hideBtn, replyBtn, keepBtn);
      }

      list.append(card);
    });
  }

  function populateSettingsForm() {
    const b = state.board || {};
    document.getElementById("setTitle").value = b.title || "";
    document.getElementById("setStoryNoun").value = b.storyNoun ?? b.story_noun ?? "story";
    document.getElementById("setTagline").value = b.tagline || "";
    document.getElementById("setVisibility").value = b.visibility || "unlisted";
    document.getElementById("setContactEmail").value = b.contactEmail ?? b.contact_email ?? "";
    document.getElementById("setMapActiveLabel").value = b.mapActiveLabel ?? b.map_active_label ?? "Has stories";
    document.getElementById("setMapInactiveLabel").value = b.mapInactiveLabel ?? b.map_inactive_label ?? "No stories yet";
    document.getElementById("setAllowIndexing").checked = Boolean(b.allowIndexing ?? b.allow_indexing);

    state.settingsRoles = (state.roles || []).map((r, i) => ({
      slug: toAsciiRoleSlug(r.slug || r.id || r.label, `role-${i + 1}`),
      label: r.label || "Member",
      plural: r.plural || "Members",
      formLabel: r.formLabel ?? r.form_label ?? "",
      icon: r.icon || "✦",
      tone: Number(r.tone || 0) % 4,
    }));
    renderSettingsRoles();

    const archiveBtn = document.getElementById("archiveBoardBtn");
    const deleteBtn = document.getElementById("deleteBoardBtn");
    const isArchived = b.status === "archived";
    if (archiveBtn) {
      archiveBtn.textContent = isArchived ? "Restore board" : "Archive board";
    }
    const callerRole = String(state.myRole || b.myRole || b.my_role || "").toLowerCase();
    const isOwner = callerRole === "owner" || (state.members || []).some((m) => m.user_id === session?.user?.id && m.role === "owner");
    if (deleteBtn) {
      deleteBtn.hidden = !isOwner;
    }
  }

  async function loadAll() {
    adminBanner.hidden = true;
    const loadingEl = document.getElementById("adminLoading");
    if (loadingEl && adminWorkspace.hidden) {
      renderSkeleton({ kind: "list", count: 4, label: "Loading board admin", container: loadingEl });
    }
    const hideLoading = () => {
      if (loadingEl) {
        loadingEl.hidden = true;
        loadingEl.replaceChildren();
      }
    };
    try {
      const [adminData, membersData, takedownsData] = await Promise.all([
        apiJson(`/api/boards/${encodeURIComponent(slug)}/admin/stories`),
        apiJson(`/api/boards/${encodeURIComponent(slug)}/members`).catch(() => ({ members: [] })),
        apiJson(`/api/boards/${encodeURIComponent(slug)}/takedowns`).catch(() => ({ takedowns: [] })),
      ]);

      state.board = adminData.board || {};
      state.roles = adminData.roles || state.board.roles || [];
      state.stories = (adminData.stories || []).map(normalizeStory);
      state.invites = adminData.invites || [];
      state.members = membersData.members?.length ? membersData.members : (adminData.members || []);
      state.takedowns = takedownsData.takedowns || [];
      state.takedownsCanDecide = takedownsData.canDecide !== false;
      state.quota = adminData.quota || null;
      state.alerts = adminData.alerts || [];
      // Read-only capability from the API (workspace Viewer or Contributor).
      state.readOnly = Boolean(adminData.readOnly ?? adminData.board?.readOnly);
      adminWorkspace.classList.toggle("is-readonly", state.readOnly);

      document.getElementById("adminEyebrow").textContent = `Board: /b/${state.board.slug || slug}`;
      document.getElementById("adminTitle").textContent = state.board.title || "Board admin";

      const showWarning = Boolean(adminData.quotaWarning || state.quota?.warning80 || state.alerts.length > 0);
      quotaWarningBanner.hidden = !showWarning;
      if (showWarning) {
        quotaWarningText.textContent = state.alerts[0]?.message || "One or more board limits reached 80% capacity.";
      }

      hideLoading();
      adminWorkspace.hidden = false;
      if (new URLSearchParams(window.location.search).get("welcome") === "1") {
        setBanner(
          adminBanner,
          "success",
          '<div><strong>Your board is ready!</strong> Next step: open the <strong>Invite links</strong> tab to invite contributors, or visit <a href="/workspace.html">Workspace settings</a> to invite teammates.</div>'
        );
      }
      if (state.readOnly) {
        setBanner(
          adminBanner,
          "info",
          "<div><strong>View only.</strong> Your role lets you see this board's admin pages. Ask an editor or admin if something needs changing.</div>"
        );
      }
      renderQuotaMeters();
      renderStories();
      renderInvites();
      renderMembers();
      renderTakedowns();
      populateSettingsForm();
      const settingsForm = document.getElementById("boardSettingsForm");
      if (settingsForm) {
        settingsForm.querySelectorAll("input, select, textarea").forEach((el) => {
          el.disabled = state.readOnly;
        });
      }
    } catch (err) {
      adminWorkspace.hidden = true;
      hideLoading();
      if (err?.status === 401) {
        authPrompt.hidden = false;
        return;
      }
      renderLoadError(err, {
        container: document.getElementById("main-content"),
        onRetry: () => window.location.reload(),
        homeHref: "/workspace.html",
        homeLabel: err?.status === 404 ? "Go to my boards" : "Back to workspace",
      });
    }
  }

  refreshAdminBtn.addEventListener("click", loadAll);

  // Story status filter buttons
  document.getElementById("storyStatusFilters").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-status-filter]");
    if (!btn) return;
    state.statusFilter = btn.dataset.statusFilter;
    state.selectedStoryId = null;
    document.querySelectorAll("[data-status-filter]").forEach((el) => {
      el.classList.toggle("active", el === btn);
      el.setAttribute("aria-pressed", el === btn ? "true" : "false");
    });
    renderStories();
  });

  document.getElementById("storyQueue").addEventListener("click", (e) => {
    const item = e.target.closest("[data-select-story]");
    if (!item) return;
    state.selectedStoryId = item.dataset.selectStory;
    renderStories();
    // On phones the detail sits under the list, so bring it into view.
    if (window.matchMedia("(max-width: 860px)").matches) {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      document.getElementById("storyDetail")?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    }
  });

  // Story actions
  const editDialog = document.getElementById("editStoryDialog");
  const consentDialog = document.getElementById("consentDialog");
  const deleteDialog = document.getElementById("deleteStoryDialog");

  async function sendReview(storyId, action, extra = {}) {
    await apiJson(`/api/stories/${encodeURIComponent(storyId)}/review`, {
      method: "POST",
      body: JSON.stringify({ action, ...extra }),
    });
    await loadAll();
    showToast({ message: REVIEW_ACTION_MESSAGES[action] || "Story updated.", type: "success" });
  }

  function renderConsentRecord(story) {
    const c = story.consent || {};
    const isMinor = Boolean(c.isMinor ?? c.is_minor);
    const guardianOk = Boolean(c.guardianConfirmed ?? c.guardian_confirmed);
    const status = c.personConsentStatus ?? c.person_consent_status;
    const subject = c.subjectName ?? c.subject_name;
    const named = c.peopleNamed ?? c.people_named;
    const recorded = formatDay(c.recordedAt ?? c.recorded_at);
    const sender = c.contactEmail ?? c.contact_email;
    const card = (name, role, agreed, agreedLabel, rows) => `
      <div class="cf-consent-person">
        <div class="cf-consent-person-head">
          <strong>${esc(name)}</strong>
          <span class="cf-pill ${agreed ? "ok" : "danger"}">${esc(agreed ? agreedLabel : "Not agreed yet")}</span>
        </div>
        <p class="hint">${esc(role)}</p>
        <dl>${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>
      </div>`;
    const checks = Object.entries(c.checklist || {});
    return `
      <p class="hint cf-consent-privacy">Only owners and editors of this board see this. It never appears on the board, the map or any public page.</p>
      ${card(subject || story.byline || "The person in this story", named ? `Named in the story: ${named}` : "Named in the story", status === "yes", "Agreed", [
        ["How", methodLabel(c.consentMethod ?? c.consent_method)],
        ["Recorded", recorded],
      ])}
      ${isMinor ? card(c.guardianName ?? c.guardian_name ?? "Parent or guardian", "Someone in this story is under 18", guardianOk, "Guardian agreed", [
        ["Guardian", [c.guardianName ?? c.guardian_name, c.guardianRelationship ?? c.guardian_relationship].filter(Boolean).join(", ") || "Not recorded"],
        ["How", methodLabel(c.guardianMethod ?? c.guardian_method)],
      ]) : ""}
      <h3 class="cf-consent-subhead">What the sender confirmed</h3>
      <ul class="cf-consent-checks">${checks.map(([k, v]) => `<li class="${v ? "ok" : "no"}">${esc(CHECKLIST_LABELS[k] || k)}</li>`).join("") || "<li>No checklist details saved.</li>"}</ul>
      <dl class="cf-consent-meta">
        <div><dt>Sender's email</dt><dd>${esc(sender || "Not given")}</dd></div>
        <div><dt>Consent form</dt><dd>${esc(c.consentVersion ?? c.consent_version ?? "v1")}</dd></div>
      </dl>`;
  }

  document.getElementById("storyDetail").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-action]");
    if (!btn) return;
    const action = btn.dataset.action;
    const storyId = btn.dataset.storyId;
    const story = state.stories.find((s) => s.id === storyId);
    if (!story || state.readOnly) return;
    const noteEl = document.getElementById("reviewNote");
    const note = noteEl?.value.trim() || "";

    if (action === "approve" || action === "request_changes" || action === "reject" || action === "archive") {
      if (action === "request_changes" && !note) {
        const err = document.getElementById("reviewNoteError");
        if (err) err.hidden = false;
        noteEl?.setAttribute("aria-invalid", "true");
        noteEl?.focus();
        return;
      }
      if (action === "reject") {
        const ok = await confirmDialog({
          title: "Decline this story?",
          body: "It will not go on the board. If the sender left an email address, we will let them know, along with your note if you wrote one.",
          confirmLabel: "Decline story",
          danger: true,
        });
        if (!ok) return;
      }
      if (action === "archive") {
        const ok = await confirmDialog({
          title: "Archive this story?",
          body: "It comes off the board and the map but stays here under Archived, so you can put it back later.",
          confirmLabel: "Archive story",
        });
        if (!ok) return;
      }
      btn.disabled = true;
      try {
        await sendReview(storyId, action, note && action !== "archive" ? { note } : {});
      } catch (err) {
        btn.disabled = false;
        const msg = err.status === 409 ? "You already asked for changes on this story. Wait for the sender to update it." : err.message;
        showToast({ message: `Could not update the story. ${msg}`, type: "error" });
      }
      return;
    }

    if (action === "consent") {
      document.getElementById("consentDialogBody").innerHTML = renderConsentRecord(story);
      consentDialog.showModal();
      return;
    }

    if (action === "edit") {
      clearDialogError(editDialog, "editStoryDialogError");
      resetFormValidation(document.getElementById("editStoryForm"));
      const roleSelect = document.getElementById("editRoleSlug");
      roleSelect.innerHTML = (state.roles || []).map((r) => {
        const rSlug = r.slug || r.id;
        return `<option value="${esc(rSlug)}">${esc(r.label)}</option>`;
      }).join("");
      document.getElementById("editStoryId").value = story.id;
      roleSelect.value = story.roleSlug || (state.roles[0]?.slug ?? state.roles[0]?.id ?? "");
      document.getElementById("editByline").value = story.byline;
      document.getElementById("editQuote").value = story.quote;
      document.getElementById("editTeaser").value = story.teaser || "";
      document.getElementById("editFullStory").value = story.fullStory || "";
      document.getElementById("editPlaceName").value = story.placeName;
      document.getElementById("editRegion").value = story.region;
      document.getElementById("editCountryName").value = story.countryName || "";
      document.getElementById("editCountryIso").value = story.countryIso || "";
      document.getElementById("editLat").value = story.lat ?? "";
      document.getElementById("editLng").value = story.lng ?? "";
      document.getElementById("editPhotoCaption").value = story.photoCaption || "";
      document.getElementById("editCardShape").value = story.cardShape;
      document.getElementById("editCardTape").value = story.cardTape;
      document.getElementById("editCardWidth").value = story.cardWidth || 240;
      editDialog.showModal();
      return;
    }

    if (action === "delete") {
      state.pendingDeleteStoryId = story.id;
      document.getElementById("deleteStoryPrompt").textContent =
        `"${storyTitle(story)}" will be removed from the board and the map, along with its consent record and any photo. This cannot be undone.`;
      const confirmInput = document.getElementById("deleteConfirmInput");
      const confirmBtn = document.getElementById("confirmDeleteStoryBtn");
      if (confirmInput) confirmInput.value = "";
      if (confirmBtn) confirmBtn.disabled = true;
      deleteDialog.showModal();
    }
  });

  deleteDialog.addEventListener("close", async () => {
    const choice = deleteDialog.returnValue;
    deleteDialog.returnValue = "";
    const storyId = state.pendingDeleteStoryId;
    state.pendingDeleteStoryId = null;
    if (choice !== "confirm" || !storyId) return;

    try {
      await apiJson(`/api/stories/${encodeURIComponent(storyId)}`, { method: "DELETE" });
      await loadAll();
      showToast({ type: "success", message: "Story deleted." });
    } catch (err) {
      setBanner(adminBanner, "error", `<div><strong>Delete failed:</strong> ${esc(err.message)}</div>`);
    }
  });

  document.getElementById("editStoryForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const editForm = e.currentTarget;
    const dialogAlert = getOrCreateDialogAlert(editDialog, "editStoryDialogError");
    clearDialogError(editDialog, "editStoryDialogError");

    const bylineInput = document.getElementById("editByline");
    const quoteInput = document.getElementById("editQuote");
    const placeInput = document.getElementById("editPlaceName");
    bylineInput.setCustomValidity(bylineInput.value.trim() ? "" : "Byline is required.");
    quoteInput.setCustomValidity(quoteInput.value.trim() ? "" : "Headline quote is required.");
    placeInput.setCustomValidity(placeInput.value.trim() ? "" : "Place name is required.");

    if (!editForm.checkValidity()) {
      const firstBad = markFormInvalidFields(editForm);
      setBanner(dialogAlert, "error", "<div>Please check the highlighted story fields before saving.</div>");
      firstBad?.focus();
      return;
    }

    const storyId = document.getElementById("editStoryId").value;
    const latRaw = document.getElementById("editLat").value.trim();
    const lngRaw = document.getElementById("editLng").value.trim();

    const updates = {
      roleSlug: document.getElementById("editRoleSlug").value,
      byline: bylineInput.value.trim(),
      quote: quoteInput.value.trim(),
      teaser: document.getElementById("editTeaser").value.trim() || null,
      fullStory: document.getElementById("editFullStory").value.trim() || null,
      placeName: placeInput.value.trim(),
      region: document.getElementById("editRegion").value,
      countryName: document.getElementById("editCountryName").value.trim() || null,
      countryIso: document.getElementById("editCountryIso").value.trim().toUpperCase() || null,
      lat: latRaw !== "" ? Number(latRaw) : null,
      lng: lngRaw !== "" ? Number(lngRaw) : null,
      photoCaption: document.getElementById("editPhotoCaption").value.trim() || null,
      cardShape: document.getElementById("editCardShape").value,
      cardTape: document.getElementById("editCardTape").value,
      cardWidth: Number(document.getElementById("editCardWidth").value) || 240,
    };

    try {
      await apiJson(`/api/stories/${encodeURIComponent(storyId)}/review`, {
        method: "POST",
        body: JSON.stringify({ action: "edit", updates }),
      });
      editDialog.close();
      await loadAll();
      setBanner(adminBanner, "success", "<div>Story changes saved.</div>");
    } catch (err) {
      setBanner(dialogAlert, "error", `<div><strong>Update failed:</strong> ${esc(err.message)}</div>`);
    }
  });

  // Invite Manager
  document.getElementById("createInviteForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const inviteForm = e.currentTarget;
    const labelInput = document.getElementById("inviteLabel");
    labelInput.setCustomValidity(labelInput.value.trim() ? "" : "Invite label is required.");

    if (!inviteForm.checkValidity()) {
      const firstBad = markFormInvalidFields(inviteForm);
      setBanner(adminBanner, "error", "<div>Please fix the highlighted invite fields.</div>");
      firstBad?.focus();
      return;
    }

    const label = labelInput.value.trim() || "Contributor invite";
    const maxRaw = document.getElementById("inviteMaxSubs").value.trim();
    const expRaw = document.getElementById("inviteExpiryDays").value.trim();
    const payload = {
      label,
      ...(maxRaw ? { maxSubmissions: Number(maxRaw) } : {}),
      ...(expRaw ? { expiresInDays: Number(expRaw) } : {}),
    };

    try {
      const data = await apiJson(`/api/boards/${encodeURIComponent(slug)}/invites`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      const rawUrl = data.submitUrl || (data.token ? `${window.location.origin}/b/${encodeURIComponent(slug)}/submit/${encodeURIComponent(data.token)}` : "");
      const out = document.getElementById("newInviteResult");
      out.innerHTML = `
        <div>
          <strong>Invite link created (copy now, shown once):</strong>
          <div style="margin-top: 6px;"><span class="cf-mono">${esc(rawUrl)}</span></div>
          <div class="cf-actions-row">
            <button type="button" class="btn-ghost btn-sm" id="copyInviteBtn">Copy link</button>
          </div>
        </div>
      `;
      out.hidden = false;
      document.getElementById("copyInviteBtn")?.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(rawUrl);
          document.getElementById("copyInviteBtn").textContent = "Copied!";
        } catch {
          /* clipboard unavailable */
        }
      });
      await loadAll();
    } catch (err) {
      setBanner(adminBanner, "error", `<div><strong>Invite creation failed:</strong> ${esc(err.message)}</div>`);
    }
  });

  document.getElementById("invitesList").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-revoke-invite]");
    if (!btn) return;
    btn.disabled = true;
    try {
      await apiJson(`/api/boards/${encodeURIComponent(slug)}/invites/${encodeURIComponent(btn.dataset.revokeInvite)}`, {
        method: "DELETE",
      });
      await loadAll();
      setBanner(adminBanner, "success", "<div>Invite link deactivated.</div>");
    } catch (err) {
      setBanner(adminBanner, "error", `<div><strong>Deactivate failed:</strong> ${esc(err.message)}</div>`);
    } finally {
      btn.disabled = false;
    }
  });

  // Member Manager
  document.getElementById("addMemberForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const memberForm = e.currentTarget;
    const emailInput = document.getElementById("memberEmail");
    const email = emailInput.value.trim();
    const role = document.getElementById("memberRole").value;
    emailInput.setCustomValidity(email ? "" : "Enter a valid member email address.");

    if (!memberForm.checkValidity() || !emailInput.checkValidity()) {
      markFormInvalidFields(memberForm);
      emailInput.classList.add("user-invalid-fallback");
      emailInput.setAttribute("aria-invalid", "true");
      emailInput.focus();
      setBanner(adminBanner, "error", "<div>Enter a valid member email address.</div>");
      return;
    }

    try {
      await apiJson(`/api/boards/${encodeURIComponent(slug)}/members`, {
        method: "POST",
        body: JSON.stringify({ email, role }),
      });
      emailInput.value = "";
      resetFormValidation(memberForm);
      await loadAll();
      setBanner(adminBanner, "success", `<div>Added ${esc(email)} as ${esc(memberRoleLabel(role))}.</div>`);
    } catch (err) {
      setBanner(adminBanner, "error", `<div><strong>Could not add member:</strong> ${esc(err.message)}</div>`);
    }
  });

  document.getElementById("membersList").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-remove-member]");
    if (!btn) return;
    btn.disabled = true;
    try {
      await apiJson(`/api/boards/${encodeURIComponent(slug)}/members/${encodeURIComponent(btn.dataset.removeMember)}`, {
        method: "DELETE",
      });
      await loadAll();
      setBanner(adminBanner, "success", "<div>Member removed.</div>");
    } catch (err) {
      setBanner(adminBanner, "error", `<div><strong>Could not remove member:</strong> ${esc(err.message)}</div>`);
    } finally {
      btn.disabled = false;
    }
  });

  // Settings roles editing
  const settingsRolesList = document.getElementById("settingsRolesList");
  settingsRolesList.addEventListener("input", (e) => {
    const idx = Number(e.target.dataset?.idx);
    const field = e.target.dataset?.sroleField;
    if (!Number.isInteger(idx) || !field || !state.settingsRoles[idx]) return;
    if (field === "tone") {
      state.settingsRoles[idx].tone = Number(e.target.value) || 0;
      return;
    }
    if (field === "slug") {
      const cleaned = e.target.value
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "")
        .slice(0, 32);
      if (cleaned !== e.target.value) e.target.value = cleaned;
      state.settingsRoles[idx].slug = cleaned;
      return;
    }
    state.settingsRoles[idx][field] = e.target.value;
  });

  settingsRolesList.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-srole-remove]");
    if (!btn || state.settingsRoles.length <= 1) return;
    state.settingsRoles.splice(Number(btn.dataset.sroleRemove), 1);
    renderSettingsRoles();
  });

  document.getElementById("settingsAddRoleBtn").addEventListener("click", () => {
    const n = state.settingsRoles.length + 1;
    state.settingsRoles.push({
      slug: `role-${n}`,
      label: `Role ${n}`,
      plural: `Role ${n}s`,
      icon: "✦",
      tone: (n - 1) % 4,
    });
    renderSettingsRoles();
  });

  document.getElementById("boardSettingsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const settingsForm = e.currentTarget;
    const titleInput = document.getElementById("setTitle");
    titleInput.setCustomValidity(titleInput.value.trim().length >= 2 ? "" : "Board title must be at least 2 characters.");

    if (!settingsForm.checkValidity()) {
      const firstBad = markFormInvalidFields(settingsForm);
      setBanner(adminBanner, "error", "<div>Please check the highlighted board settings fields.</div>");
      firstBad?.focus();
      return;
    }

    const seen = new Set();
    const normalizedRoles = [];
    for (let i = 0; i < state.settingsRoles.length; i++) {
      const r = state.settingsRoles[i];
      const rSlug = toAsciiRoleSlug(r.slug || r.label, `role-${i + 1}`);
      if (!ROLE_SLUG_RE.test(rSlug) || rSlug === "all") {
        const slugEl = settingsRolesList.querySelector(`input[data-srole-field="slug"][data-idx="${i}"]`);
        if (slugEl) {
          slugEl.classList.add("user-invalid-fallback");
          slugEl.setAttribute("aria-invalid", "true");
          slugEl.focus();
        }
        setBanner(adminBanner, "error", `<div>Role "${esc(r.label)}" has an invalid slug.</div>`);
        return;
      }
      if (seen.has(rSlug)) {
        const slugEl = settingsRolesList.querySelector(`input[data-srole-field="slug"][data-idx="${i}"]`);
        if (slugEl) {
          slugEl.classList.add("user-invalid-fallback");
          slugEl.setAttribute("aria-invalid", "true");
          slugEl.focus();
        }
        setBanner(adminBanner, "error", `<div>Duplicate role slug "${esc(rSlug)}".</div>`);
        return;
      }
      seen.add(rSlug);
      normalizedRoles.push({
        id: rSlug,
        slug: rSlug,
        label: String(r.label || "Member").trim().slice(0, 32),
        plural: String(r.plural || "Members").trim().slice(0, 36),
        ...(r.formLabel ? { formLabel: r.formLabel } : {}),
        icon: String(r.icon || "✦").trim() || "✦",
        tone: Math.abs(Number(r.tone) || 0) % 4,
      });
    }

    const payload = {
      title: document.getElementById("setTitle").value.trim(),
      storyNoun: document.getElementById("setStoryNoun").value.trim() || "story",
      tagline: document.getElementById("setTagline").value.trim(),
      visibility: document.getElementById("setVisibility").value,
      contactEmail: document.getElementById("setContactEmail").value.trim() || null,
      mapActiveLabel: document.getElementById("setMapActiveLabel").value.trim() || "Has stories",
      mapInactiveLabel: document.getElementById("setMapInactiveLabel").value.trim() || "No stories yet",
      allowIndexing: document.getElementById("setAllowIndexing").checked,
      roles: normalizedRoles,
    };

    try {
      await apiJson(`/api/boards/${encodeURIComponent(slug)}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      await loadAll();
      setBanner(adminBanner, "success", "<div>Board settings updated.</div>");
    } catch (err) {
      setBanner(adminBanner, "error", `<div><strong>Settings update failed:</strong> ${esc(err.message)}</div>`);
    }
  });

  document.getElementById("archiveBoardBtn")?.addEventListener("click", async () => {
    const b = state.board || {};
    const isArchived = b.status === "archived";
    const ok = await confirmDialog({
      title: isArchived ? "Restore this board?" : "Archive this board?",
      body: isArchived
        ? "This board will become active again with its current visibility."
        : "Archiving hides this board from visitors while keeping its stories. You can restore it later.",
      confirmLabel: isArchived ? "Restore board" : "Archive board",
    });
    if (!ok) return;
    try {
      await apiJson(`/api/boards/${encodeURIComponent(slug)}`, {
        method: "PATCH",
        body: JSON.stringify({ status: isArchived ? "active" : "archived" }),
      });
      await loadAll();
      setBanner(adminBanner, "success", `<div>Board ${isArchived ? "restored" : "archived"}.</div>`);
    } catch (err) {
      setBanner(adminBanner, "error", `<div><strong>Could not update board status:</strong> ${esc(err.message)}</div>`);
    }
  });

  document.getElementById("deleteBoardBtn")?.addEventListener("click", async () => {
    const b = state.board || {};
    const expected = b.slug || slug;
    const ok = await deleteBoardDialog({
      boardName: b.title || expected,
      confirmText: expected,
      storyCount: Array.isArray(state.stories) ? state.stories.length : null,
    });
    if (!ok) return;
    try {
      await apiJson(`/api/boards/${encodeURIComponent(slug)}`, {
        method: "DELETE",
        body: JSON.stringify({ confirmSlug: expected }),
      });
      window.location.assign("/workspace.html");
    } catch (err) {
      setBanner(adminBanner, "error", `<div><strong>Could not delete board:</strong> ${esc(err.message)}</div>`);
    }
  });

  function enterAdminDemoMode() {
    authPrompt.hidden = true;
    quotaWarningBanner.hidden = true;
    state.board = {
      slug: "harborview-voices",
      title: "Harborview Community Voices (Demo)",
      tagline: "stories from the people who make our neighbourhood",
      storyNoun: "story",
      visibility: "public",
      allowIndexing: true,
      mapActiveLabel: "Has stories",
      mapInactiveLabel: "No stories yet",
    };
    state.roles = [
      { slug: "member", label: "Member", plural: "Members", formLabel: "Member", icon: "🙂", tone: 0 },
      { slug: "volunteer", label: "Volunteer", plural: "Volunteers", formLabel: "Volunteer", icon: "🤝", tone: 1 },
      { slug: "neighbour", label: "Neighbour", plural: "Neighbours", formLabel: "Neighbour", icon: "🏡", tone: 2 },
    ];
    state.stories = [
      {
        id: "demo-story-1",
        status: "pending_review",
        roleSlug: "volunteer",
        quote: "Saturday cleanups turned an empty lot into our favourite gathering spot.",
        teaser: "Twelve neighbours showed up with wheelbarrows and thermoses of tea.",
        fullStory: "Twelve neighbours showed up with wheelbarrows and thermoses of tea. By noon we had planted four raised beds that still feed the block.",
        byline: "Maya Lin",
        placeName: "Harborview Garden",
        countryName: "Canada",
        countryIso: "CA",
        region: "North America",
        cardShape: "shape-notebook",
        cardTape: "t0",
        consent: {
          subjectName: "Maya Lin",
          subjectEmail: "maya@example.com",
          consentType: "adult_self",
          isMinor: false,
          hasStoryPermission: true,
          hasPhotoPermission: true,
          hasLocationPermission: true,
          hasEditRightPermission: true,
          hasNoViolationPermission: true,
          verifiedAt: new Date().toISOString(),
        },
      },
      {
        id: "demo-story-2",
        status: "published",
        roleSlug: "neighbour",
        quote: "The corner book box survived three winters thanks to whoever keeps varnishing the roof.",
        teaser: "Kids leave notes inside the front covers for the next reader.",
        fullStory: "Kids leave notes inside the front covers for the next reader. It has become our quietest community bulletin board.",
        byline: "Samir Patel",
        placeName: "Oak & 4th",
        countryName: "Canada",
        countryIso: "CA",
        region: "North America",
        cardShape: "shape-card",
        cardTape: "t1",
        consent: {
          subjectName: "Samir Patel",
          consentType: "adult_self",
          isMinor: false,
          hasStoryPermission: true,
          hasPhotoPermission: true,
          hasLocationPermission: true,
          hasEditRightPermission: true,
          hasNoViolationPermission: true,
          verifiedAt: new Date().toISOString(),
        },
      },
    ];
    state.invites = [
      {
        id: "demo-invite-1",
        label: "Autumn block party contributors",
        is_active: true,
        submission_count: 4,
        max_submissions: 25,
        expires_at: null,
      },
    ];
    state.members = [
      { userId: "demo-owner", email: "host@example.com", displayName: "Board Host", role: "owner", status: "active" },
      { userId: "demo-editor", email: "editor@example.com", displayName: "Co-Editor", role: "editor", status: "active" },
    ];
    state.quota = {
      stories: { used: 2, limit: 25, pct: 8 },
      media: { used: 0, limit: 25, pct: 0 },
      storageBytes: { used: 0, limit: 26214400, pct: 0 },
      editors: { used: 1, limit: 2, pct: 50 },
    };
    state.alerts = [];

    document.getElementById("adminEyebrow").textContent = "Preview mode : /b/harborview-voices";
    document.getElementById("adminTitle").textContent = state.board.title;
    setBanner(
      adminBanner,
      "info",
      "<div><strong>Preview mode:</strong> Exploring sample board moderation, consent records, invites, and settings. Changes are local to this tab.</div>"
    );
    adminWorkspace.hidden = false;
    renderQuotaMeters();
    renderStories();
    renderInvites();
    renderMembers();
    renderTakedowns();
    populateSettingsForm();
  }

  document.getElementById("previewAdminDemoBtn")?.addEventListener("click", enterAdminDemoMode);

  const wantsDemo = new URLSearchParams(window.location.search).get("demo") === "1";
  if (!session) {
    if (wantsDemo) enterAdminDemoMode();
    return;
  }

  await loadAll();
}

if (typeof document !== "undefined") {
  const deleteConfirmInput = document.getElementById("deleteConfirmInput");
  const confirmDeleteStoryBtn = document.getElementById("confirmDeleteStoryBtn");
  if (deleteConfirmInput && confirmDeleteStoryBtn) {
    deleteConfirmInput.addEventListener("input", () => {
      confirmDeleteStoryBtn.disabled = deleteConfirmInput.value.trim().toUpperCase() !== "DELETE";
    });
  }
  initChrome({ mode: "auto", currentPage: "admin.html" });
  init();
}
