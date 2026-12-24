import {
  getSession,
  isConfigured,
  refreshSession,
  signOut,
} from "/src/lib/auth.js";
import { esc } from "/src/lib/sanitize.js";
import { initChrome } from "/src/lib/chrome.js";
import { authedFetch } from "/src/lib/api.js";
import { confirmDialog, openDialog, renderEmpty, renderLoadError, renderSkeleton, showToast, statusTagHtml } from "/src/lib/ui.js";

const ACTIVE_WORKSPACE_KEY = "corkfolk.workspace.active";

export const WORKSPACE_ROLES = [
  "owner",
  "admin",
  "editor",
  "contributor",
  "viewer",
];

export const WORKSPACE_ROLE_LABELS = {
  owner: "Owner",
  admin: "Admin",
  editor: "Editor",
  contributor: "Contributor",
  viewer: "Viewer",
};

export const PLAN_LABELS = {
  free: "Free",
  plus: "Plus",
  team: "Team",
  org: "Organisation",
};

export const FREE_TIER_LIMITS = {
  boards: 1,
  seats: 5,
  stories: 25,
  media: 25,
  storage_bytes: 25 * 1024 * 1024,
  invite_links: 1,
};

const DEMO_WORKSPACES = [
  {
    id: "ws-demo-personal",
    slug: "harborview-personal",
    name: "Harborview Personal",
    plan_key: "free",
    status: "active",
    my_role: "owner",
    limits: { ...FREE_TIER_LIMITS },
    usage: {
      boards: 1,
      seats: 4,
      stories: 21,
      media: 14,
      storage_bytes: 18 * 1024 * 1024,
      invite_links: 1,
    },
    members: [
      {
        user_id: "demo-owner",
        display_name: "Maya Lin",
        email: "maya@harborview.example",
        role: "owner",
        status: "active",
        created_at: "2026-11-18T10:00:00Z",
      },
      {
        user_id: "demo-admin",
        display_name: "Samira Patel",
        email: "samira@harborview.example",
        role: "admin",
        status: "active",
        created_at: "2026-11-22T14:20:00Z",
      },
      {
        user_id: "demo-editor",
        display_name: "Jonah Brooks",
        email: "jonah@harborview.example",
        role: "editor",
        status: "active",
        created_at: "2026-12-01T09:15:00Z",
      },
      {
        user_id: "demo-viewer",
        display_name: "Elena Ortiz",
        email: "elena@harborview.example",
        role: "viewer",
        status: "active",
        created_at: "2026-12-08T16:40:00Z",
      },
    ],
  },
  {
    id: "ws-demo-community",
    slug: "cedar-street-oral-history",
    name: "Cedar Street Oral History",
    plan_key: "free",
    status: "active",
    my_role: "admin",
    limits: { ...FREE_TIER_LIMITS },
    usage: {
      boards: 1,
      seats: 5,
      stories: 25,
      media: 20,
      storage_bytes: 21 * 1024 * 1024,
      invite_links: 1,
    },
    members: [
      {
        user_id: "demo-owner-2",
        display_name: "Arthur Chen",
        email: "arthur@cedarstreet.example",
        role: "owner",
        status: "active",
        created_at: "2026-10-12T11:00:00Z",
      },
      {
        user_id: "demo-admin-self",
        display_name: "Maya Lin",
        email: "maya@harborview.example",
        role: "admin",
        status: "active",
        created_at: "2026-10-15T12:30:00Z",
      },
      {
        user_id: "demo-editor-2",
        display_name: "Priya Nair",
        email: "priya@cedarstreet.example",
        role: "editor",
        status: "active",
        created_at: "2026-10-29T08:45:00Z",
      },
      {
        user_id: "demo-contrib-2",
        display_name: "Devon Ross",
        email: "devon@cedarstreet.example",
        role: "contributor",
        status: "active",
        created_at: "2026-11-05T15:10:00Z",
      },
      {
        user_id: "demo-viewer-2",
        display_name: "Nadia Kim",
        email: "nadia@cedarstreet.example",
        role: "viewer",
        status: "invited",
        created_at: "2026-12-10T17:05:00Z",
      },
    ],
  },
];

const state = {
  demoMode: false,
  currentUserId: "",
  currentUserEmail: "",
  workspaces: [],
  activeWorkspaceId: "",
  pendingConfirm: null,
};

export function roleLabel(role) {
  const key = String(role || "").trim().toLowerCase();
  return WORKSPACE_ROLE_LABELS[key] || "Member";
}

export function planLabel(planKey) {
  const key = String(planKey || "free").trim().toLowerCase();
  return PLAN_LABELS[key] || key.charAt(0).toUpperCase() + key.slice(1);
}

