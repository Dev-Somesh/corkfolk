import {
  getAccessToken,
  getSession,
  isConfigured,
  refreshSession,
  signOut,
} from "/src/lib/auth.js";
import { esc } from "/src/lib/sanitize.js";
import { initChrome } from "/src/lib/chrome.js";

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
  const token = getAccessToken();
  const headers = { ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  const res = await fetch(path, {
    ...options,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || data.message || `Request failed (${res.status})`);
    err.status = res.status;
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
  const planName = planLabel(ws.plan_key);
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

function renderMembersSection() {
  const ws = getActiveWorkspace();
  const tbody = document.getElementById("membersTableBody");
  const inviteForm = document.getElementById("inviteMemberForm");
  const inviteRoleSelect = document.getElementById("inviteRole");
  const inviteSubmitBtn = document.getElementById("inviteSubmitBtn");
  const inviteEmailInput = document.getElementById("inviteEmail");
  const noteEl = document.getElementById("invitePermissionNote");
  if (!ws || !tbody || !inviteForm || !inviteRoleSelect || !inviteSubmitBtn || !inviteEmailInput || !noteEl) {
    return;
  }

  const actorRole = String(ws.my_role || "viewer").toLowerCase();
  const assignable = buildAssignableRoles(actorRole);
  const metrics = computeUsageMetrics(ws);
  const seatMetric = metrics.find((m) => m.key === "seats");
  const seatsFull = Boolean(seatMetric && !seatMetric.unlimited && seatMetric.used >= seatMetric.limit);

  inviteRoleSelect.innerHTML = (assignable.length ? assignable : ["editor", "contributor", "viewer"])
    .map((r) => `<option value="${esc(r)}"${r === "editor" ? " selected" : ""}>${esc(roleLabel(r))}</option>`)
    .join("");

  const canInvite = assignable.length > 0 && !seatsFull;
  inviteEmailInput.disabled = !canInvite;
  inviteRoleSelect.disabled = !canInvite;
  inviteSubmitBtn.disabled = !canInvite;

  if (assignable.length === 0) {
    noteEl.textContent = `Your current role (${roleLabel(actorRole)}) cannot invite or change workspace members. Ask an owner or admin.`;
    noteEl.hidden = false;
  } else if (seatsFull) {
    noteEl.textContent = `All ${seatMetric.limit} member seats on the ${planLabel(ws.plan_key)} plan are in use. Remove an inactive member to free a seat.`;
    noteEl.hidden = false;
  } else {
    noteEl.hidden = true;
    noteEl.textContent = "";
  }

  const members = Array.isArray(ws.members) ? ws.members : [];
  if (members.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5">No members found in this workspace yet.</td></tr>`;
    return;
  }

  tbody.innerHTML = members
    .map((m) => {
      const isSelf =
        (state.currentUserId && m.user_id === state.currentUserId) ||
        (state.currentUserEmail && m.email?.toLowerCase() === state.currentUserEmail.toLowerCase()) ||
        (state.demoMode && actorRole === m.role && m.display_name === "Maya Lin");
      const memberName = m.display_name || m.email || "Workspace member";
      const canManage = canManageTargetMember(actorRole, m.role, isSelf);
      const roleOptions = buildAssignableRoles(actorRole);

      const roleCell = canManage
        ? `<select class="ws-inline-select" data-role-select="${esc(m.user_id)}" aria-label="Role for ${esc(memberName)}">
            ${roleOptions
              .map(
                (r) =>
                  `<option value="${esc(r)}"${r === m.role ? " selected" : ""}>${esc(roleLabel(r))}</option>`
              )
              .join("")}
          </select>`
        : `<span class="cf-pill">${esc(roleLabel(m.role))}</span>${isSelf ? ` <span class="hint">(you)</span>` : ""}`;

      const statusTone = m.status === "invited" ? "warn" : "ok";
      const statusText = m.status === "invited" ? "Invited" : "Active";

      const actionButtons = [];
      if (canManage) {
        actionButtons.push(
          `<button type="button" class="btn-danger btn-sm" data-remove-member="${esc(m.user_id)}" aria-label="Remove ${esc(memberName)}">Remove</button>`
        );
      }
      if (actorRole === "owner" && !isSelf && m.role !== "owner" && m.status !== "invited") {
        actionButtons.push(
          `<button type="button" class="btn-ghost btn-sm" data-transfer-owner="${esc(m.user_id)}" aria-label="Transfer ownership to ${esc(memberName)}">Make owner</button>`
        );
      }

      return `
        <tr>
          <th scope="row">
            <div>${esc(memberName)}</div>
            <div class="hint" style="font-weight: 400;">${esc(m.email || "")}</div>
          </th>
          <td>${roleCell}</td>
          <td><span class="cf-pill ${statusTone}">${esc(statusText)}</span></td>
          <td>${esc(formatShortDate(m.created_at))}</td>
          <td><div class="cf-actions-row" style="margin-top: 0;">${actionButtons.length ? actionButtons.join("") : '<span class="hint">No actions</span>'}</div></td>
        </tr>
      `;
    })
    .join("");
}

function renderAll() {
  renderWorkspaceSwitcher();
  renderUsageAndLimitBanner();
  renderMembersSection();
}

function openConfirmDialog({ title, body, proceedLabel = "Confirm", danger = true, onConfirm }) {
  const dialog = document.getElementById("confirmActionDialog");
  const titleEl = document.getElementById("confirmDialogTitle");
  const bodyEl = document.getElementById("confirmDialogBody");
  const proceedBtn = document.getElementById("confirmProceedBtn");
  if (!dialog || !titleEl || !bodyEl || !proceedBtn) return;

  titleEl.textContent = title;
  bodyEl.textContent = body;
  proceedBtn.textContent = proceedLabel;
  proceedBtn.className = danger ? "btn-danger" : "btn-primary";
  state.pendingConfirm = onConfirm;
  dialog.showModal();
}

function enterDemoMode(noticeHtml) {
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
  clearBanner(banner);

  try {
    const listData = await apiFetch("/api/workspaces");
    const items = Array.isArray(listData?.workspaces) ? listData.workspaces : [];
    if (items.length === 0) {
      state.workspaces = [];
      document.getElementById("workspaceShell").hidden = true;
      setBanner(
        banner,
        "info",
        `<div><strong>No workspaces yet:</strong> Create your first workspace to manage boards and members.</div>`
      );
      document.getElementById("newWorkspaceBtn").hidden = false;
      return;
    }

    const preferred = getPreferredWorkspaceKey();
    const initial = items.find((w) => w.id === preferred || w.slug === preferred) || items[0];
    const detail = await apiFetch(`/api/workspaces/${encodeURIComponent(initial.id)}`);
    const merged = items.map((item) => (item.id === initial.id ? { ...item, ...detail.workspace, ...detail } : item));
    state.workspaces = merged;
    persistActiveWorkspace(initial);

    document.getElementById("authPrompt").hidden = true;
    document.getElementById("workspaceShell").hidden = false;
    document.getElementById("refreshWorkspaceBtn").hidden = false;
    document.getElementById("newWorkspaceBtn").hidden = false;
    renderAll();
  } catch (err) {
    if (err.status === 404 || err.status === 501) {
      enterDemoMode(
        `<div><strong>Workspace preview mode:</strong> The live workspace API is not active on this environment yet, so sample workspaces are shown below.</div>`
      );
      return;
    }
    setBanner(banner, "error", `<div><strong>Unable to load workspaces:</strong> ${esc(err.message)}</div>`);
  }
}

async function switchWorkspace(workspaceId) {
  const target = state.workspaces.find((w) => w.id === workspaceId);
  if (!target) return;
  persistActiveWorkspace(target);

  if (!state.demoMode) {
    try {
      const detail = await apiFetch(`/api/workspaces/${encodeURIComponent(target.id)}`);
      const idx = state.workspaces.findIndex((w) => w.id === target.id);
      if (idx >= 0) {
        state.workspaces[idx] = { ...state.workspaces[idx], ...detail.workspace, ...detail };
      }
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

  try {
    await apiFetch(`/api/workspaces/${encodeURIComponent(ws.id)}/members`, {
      method: "POST",
      body: { email, role },
    });
    form.reset();
    setBanner(banner, "success", `<div><strong>Member invited:</strong> ${esc(email)} added as ${esc(roleLabel(role))}.</div>`);
    await switchWorkspace(ws.id);
  } catch (err) {
    setBanner(banner, "error", `<div><strong>Invite failed:</strong> ${esc(err.message)}</div>`);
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
    setBanner(banner, "success", `<div><strong>Role updated:</strong> Member role changed to ${esc(roleLabel(newRole))}.</div>`);
    await switchWorkspace(ws.id);
  } catch (err) {
    setBanner(banner, "error", `<div><strong>Role update failed:</strong> ${esc(err.message)}</div>`);
    renderMembersSection();
  }
}

async function handleRemoveMember(userId) {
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
    await apiFetch(`/api/workspaces/${encodeURIComponent(ws.id)}/members/${encodeURIComponent(userId)}`, {
      method: "DELETE",
    });
    setBanner(banner, "success", "<div><strong>Member removed.</strong></div>");
    await switchWorkspace(ws.id);
  } catch (err) {
    setBanner(banner, "error", `<div><strong>Unable to remove member:</strong> ${esc(err.message)}</div>`);
  }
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

  document.getElementById("membersTableBody")?.addEventListener("change", (e) => {
    const select = e.target.closest("[data-role-select]");
    if (!select) return;
    handleRoleChange(select.dataset.roleSelect, select.value);
  });

  document.getElementById("membersTableBody")?.addEventListener("click", (e) => {
    const removeBtn = e.target.closest("[data-remove-member]");
    if (removeBtn) {
      const userId = removeBtn.dataset.removeMember;
      const ws = getActiveWorkspace();
      const member = ws?.members?.find((m) => m.user_id === userId);
      const label = member?.display_name || member?.email || "this member";
      openConfirmDialog({
        title: "Remove workspace member",
        body: `Remove ${label} from ${ws?.name || "this workspace"}? They will lose access to private workspace boards.`,
        proceedLabel: "Remove member",
        danger: true,
        onConfirm: () => handleRemoveMember(userId),
      });
      return;
    }

    const transferBtn = e.target.closest("[data-transfer-owner]");
    if (transferBtn) {
      const userId = transferBtn.dataset.transferOwner;
      const ws = getActiveWorkspace();
      const member = ws?.members?.find((m) => m.user_id === userId);
      const label = member?.display_name || member?.email || "this member";
      openConfirmDialog({
        title: "Transfer workspace ownership",
        body: `Make ${label} the Owner of ${ws?.name || "this workspace"}? Your role will become Admin.`,
        proceedLabel: "Transfer ownership",
        danger: false,
        onConfirm: () => handleTransferOwnership(userId),
      });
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