export function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return "0 MB";
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} MB`;
}

export function buildAssignableRoles(actorRole) {
  const actor = String(actorRole || "").toLowerCase();
  if (actor === "owner") return ["admin", "editor", "contributor", "viewer"];
  if (actor === "admin") return ["editor", "contributor", "viewer"];
  return [];
}

export function canManageTargetMember(actorRole, targetRole, isSelf) {
  if (isSelf) return false;
  const actor = String(actorRole || "").toLowerCase();
  const target = String(targetRole || "").toLowerCase();
  if (target === "owner") return false;
  if (actor === "owner") return true;
  if (actor === "admin") return target !== "admin";
  return false;
}

export function computeUsageMetrics(workspace) {
  const limits = { ...FREE_TIER_LIMITS, ...(workspace?.limits || {}) };
  const usage = workspace?.usage || {};
  const seatsUsed = Number(
    usage.seats ?? (Array.isArray(workspace?.members) ? workspace.members.length : 0)
  );
  const rawMetrics = [
    {
      key: "boards",
      label: "Boards",
      used: Number(usage.boards ?? 0),
      limit: Number(limits.boards ?? FREE_TIER_LIMITS.boards),
      format: (v) => String(v),
    },
    {
      key: "seats",
      label: "Member seats",
      used: seatsUsed,
      limit: Number(limits.seats ?? FREE_TIER_LIMITS.seats),
      format: (v) => String(v),
    },
    {
      key: "stories",
      label: "Stories",
      used: Number(usage.stories ?? 0),
      limit: Number(limits.stories ?? FREE_TIER_LIMITS.stories),
      format: (v) => String(v),
    },
    {
      key: "media",
      label: "Media files",
      used: Number(usage.media ?? 0),
      limit: Number(limits.media ?? FREE_TIER_LIMITS.media),
      format: (v) => String(v),
    },
    {
      key: "storage_bytes",
      label: "Media storage",
      used: Number(usage.storage_bytes ?? 0),
      limit: Number(limits.storage_bytes ?? FREE_TIER_LIMITS.storage_bytes),
      format: formatBytes,
    },
    {
      key: "invite_links",
      label: "Active invite links",
      used: Number(usage.invite_links ?? 0),
      limit: Number(limits.invite_links ?? FREE_TIER_LIMITS.invite_links),
      format: (v) => String(v),
    },
  ];

  return rawMetrics.map((m) => {
    const unlimited = !Number.isFinite(m.limit) || m.limit <= 0;
    const pct = unlimited ? 0 : Math.min(100, Math.round((m.used / m.limit) * 100));
    const stateLevel = unlimited
      ? "ok"
      : m.used >= m.limit
        ? "danger"
        : pct >= 80
          ? "warn"
          : "ok";
    return { ...m, unlimited, pct, stateLevel };
  });
}

function setBanner(el, type, html) {
  if (!el) return;
  if (type === "success") {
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

function clearBanner(el) {
  if (!el) return;
  el.hidden = true;
  el.innerHTML = "";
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
    const errorId = el.dataset?.error;
    if (errorId) {
      const errorEl = document.getElementById(errorId);
      if (errorEl) {
        errorEl.textContent = invalid ? el.validationMessage || "Please check this field." : "";
      }
    }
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

async function apiFetch(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  const res = await authedFetch(path, {
    ...options,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || data.error || data.message || `Request failed (${res.status})`);
    err.status = res.status;
    err.requestId = String(data?.error?.requestId || data?.requestId || res.headers?.get?.("x-request-id") || "");
    throw err;
  }
  return data;
}

function getActiveWorkspace() {
  return (
    state.workspaces.find((w) => w.id === state.activeWorkspaceId || w.slug === state.activeWorkspaceId) ||
    state.workspaces[0] ||
    null
  );
}

function persistActiveWorkspace(ws) {
  if (!ws) return;
  state.activeWorkspaceId = ws.id;
  try {
    localStorage.setItem(ACTIVE_WORKSPACE_KEY, ws.slug || ws.id);
  } catch {
    /* ignore */
  }
  const url = new URL(window.location.href);
  url.searchParams.set("w", ws.slug || ws.id);
  window.history.replaceState(null, "", url.toString());
}

function formatShortDate(iso) {
  if (!iso) return "Just now";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Recently";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function renderWorkspaceSwitcher() {
  const select = document.getElementById("workspaceSelect");
  const pillsEl = document.getElementById("workspaceMetaPills");
  const ws = getActiveWorkspace();
  if (!select || !pillsEl) return;

  select.innerHTML = state.workspaces
    .map(
      (item) =>
        `<option value="${esc(item.id)}"${item.id === ws?.id ? " selected" : ""}>${esc(item.name)} (${esc(planLabel(item.plan_key))} plan)</option>`
    )
    .join("");

  if (!ws) {
    pillsEl.innerHTML = "";
    return;
  }

  const statusTone = ws.status === "read_only" ? "warn" : "ok";
  const statusText = ws.status === "read_only" ? "Read-only" : "Active";
  pillsEl.innerHTML = [
    `<span class="cf-pill info">Plan: ${esc(planLabel(ws.plan_key))}</span>`,
    `<span class="cf-pill">Your role: ${esc(roleLabel(ws.my_role))}</span>`,
    `<span class="cf-pill ${statusTone}">${esc(statusText)}</span>`,
    state.demoMode ? `<span class="cf-pill warn">Demo preview</span>` : "",
  ].join("");
}

function renderUsageAndLimitBanner() {
  const ws = getActiveWorkspace();
  const metersEl = document.getElementById("usageMeters");
  const summaryEl = document.getElementById("planSummaryText");
  const limitBanner = document.getElementById("limitBanner");
  if (!ws || !metersEl || !summaryEl || !limitBanner) return;

  const metrics = computeUsageMetrics(ws);
  const planName = ws.unlimited ? "Unlimited" : planLabel(ws.plan_key);
  summaryEl.textContent = `${planName} plan usage for ${ws.name}. Existing boards and stories stay readable even if a limit is reached.`;

  metersEl.innerHTML = metrics
    .map((m) => {
      const valueText = m.unlimited
        ? `${esc(m.format(m.used))} / Unlimited`
        : `${esc(m.format(m.used))} / ${esc(m.format(m.limit))}`;
      const fillClass =
        m.stateLevel === "danger"
          ? "cf-progress-fill danger"
          : m.stateLevel === "warn"
            ? "cf-progress-fill warn"
            : "cf-progress-fill";
      const subText = m.unlimited
        ? "Unlimited on this plan"
        : m.stateLevel === "danger"
          ? "Limit reached (100%)"
          : m.stateLevel === "warn"
            ? `Approaching limit (${m.pct}%)`
            : `${m.pct}% used`;
      return `
        <div class="cf-meter-card">
          <div class="cf-meter-head">
            <span class="cf-meter-label">${esc(m.label)}</span>
            <span class="cf-meter-val">${valueText}</span>
          </div>
          <div class="cf-progress" role="progressbar" aria-label="${esc(m.label)} usage" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${m.pct}">
            <div class="${fillClass}" style="width: ${m.pct}%"></div>
          </div>
          <div class="cf-meter-sub">${esc(subText)}</div>
        </div>
      `;
    })
    .join("");

  const reached = metrics.filter((m) => m.stateLevel === "danger");
  const warned = metrics.filter((m) => m.stateLevel === "warn");

  if (reached.length > 0) {
    const labels = reached.map((m) => `${m.label.toLowerCase()} (${m.format(m.used)}/${m.format(m.limit)})`).join(", ");
    setBanner(
      limitBanner,
      "error",
      `<div><strong>${esc(planName)}-tier limit reached:</strong> You have reached 100% on ${esc(labels)}. Existing boards and stories remain readable, and nothing is deleted. Free up capacity or upgrade when paid plans launch.</div>`
    );
  } else if (warned.length > 0) {
    const labels = warned.map((m) => `${m.label.toLowerCase()} (${m.pct}%)`).join(", ");
    setBanner(
      limitBanner,
      "warning",
      `<div><strong>80% ${esc(planName)}-tier usage alert:</strong> Approaching capacity for ${esc(labels)}.</div>`
    );
  } else {
    clearBanner(limitBanner);
  }
}

/** Who can manage people (server checks the same rule on every write). */
export function canManagePeople(role) {
  const r = String(role || "").toLowerCase();
  return r === "owner" || r === "admin";
}

/** Editors see the list read only. Contributors and Viewers do not see it (design CV6or). */
export function canSeePeople(role) {
  const r = String(role || "").toLowerCase();
  return canManagePeople(r) || r === "editor";
}

export function initialsFor(name) {
  const parts = String(name || "").replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] || "?").slice(0, 2);
  return letters.toUpperCase();
}

function avatarTone(key) {
  let h = 0;
  for (const ch of String(key || "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `mem-av-${h % 5}`;
}

export function relativeDays(iso, now = Date.now()) {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const days = Math.round((now - t) / 86400000);
  const abs = Math.abs(days);
  if (abs === 0) return "today";
  if (abs === 1) return days > 0 ? "yesterday" : "tomorrow";
  return days > 0 ? `${abs} days ago` : `in ${abs} days`;
}

/** What a role gains or keeps out of, for the change-role sheet. */
export const ROLE_CHANGES = {
  admin: [
    ["+", "Can edit, approve, archive and delete any story"],
    ["+", "Can invite people and manage boards"],
    ["+", "Sees the review queue"],
    ["-", "Still cannot delete the workspace or change billing"],
  ],
  editor: [
    ["+", "Can edit, approve and archive any story"],
    ["+", "Can make invite links for boards"],
    ["-", "Cannot invite people to the workspace or change roles"],
  ],
  contributor: [
    ["+", "Can see private boards"],
    ["+", "Can send stories for review"],
    ["-", "Cannot publish or edit other people's stories"],
  ],
  viewer: [
    ["+", "Can read approved stories"],
    ["-", "Cannot send stories or change anything"],
  ],
};

function isSelfMember(m) {
  return Boolean(
    (state.currentUserId && m.user_id === state.currentUserId) ||
      (state.currentUserEmail && m.email?.toLowerCase() === state.currentUserEmail.toLowerCase())
  );
}

function firstName(m) {
  const n = String(m?.display_name || m?.email || "them").trim();
  return n.includes("@") ? n.split("@")[0] : n.split(/\s+/)[0];
}

function renderMembersSection() {
  const ws = getActiveWorkspace();
  const tbody = document.getElementById("membersTableBody");
  const inviteCard = document.getElementById("memberInviteCard");
  const inviteRoleSelect = document.getElementById("inviteRole");
  const inviteSubmitBtn = document.getElementById("inviteSubmitBtn");
  const inviteEmailInput = document.getElementById("inviteEmail");
  const noteEl = document.getElementById("invitePermissionNote");
  const readOnlyNote = document.getElementById("membersReadOnlyNote");
  const heading = document.getElementById("membersHeading");
  if (!ws || !tbody || !inviteRoleSelect || !inviteSubmitBtn || !inviteEmailInput || !noteEl) {
    return;
  }

  const actorRole = String(ws.my_role || "viewer").toLowerCase();
  const manager = canManagePeople(actorRole);
  const assignable = buildAssignableRoles(actorRole);
  const metrics = computeUsageMetrics(ws);
  const seatMetric = metrics.find((m) => m.key === "seats");
  const seatsFull = Boolean(seatMetric && !seatMetric.unlimited && seatMetric.used >= seatMetric.limit);
  const members = Array.isArray(ws.members) ? ws.members : [];

  if (heading) {
    const n = members.length;
    heading.textContent = `${n} ${n === 1 ? "person" : "people"} in ${ws.name || "this workspace"}`;
  }
  if (inviteCard) inviteCard.hidden = !manager;
  if (readOnlyNote) readOnlyNote.hidden = manager;

  const prevRole = inviteRoleSelect.value;
  inviteRoleSelect.innerHTML = assignable
    .map((r) => `<option value="${esc(r)}">${esc(roleLabel(r))}</option>`)
    .join("");
  inviteRoleSelect.value = assignable.includes(prevRole) ? prevRole : (assignable.includes("contributor") ? "contributor" : assignable[0] || "");

  const canInvite = manager && !seatsFull;
  inviteEmailInput.disabled = !canInvite;
  inviteRoleSelect.disabled = !canInvite;
  inviteSubmitBtn.disabled = !canInvite;
  if (manager && seatsFull) {
    noteEl.textContent = `All ${seatMetric.limit} seats on the ${planLabel(ws.plan_key)} plan are in use. Remove someone or cancel an invite to free a seat.`;
    noteEl.hidden = false;
  } else {
    noteEl.hidden = true;
    noteEl.textContent = "";
  }

  if (members.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4">No one here yet. Invite someone to get started.</td></tr>`;
    return;
  }

  tbody.innerHTML = members
    .map((m) => {
      const isSelf = isSelfMember(m);
      const memberName = m.display_name || m.email || "Workspace member";
      const canManage = manager && canManageTargetMember(actorRole, m.role, isSelf);
      const joined = m.created_at ? `Joined ${formatShortDate(m.created_at)}` : "";
      const pillClass = m.role === "owner" ? "mem-role-pill" : "mem-role-pill soft";
      const roleCell = canManage
        ? `<select class="ws-inline-select mem-role-select" data-role-select="${esc(m.user_id)}" aria-label="Role for ${esc(memberName)}">
            ${assignable
              .map((r) => `<option value="${esc(r)}"${r === m.role ? " selected" : ""}>${esc(roleLabel(r))}</option>`)
              .join("")}
          </select><span class="mem-role-text mem-role-phone">${esc(roleLabel(m.role))}</span>`
        : `<span class="${pillClass}">${esc(roleLabel(m.role))}</span>`;

      const actions = [];
      if (canManage) {
        actions.push(
          `<button type="button" class="mem-link danger" data-remove-member="${esc(m.user_id)}" aria-label="Remove ${esc(memberName)}">Remove</button>`,
          `<button type="button" class="mem-kebab" data-member-menu="${esc(m.user_id)}" aria-label="Options for ${esc(memberName)}">&#8942;</button>`
        );
      }
      if (actorRole === "owner" && !isSelf && m.role !== "owner") {
        actions.unshift(
          `<button type="button" class="mem-link" data-transfer-owner="${esc(m.user_id)}" aria-label="Make ${esc(memberName)} the Owner">Make owner</button>`
        );
      }

      return `
        <tr data-member-row="${esc(m.user_id)}">
          <th scope="row">
            <div class="mem-person">
              <span class="mem-avatar ${avatarTone(m.user_id || m.email)}" aria-hidden="true">${esc(initialsFor(memberName))}</span>
              <div>
                <div class="mem-name">${esc(memberName)}${isSelf ? ' <span class="mem-you">(you)</span>' : ""}</div>
                <div class="mem-email">${esc(m.email || "")}</div>
                <div class="mem-meta mem-meta-phone">${esc(joined)}</div>
              </div>
            </div>
          </th>
          <td>${roleCell}</td>
          <td class="mem-col-joined mem-meta">${esc(m.created_at ? formatShortDate(m.created_at) : "")}</td>
          <td class="mem-actions">${actions.join("")}</td>
        </tr>
      `;
    })
    .join("");
}

function renderBoardsSection() {
  const ws = getActiveWorkspace();
  const listEl = document.getElementById("boardsList");
  const summaryEl = document.getElementById("boardsSummaryText");
  const actionsEl = document.getElementById("boardsHeadActions");
  const usageSection = document.getElementById("usageSection");
  const membersSection = document.getElementById("membersSection");
  if (!ws || !listEl || !summaryEl || !actionsEl) return;

  const actorRole = String(ws.my_role || "viewer").toLowerCase();
  const isOwnerOrAdmin = actorRole === "owner" || actorRole === "admin";
  const isContributorOrEditor = actorRole === "contributor" || actorRole === "editor";

  if (usageSection) usageSection.hidden = !isOwnerOrAdmin;
  if (membersSection) membersSection.hidden = !canSeePeople(actorRole);

  const boards = Array.isArray(ws.boards) ? ws.boards : [];
  const pendingTotal = Number(ws.pendingReviewCount ?? boards.reduce((s, b) => s + Number(b.pending_review_count || 0), 0));

  const metrics = computeUsageMetrics(ws);
  const boardMetric = metrics.find((m) => m.key === "boards");
  const atBoardLimit = Boolean(boardMetric && !boardMetric.unlimited && boardMetric.used >= boardMetric.limit);

  if (isOwnerOrAdmin) {
    summaryEl.textContent = pendingTotal > 0
      ? `${boards.length} board${boards.length === 1 ? "" : "s"} · ${pendingTotal} ${pendingTotal === 1 ? "story" : "stories"} waiting for review.`
      : `${boards.length} board${boards.length === 1 ? "" : "s"} · Review queue is clear.`;
    actionsEl.innerHTML = atBoardLimit
      ? `<button type="button" class="btn-ghost" disabled title="Paid plans with more boards are coming after the beta">Upgrade to add more</button>`
      : `<a class="btn-primary" href="/create.html">New board</a>`;
  } else if (isContributorOrEditor) {
    summaryEl.textContent = "Boards you can view and submit stories to.";
    actionsEl.innerHTML = "";
  } else {
    summaryEl.textContent = "Read-only boards in this workspace.";
    actionsEl.innerHTML = "";
  }

  if (boards.length === 0) {
    const emptyMsg = isOwnerOrAdmin
      ? "No boards in this workspace yet. Create your first board to start collecting stories."
      : "No boards are available in this workspace yet.";
    listEl.innerHTML = `<p class="hint" style="margin:0;">${esc(emptyMsg)}</p>`;
    return;
  }

  listEl.innerHTML = boards
    .map((b) => {
      const pending = Number(b.pending_review_count || 0);
      const published = Number(b.published_count || 0);
      const boardUrl = `/b/${encodeURIComponent(b.slug)}`;
      const adminUrl = `/b/${encodeURIComponent(b.slug)}/admin`;
      const submitUrl = `/submit.html?slug=${encodeURIComponent(b.slug)}`;
      const btns = [`<a class="btn-ghost btn-sm" href="${boardUrl}">View board</a>`];
      if (isOwnerOrAdmin) {
        btns.push(`<a class="btn-primary btn-sm" href="${adminUrl}">Review &amp; settings${pending > 0 ? ` (${pending})` : ""}</a>`);
      } else if (isContributorOrEditor) {
        btns.push(`<a class="btn-primary btn-sm" href="${submitUrl}">Add story</a>`);
      }
      return `
        <div class="cf-card" style="padding:14px 16px;margin-bottom:10px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div>
            <strong>${esc(b.title || b.slug)}</strong>
            <div class="hint">${esc(b.visibility || "unlisted")} · ${esc(b.status || "active")} · ${published} published${isOwnerOrAdmin ? ` · ${pending} in review` : ""}</div>
          </div>
          <div class="cf-actions-row" style="margin-top:0;">${btns.join("")}</div>
        </div>
      `;
    })
    .join("");

  if (actorRole === "viewer") {
    const ownersAdmins = (ws.members || [])
      .filter((m) => m.role === "owner" || m.role === "admin")
      .map((m) => m.display_name || m.email)
      .filter(Boolean);
    const contactText = ownersAdmins.length
      ? `Ask ${ownersAdmins.join(" or ")} to upgrade your role to Contributor.`
      : "Ask a workspace Owner or Admin to upgrade your role to Contributor.";
    listEl.insertAdjacentHTML(
      "beforeend",
      `<div class="alert-banner info" style="margin-top:12px;margin-bottom:0;"><div><strong>Want to add stories?</strong> You currently have read-only Viewer access. ${esc(contactText)}</div></div>`
    );
  }
}

function renderMyStoriesSection() {
  const ws = getActiveWorkspace();
  const section = document.getElementById("myStoriesSection");
  const listEl = document.getElementById("myStoriesList");
  if (!ws || !section || !listEl) return;

  const actorRole = String(ws.my_role || "viewer").toLowerCase();
  const showStories = actorRole === "contributor" || actorRole === "editor";
  section.hidden = !showStories;
  if (!showStories) return;

  const stories = Array.isArray(ws.myStories) ? ws.myStories : [];
  if (stories.length === 0) {
    listEl.innerHTML = `<p class="hint" style="margin:0;">You have not submitted any stories in this workspace yet.</p>`;
    return;
  }

  listEl.innerHTML = stories
    .map(
      (s) => `
      <div class="cf-card" style="padding:12px 14px;margin-bottom:8px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
        <div>
          <div style="font-weight:600;">${esc(s.quote || "Untitled story")}</div>
          <div class="hint">${esc(s.board_title || s.board_slug || "")} · ${esc(formatShortDate(s.created_at))}</div>
        </div>
        <div>${statusTagHtml(s.status)}</div>
      </div>
    `
    )
    .join("");
}

function renderPendingInvites() {
  const ws = getActiveWorkspace();
  const wrap = document.getElementById("pendingInvitesWrap");
  const listEl = document.getElementById("pendingInvitesList");
  const headingEl = document.getElementById("pendingInvitesHeading");
  if (!ws || !wrap || !listEl) return;

  const canManage = canManagePeople(ws.my_role);
  if (canManage && ws.pendingInvites === null) {
    wrap.hidden = false;
    listEl.innerHTML = `<p class="hint" role="alert" style="padding: 12px 20px; margin: 0;">We could not load pending invites. Use Refresh to try again.</p>`;
    return;
  }
  const invites = Array.isArray(ws.pendingInvites) ? ws.pendingInvites : [];
  wrap.hidden = !canManage || invites.length === 0;
  if (wrap.hidden) return;
  if (headingEl) headingEl.textContent = `Pending invites (${invites.length})`;

  const now = Date.now();
  listEl.innerHTML = invites
    .map((inv) => {
      const expired = new Date(inv.expires_at).getTime() <= now;
      const when = expired
        ? `Expired ${relativeDays(inv.expires_at, now)}`
        : `Sent ${relativeDays(inv.created_at, now)}`;
      return `
      <div class="mem-invite-row" data-invite-row="${esc(inv.id)}">
        <span class="mem-invite-email">${esc(inv.email)}</span>
        <span class="mem-role-pill soft">${esc(roleLabel(inv.role))}</span>
        <span class="mem-invite-when${expired ? " expired" : ""}">${esc(when)}</span>
        <span>
          <button type="button" class="mem-link" data-resend-invite="${esc(inv.id)}">Resend</button>
          <button type="button" class="mem-link" data-copy-invite="${esc(inv.id)}">Copy link</button>
          <button type="button" class="mem-link danger" data-revoke-invite="${esc(inv.id)}">Revoke</button>
        </span>
      </div>`;
    })
    .join("");
}

function renderProfileSettings() {
  const el = document.getElementById("profileSummary");
  if (!el) return;
  const name = state.currentUserName || "Signed-in member";
  const email = state.currentUserEmail || "";
  el.textContent = email ? `Signed in as ${name} (${email}).` : `Signed in as ${name}.`;
}

function renderAll() {
  renderWorkspaceSwitcher();
  renderUsageAndLimitBanner();
  renderBoardsSection();
  renderMyStoriesSection();
  renderMembersSection();
  renderPendingInvites();
  renderProfileSettings();
}

function openConfirmDialog({ title, body, proceedLabel = "Confirm", danger = true, showStoryChoice = false, onConfirm }) {
  const dialog = document.getElementById("confirmActionDialog");
  const titleEl = document.getElementById("confirmDialogTitle");
  const bodyEl = document.getElementById("confirmDialogBody");
  const proceedBtn = document.getElementById("confirmProceedBtn");
  const storyChoiceWrap = document.getElementById("removeStoryChoiceWrap");
  if (!dialog || !titleEl || !bodyEl || !proceedBtn) return;

  titleEl.textContent = title;
  bodyEl.textContent = body;
  proceedBtn.textContent = proceedLabel;
  proceedBtn.className = danger ? "btn-danger" : "btn-primary";
  if (storyChoiceWrap) {
    storyChoiceWrap.hidden = !showStoryChoice;
    const defaultRadio = storyChoiceWrap.querySelector('input[value="keep"]');
    if (defaultRadio) defaultRadio.checked = true;
  }
  state.pendingConfirm = onConfirm;
  dialog.showModal();
}

/**
 * Demo workspaces are sample content. They must never show to a signed-in
 * user (signed-in pages use real data and empty states only).
 */
export function canEnterDemoMode(session) {
  return !session;
}

/** Loads pending invites. Throws on failure so callers can show an error. */
async function loadPendingInvites(workspaceId) {
  const invRes = await apiFetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/invites`);
  return Array.isArray(invRes?.invites) ? invRes.invites : [];
}

function showInvitesLoadError(err) {
  setBanner(
    document.getElementById("workspaceBanner"),
    "error",
    `<div><strong>Could not load pending invites:</strong> ${esc(err?.message || "Please try again.")}</div>`
  );
}

function enterDemoMode(noticeHtml) {
  if (!canEnterDemoMode(getSession())) return;
  state.demoMode = true;
  state.workspaces = JSON.parse(JSON.stringify(DEMO_WORKSPACES));
  const saved = getPreferredWorkspaceKey();
  const matched = state.workspaces.find((w) => w.id === saved || w.slug === saved) || state.workspaces[0];
  persistActiveWorkspace(matched);

  document.getElementById("authPrompt").hidden = true;
  document.getElementById("workspaceShell").hidden = false;
  document.getElementById("refreshWorkspaceBtn").hidden = false;
  document.getElementById("newWorkspaceBtn").hidden = false;

  if (noticeHtml) {
    setBanner(document.getElementById("workspaceBanner"), "info", noticeHtml);
  }
  renderAll();
}

function getPreferredWorkspaceKey() {
  const params = new URLSearchParams(window.location.search || "");
  const fromQuery = (params.get("w") || "").trim();
  if (fromQuery) return fromQuery;
  try {
    return (localStorage.getItem(ACTIVE_WORKSPACE_KEY) || "").trim();
  } catch {
    return "";
  }
}

async function loadWorkspaces() {
  const banner = document.getElementById("workspaceBanner");
  const stateEl = document.getElementById("workspaceState");
  clearBanner(banner);
  if (stateEl && document.getElementById("workspaceShell").hidden) {
    renderSkeleton({ kind: "list", count: 3, label: "Loading your workspaces", container: stateEl });
  }

  try {
    const listData = await apiFetch("/api/workspaces");
    const items = Array.isArray(listData?.workspaces) ? listData.workspaces : [];
    if (items.length === 0) {
      state.workspaces = [];
      document.getElementById("workspaceShell").hidden = true;
      if (stateEl) {
        renderEmpty({
          icon: "pin",
          title: "No workspaces yet",
          body: "Create your first workspace to start boards and invite people.",
          actionLabel: "New workspace",
          onAction: () => document.getElementById("newWorkspaceBtn")?.click(),
          container: stateEl,
        });
      }
      document.getElementById("newWorkspaceBtn").hidden = false;
      return;
    }

    const preferred = getPreferredWorkspaceKey();
    const initial = items.find((w) => w.id === preferred || w.slug === preferred) || items[0];
    const detail = await apiFetch(`/api/workspaces/${encodeURIComponent(initial.id)}`);
    let pendingInvites = [];
    let invitesError = null;
    if (initial.my_role === "owner" || initial.my_role === "admin") {
      try {
        pendingInvites = await loadPendingInvites(initial.id);
      } catch (invErr) {
        pendingInvites = null;
        invitesError = invErr;
      }
    }
    const merged = items.map((item) => (item.id === initial.id ? { ...item, ...detail.workspace, ...detail, pendingInvites } : item));
    state.workspaces = merged;
    persistActiveWorkspace(initial);

    document.getElementById("authPrompt").hidden = true;
    if (stateEl) {
      stateEl.hidden = true;
      stateEl.replaceChildren();
    }
    document.getElementById("workspaceShell").hidden = false;
    document.getElementById("refreshWorkspaceBtn").hidden = false;
    document.getElementById("newWorkspaceBtn").hidden = false;
    renderAll();
    if (invitesError) showInvitesLoadError(invitesError);
  } catch (err) {
    if (stateEl) {
      stateEl.hidden = true;
      stateEl.replaceChildren();
    }
    if (err?.status === 401) {
      document.getElementById("authPrompt").hidden = false;
      return;
    }
    document.getElementById("workspaceShell").hidden = true;
    renderLoadError(err, { container: document.getElementById("main-content"), homeHref: "/index.html", homeLabel: "Go home" });
  }
}

async function switchWorkspace(workspaceId) {
  const target = state.workspaces.find((w) => w.id === workspaceId);
  if (!target) return;
  persistActiveWorkspace(target);

  if (!state.demoMode) {
    try {
      const detail = await apiFetch(`/api/workspaces/${encodeURIComponent(target.id)}`);
      let pendingInvites = [];
      let invitesError = null;
      if (target.my_role === "owner" || target.my_role === "admin") {
        try {
          pendingInvites = await loadPendingInvites(target.id);
        } catch (invErr) {
          pendingInvites = null;
          invitesError = invErr;
        }
      }
      const idx = state.workspaces.findIndex((w) => w.id === target.id);
      if (idx >= 0) {
        state.workspaces[idx] = { ...state.workspaces[idx], ...detail.workspace, ...detail, pendingInvites };
      }
      if (invitesError) showInvitesLoadError(invitesError);
    } catch (err) {
      setBanner(
        document.getElementById("workspaceBanner"),
        "error",
        `<div><strong>Could not refresh workspace:</strong> ${esc(err.message)}</div>`
      );
    }
  }
  renderAll();
}

async function handleInviteSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const emailEl = document.getElementById("inviteEmail");
  const roleEl = document.getElementById("inviteRole");
  const banner = document.getElementById("workspaceBanner");
  const ws = getActiveWorkspace();
  if (!ws || !emailEl || !roleEl) return;

  if (!form.reportValidity()) {
    emailEl.focus();
    return;
  }

  const email = emailEl.value.trim();
  const role = roleEl.value;
  if (!buildAssignableRoles(ws.my_role).includes(role)) {
    setBanner(banner, "error", "<div>You do not have permission to assign that role.</div>");
    return;
  }

  if (state.demoMode) {
    const exists = (ws.members || []).some((m) => m.email.toLowerCase() === email.toLowerCase());
    if (exists) {
      setBanner(banner, "warning", `<div><strong>Already a member:</strong> ${esc(email)} is already in ${esc(ws.name)}.</div>`);
      return;
    }
    ws.members.push({
      user_id: `demo-${Date.now()}`,
      display_name: email.split("@")[0],
      email,
      role,
      status: "invited",
      created_at: new Date().toISOString(),
    });
    ws.usage.seats = ws.members.length;
    form.reset();
    setBanner(banner, "success", `<div><strong>Invite added (preview):</strong> ${esc(email)} as ${esc(roleLabel(role))}.</div>`);
    renderAll();
    return;
  }

  const btn = document.getElementById("inviteSubmitBtn");
  if (btn) btn.disabled = true;
  try {
    const res = await apiFetch(`/api/workspaces/${encodeURIComponent(ws.id)}/invites`, {
      method: "POST",
      body: { email, role },
    });
    form.reset();
    state.lastInviteLinks = { ...(state.lastInviteLinks || {}), [res?.invite?.id]: res?.acceptUrl };
    showToast({ type: "success", message: `Invite sent to ${email} as ${roleLabel(role)}.` });
    await switchWorkspace(ws.id);
  } catch (err) {
    showToast({ type: "error", message: `We could not send that invite. ${err.message}` });
  } finally {
    if (btn) btn.disabled = false;
    renderMembersSection();
  }
}

async function handleRoleChange(userId, newRole) {
  const ws = getActiveWorkspace();
  const banner = document.getElementById("workspaceBanner");
  if (!ws) return;

  if (state.demoMode) {
    const member = ws.members.find((m) => m.user_id === userId);
    if (member) {
      member.role = newRole;
      setBanner(
        banner,
        "success",
        `<div><strong>Role updated (preview):</strong> ${esc(member.display_name || member.email)} is now ${esc(roleLabel(newRole))}.</div>`
      );
      renderAll();
    }
    return;
  }

  try {
    await apiFetch(`/api/workspaces/${encodeURIComponent(ws.id)}/members/${encodeURIComponent(userId)}`, {
      method: "PATCH",
      body: { role: newRole },
    });
    showToast({ type: "success", message: `Role changed to ${roleLabel(newRole)}.` });
    await switchWorkspace(ws.id);
  } catch (err) {
    showToast({ type: "error", message: `We could not change that role. ${err.message}` });
    renderMembersSection();
  }
}

async function handleRemoveMember(userId, storyAction = "keep") {
  const ws = getActiveWorkspace();
  const banner = document.getElementById("workspaceBanner");
  if (!ws) return;

  if (state.demoMode) {
    ws.members = ws.members.filter((m) => m.user_id !== userId);
    ws.usage.seats = ws.members.length;
    setBanner(banner, "success", "<div><strong>Member removed (preview).</strong></div>");
    renderAll();
    return;
  }

  try {
    await apiFetch(`/api/workspaces/${encodeURIComponent(ws.id)}/members/${encodeURIComponent(userId)}?storyAction=${encodeURIComponent(storyAction)}`, {
      method: "DELETE",
    });
    showToast({ type: "success", message: "Removed from the workspace." });
    await switchWorkspace(ws.id);
  } catch (err) {
    showToast({ type: "error", message: `We could not remove them. ${err.message}` });
  }
}

async function openChangeRoleSheet(member, preselect = "") {
  const ws = getActiveWorkspace();
  if (!ws) return;
  const assignable = buildAssignableRoles(ws.my_role).filter((r) => r !== member.role);
  if (!assignable.length) return;
  const name = firstName(member);
  let target = assignable.includes(preselect) ? preselect : assignable[0];

  const wrap = document.createElement("div");
  wrap.innerHTML = `
    <div class="mem-fromto">
      <div class="field"><label>From</label><input type="text" readonly value="${esc(roleLabel(member.role))}" aria-label="Current role" /></div>
      <span class="mem-arrow" aria-hidden="true">&rarr;</span>
      <div class="field"><label for="memRoleTo">To</label><select id="memRoleTo">${assignable
        .map((r) => `<option value="${esc(r)}"${r === target ? " selected" : ""}>${esc(roleLabel(r))}</option>`)
        .join("")}</select></div>
    </div>
    <div class="mem-change-box"><strong>What changes for ${esc(name)}</strong><ul class="mem-change-list" data-change-list></ul></div>
    <p class="mem-note">${esc(name)} gets an email about the change. It is logged in the audit log. Admins can't make someone Owner or change another Admin.</p>`;
  const list = wrap.querySelector("[data-change-list]");
  const select = wrap.querySelector("#memRoleTo");
  let confirmBtn = null;
  const paint = () => {
    list.innerHTML = (ROLE_CHANGES[target] || [])
      .map(([sign, text]) => `<li class="${sign === "-" ? "minus" : ""}">${esc(text)}</li>`)
      .join("");
    if (confirmBtn) confirmBtn.textContent = `Make ${name} ${/^[aeiou]/i.test(roleLabel(target)) ? "an" : "a"} ${roleLabel(target)}`;
  };
  select.addEventListener("change", () => { target = select.value; paint(); });
  paint();

  const pending = openDialog({
    title: `Change ${name}'s role`,
    contentNode: wrap,
    variant: "confirm",
    actions: [
      { label: "Cancel", value: "cancel", variant: "ghost" },
      { label: "Confirm", value: "confirm", variant: "primary" },
    ],
  });
  confirmBtn = [...document.querySelectorAll("dialog.cf-dialog .cf-dialog-foot .btn-primary")].pop() || null;
  paint();
  if ((await pending) === "confirm") await handleRoleChange(member.user_id, target);
  else renderMembersSection();
}

async function openRemoveSheet(member) {
  const ws = getActiveWorkspace();
  if (!ws) return;
  const name = firstName(member);
  const wrap = document.createElement("div");
  wrap.innerHTML = `
    <fieldset style="border:0;padding:0;margin:12px 0 0;">
      <legend class="sr-only">What happens to ${esc(name)}'s stories</legend>
      <label class="mem-choice"><input type="radio" name="memStoryAction" value="keep" checked />
        <span><strong>Keep the stories, credit stays with ${esc(name)}</strong><small>Recommended. Stories stay live.</small></span></label>
      <label class="mem-choice"><input type="radio" name="memStoryAction" value="archive" />
        <span><strong>Archive their stories</strong><small>Hidden from boards and the map, and you can bring them back later.</small></span></label>
    </fieldset>`;
  const result = await openDialog({
    title: `Remove ${name} from this workspace?`,
    body: `${name} will lose access straight away, including every private board here. Choose what happens to the stories they pinned.`,
    contentNode: wrap,
    variant: "confirm",
    actions: [
      { label: "Cancel", value: "cancel", variant: "ghost", autofocus: true },
      {
        label: `Remove ${name}`,
        variant: "danger",
        onClick: (dlg) => dlg.close(wrap.querySelector('input[name="memStoryAction"]:checked')?.value || "keep"),
      },
    ],
  });
  if (result === "keep" || result === "archive") await handleRemoveMember(member.user_id, result);
}

async function handleTransferOwnership(userId) {
  const ws = getActiveWorkspace();
  const banner = document.getElementById("workspaceBanner");
  if (!ws) return;

  if (state.demoMode) {
    ws.members.forEach((m) => {
      if (m.role === "owner") m.role = "admin";
      if (m.user_id === userId) m.role = "owner";
    });
    ws.my_role = "admin";
    setBanner(banner, "success", "<div><strong>Ownership transferred (preview):</strong> Your role is now Admin.</div>");
    renderAll();
    return;
  }

  try {
    await apiFetch(`/api/workspaces/${encodeURIComponent(ws.id)}/transfer`, {
      method: "POST",
      body: { targetUserId: userId },
    });
    setBanner(banner, "success", "<div><strong>Ownership transferred.</strong></div>");
    await switchWorkspace(ws.id);
  } catch (err) {
    setBanner(banner, "error", `<div><strong>Transfer failed:</strong> ${esc(err.message)}</div>`);
  }
}

async function handleCreateWorkspace(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const nameInput = document.getElementById("newWorkspaceName");
  const slugInput = document.getElementById("newWorkspaceSlug");
  const dialog = document.getElementById("createWorkspaceDialog");
  const banner = document.getElementById("workspaceBanner");
  if (!form.reportValidity()) {
    nameInput?.focus();
    return;
  }

  const name = nameInput.value.trim();
  const slug = slugInput.value.trim();

  if (state.demoMode) {
    const id = `ws-demo-${Date.now()}`;
    const generatedSlug =
      slug ||
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40) ||
      id;
    const newWs = {
      id,
      slug: generatedSlug,
      name,
      plan_key: "free",
      status: "active",
      my_role: "owner",
      limits: { ...FREE_TIER_LIMITS },
      usage: { boards: 0, seats: 1, stories: 0, media: 0, storage_bytes: 0, invite_links: 0 },
      members: [
        {
          user_id: "demo-owner-new",
          display_name: "Maya Lin",
          email: state.currentUserEmail || "maya@harborview.example",
          role: "owner",
          status: "active",
          created_at: new Date().toISOString(),
        },
      ],
    };
    state.workspaces.push(newWs);
    persistActiveWorkspace(newWs);
    form.reset();
    dialog?.close();
    setBanner(banner, "success", `<div><strong>Workspace created (preview):</strong> ${esc(name)} on the Free plan.</div>`);
    renderAll();
    return;
  }

  try {
    const created = await apiFetch("/api/workspaces", {
      method: "POST",
      body: { name, ...(slug ? { slug } : {}) },
    });
    form.reset();
    dialog?.close();
    if (created?.workspace?.id) persistActiveWorkspace(created.workspace);
    setBanner(banner, "success", `<div><strong>Workspace created:</strong> ${esc(name)}.</div>`);
    await loadWorkspaces();
  } catch (err) {
    setBanner(banner, "error", `<div><strong>Unable to create workspace:</strong> ${esc(err.message)}</div>`);
  }
}

function bindEvents() {
  document.getElementById("workspaceSelect")?.addEventListener("change", (e) => {
    switchWorkspace(e.target.value);
  });

  document.getElementById("refreshWorkspaceBtn")?.addEventListener("click", () => {
    if (state.demoMode) renderAll();
    else loadWorkspaces();
  });

  document.getElementById("previewDemoBtn")?.addEventListener("click", () => {
    enterDemoMode(
      "<div><strong>Preview mode:</strong> Exploring sample workspaces on the Free plan. Switch workspaces to see 80% warning and 100% limit states.</div>"
    );
  });

  document.getElementById("newWorkspaceBtn")?.addEventListener("click", () => {
    document.getElementById("createWorkspaceDialog")?.showModal();
  });

  document.getElementById("cancelCreateWorkspaceBtn")?.addEventListener("click", () => {
    document.getElementById("createWorkspaceDialog")?.close();
  });

  document.getElementById("createWorkspaceForm")?.addEventListener("submit", handleCreateWorkspace);
  document.getElementById("inviteMemberForm")?.addEventListener("submit", handleInviteSubmit);

  document.getElementById("membersTableBody")?.addEventListener("change", async (e) => {
    const select = e.target.closest("[data-role-select]");
    if (!select) return;
    const userId = select.dataset.roleSelect;
    const ws = getActiveWorkspace();
    const member = ws?.members?.find((m) => m.user_id === userId);
    const chosen = select.value;
    if (member) select.value = member.role;
    if (member && chosen !== member.role) await openChangeRoleSheet(member, chosen);
  });

  document.getElementById("membersTableBody")?.addEventListener("click", async (e) => {
    const ws = getActiveWorkspace();
    const findMember = (id) => ws?.members?.find((m) => m.user_id === id);

    const removeBtn = e.target.closest("[data-remove-member]");
    if (removeBtn) {
      const member = findMember(removeBtn.dataset.removeMember);
      if (member) await openRemoveSheet(member);
      return;
    }

    const menuBtn = e.target.closest("[data-member-menu]");
    if (menuBtn) {
      const member = findMember(menuBtn.dataset.memberMenu);
      if (!member) return;
      const choice = await openDialog({
        title: member.display_name || member.email || "Member",
        body: `${member.email || ""} · ${roleLabel(member.role)}`,
        actions: [
          { label: "Change role", value: "role", variant: "primary" },
          { label: "Remove", value: "remove", variant: "danger" },
        ],
      });
      if (choice === "role") await openChangeRoleSheet(member);
      if (choice === "remove") await openRemoveSheet(member);
      return;
    }

    const transferBtn = e.target.closest("[data-transfer-owner]");
    if (transferBtn) {
      const userId = transferBtn.dataset.transferOwner;
      const member = findMember(userId);
      const label = member?.display_name || member?.email || "this person";
      const ok = await confirmDialog({
        title: "Hand over this workspace?",
        body: `${label} becomes the Owner of ${ws?.name || "this workspace"}. You become an Admin.`,
        confirmLabel: "Make them Owner",
      });
      if (ok) await handleTransferOwnership(userId);
    }
  });

  document.getElementById("confirmCancelBtn")?.addEventListener("click", () => {
    state.pendingConfirm = null;
    document.getElementById("confirmActionDialog")?.close();
  });

  document.getElementById("confirmProceedBtn")?.addEventListener("click", async () => {
    const fn = state.pendingConfirm;
    state.pendingConfirm = null;
    document.getElementById("confirmActionDialog")?.close();
    if (typeof fn === "function") await fn();
  });

  document.getElementById("pendingInvitesList")?.addEventListener("click", async (e) => {
    const ws = getActiveWorkspace();
    if (!ws) return;
    const base = `/api/workspaces/${encodeURIComponent(ws.id)}/invites`;
    const btn = e.target.closest("[data-resend-invite],[data-copy-invite],[data-revoke-invite]");
    if (!btn) return;
    const inviteId = btn.dataset.resendInvite || btn.dataset.copyInvite || btn.dataset.revokeInvite;
    const invite = (ws.pendingInvites || []).find((i) => i.id === inviteId);
    const email = invite?.email || "them";

    if (btn.dataset.resendInvite) {
      btn.disabled = true;
      try {
        await apiFetch(`${base}/${encodeURIComponent(inviteId)}/resend`, { method: "POST" });
        showToast({ type: "success", message: `Invite sent again to ${email}. It now expires in 7 days.` });
        await switchWorkspace(ws.id);
      } catch (err) {
        showToast({ type: "error", message: `We could not resend that invite. ${err.message}` });
        btn.disabled = false;
      }
      return;
    }

    if (btn.dataset.copyInvite) {
      btn.disabled = true;
      try {
        let url = state.lastInviteLinks?.[inviteId];
        if (!url) {
          const ok = await confirmDialog({
            title: "Make a new invite link?",
            body: `For safety we only keep a scrambled copy of each link. Copying makes a fresh link for ${email}, and any older link stops working.`,
            confirmLabel: "Make and copy link",
          });
          if (!ok) return;
          const res = await apiFetch(`${base}/${encodeURIComponent(inviteId)}/link`, { method: "POST" });
          url = res?.acceptUrl;
          state.lastInviteLinks = { ...(state.lastInviteLinks || {}), [inviteId]: url };
        }
        await navigator.clipboard.writeText(url);
        showToast({ type: "success", message: "Invite link copied. Only share it with the person it is for." });
      } catch (err) {
        showToast({ type: "error", message: `We could not copy the link. ${err?.message || ""}`.trim() });
      } finally {
        btn.disabled = false;
      }
      return;
    }

    const ok = await confirmDialog({
      title: `Revoke the invite for ${email}?`,
      body: "Their link stops working straight away. You can invite them again later.",
      confirmLabel: "Revoke invite",
      danger: true,
    });
    if (!ok) return;
    btn.disabled = true;
    try {
      await apiFetch(`${base}/${encodeURIComponent(inviteId)}`, { method: "DELETE" });
      showToast({ type: "success", message: `Invite for ${email} revoked.` });
      await switchWorkspace(ws.id);
    } catch (err) {
      showToast({ type: "error", message: `We could not revoke that invite. ${err.message}` });
      btn.disabled = false;
    }
  });

  document.getElementById("profileSignOutBtn")?.addEventListener("click", async () => {
    await signOut();
    window.location.href = "/login.html?next=/workspace.html";
  });

  document.getElementById("signOutBtn")?.addEventListener("click", async () => {
    await signOut();
    window.location.href = "/login.html?next=/workspace.html";
  });
}

async function init() {
  if (typeof document === "undefined") return;
  initChrome({ mode: "auto", currentPage: "workspace.html" });
  initAccessibleValidation(document);
  bindEvents();

  let session = getSession();
  if (!session && isConfigured()) {
    session = await refreshSession();
  }

  if (!session) {
    const authPrompt = document.getElementById("authPrompt");
    if (!isConfigured() && authPrompt) {
      const authLoginLink = document.getElementById("authLoginLink");
      if (authLoginLink) {
        authLoginLink.textContent = "Get early access";
        authLoginLink.href = "/index.html#early";
      }
      const promptBox = authPrompt.querySelector("div");
      if (promptBox && promptBox.firstChild) {
        const strong = promptBox.querySelector("strong");
        if (strong) strong.textContent = "Accounts open soon:";
        if (strong?.nextSibling?.nodeType === 3) {
          strong.nextSibling.textContent = " Workspaces open once hosted accounts are enabled. Request early access on the home page.";
        }
      }
    }
    authPrompt.hidden = false;
    return;
  }

  state.currentUserId = session.user?.id || "";
  state.currentUserEmail = session.user?.email || "";
  const signOutBtn = document.getElementById("signOutBtn");
  if (signOutBtn) signOutBtn.hidden = false;
  await loadWorkspaces();
}

init();
