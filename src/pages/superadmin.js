import {
  isConfigured,
  getAccessToken,
  getSession,
  refreshSession,
  signOut,
} from "/src/lib/auth.js";
import { esc } from "/src/lib/sanitize.js";
import { initChrome } from "/src/lib/chrome.js";
import { openDialog } from "/src/lib/ui.js";

function setBanner(el, type, html) {
  if (!el) return;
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

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

async function apiJson(url, options = {}) {
  const token = getAccessToken();
  const headers = {
    Accept: "application/json",
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Request failed (${res.status}).`);
    err.status = res.status;
    err.code = data?.error?.code;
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

  const authPrompt = document.getElementById("authPrompt");
  const forbiddenPanel = document.getElementById("forbiddenPanel");
  const saBanner = document.getElementById("saBanner");
  const saWorkspace = document.getElementById("saWorkspace");
  const refreshAllBtn = document.getElementById("refreshAllBtn");
  const signOutBtn = document.getElementById("signOutBtn");

  if (!session && isConfigured()) {
    window.location.replace("/login.html?next=" + encodeURIComponent("/superadmin.html"));
    return;
  }

  if (!session) {
    if (!isConfigured() && authPrompt) {
      authPrompt.innerHTML =
        '<div><strong>Accounts open soon:</strong> Hosted accounts are not enabled in this environment yet.<div class="cf-actions-row"><a class="btn-primary" href="/index.html">Back home</a></div></div>';
    }
    authPrompt.hidden = false;
  } else if (signOutBtn) {
    signOutBtn.hidden = false;
    signOutBtn.addEventListener("click", async () => {
      await signOut();
      window.location.assign("/login.html?next=/superadmin.html");
    });
  }

  // Tab switching
  const tabs = [
    { tab: "tabOverview", panel: "panelOverview" },
    { tab: "tabTakedown", panel: "panelTakedown" },
    { tab: "tabUsers", panel: "panelUsers" },
    { tab: "tabBoards", panel: "panelBoards" },
    { tab: "tabEarlyAccess", panel: "panelEarlyAccess" },
    { tab: "tabAudit", panel: "panelAudit" },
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
  document.getElementById("saJumpTakedownsBtn")?.addEventListener("click", () => {
    activateTab("tabTakedown");
  });

  // Dialog close buttons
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
    overview: null,
    users: [],
    boards: [],
    takedowns: [],
    earlyAccess: [],
    earlyAccessCounts: { all: 0, waiting: 0, invited: 0, joined: 0, active: 0 },
    earlyAccessFilter: "all",
    selectedBoardId: null,
    pendingTakedown: null,
  };

  function renderCapacityAndTotals() {
    const ov = state.overview || {};
    const totals = ov.totals || {};
    const cap = ov.capacity || {};

    const totalsRow = document.getElementById("saTotalsRow");
    const pills = [
      `Accounts: ${totals.users ?? totals.accountsTotal ?? totals.accounts ?? totals.activeAccounts ?? 0}`,
      `Boards: ${totals.boardsTotal ?? totals.boards ?? 0}`,
      `Stories: ${totals.storiesTotal ?? totals.stories ?? 0}`,
      ...(totals.pendingStories !== undefined ? [`Pending review: ${totals.pendingStories}`] : []),
    ];
    if (totals.boardsByPlan) {
      pills.push(`Free: ${totals.boardsByPlan.free ?? 0}`);
      pills.push(`Pro: ${totals.boardsByPlan.pro ?? 0}`);
      pills.push(`Custom: ${totals.boardsByPlan.custom ?? 0}`);
    }
    totalsRow.innerHTML = pills.map((p) => `<span class="cf-pill info">${esc(p)}</span>`).join("");

    const gauges = [
      { key: "db", label: "Postgres DB (1 GB cap)", item: cap.db, fallbackLimit: 1073741824 },
      { key: "storage", label: "Object Storage (5 GB cap)", item: cap.storage, fallbackLimit: 5368709120 },
      { key: "egress", label: "Monthly Egress (5 GB cap)", item: cap.egress, fallbackLimit: 5368709120 },
    ];

    document.getElementById("capacityGauges").innerHTML = gauges.map(({ label, item, fallbackLimit }) => {
      const used = Number(item?.usedBytes ?? item?.used ?? 0);
      const limit = Number(item?.capBytes ?? item?.limitBytes ?? item?.limit ?? fallbackLimit);
      const pct = Number(item?.pct ?? Math.round((used / Math.max(1, limit)) * 1000) / 10);
      const clamped = Math.min(100, Math.max(0, pct));
      const tone = clamped >= 95 ? "danger" : clamped >= 80 ? "warn" : "";
      return `
        <div class="cf-meter-card">
          <div class="cf-meter-head">
            <span class="cf-meter-label">${esc(label)}</span>
            <span class="cf-meter-val">${esc(formatBytes(used))}</span>
          </div>
          <div class="cf-progress" aria-label="${esc(label)} ${clamped}%">
            <div class="cf-progress-fill ${tone}" style="width: ${clamped}%"></div>
          </div>
          <div class="cf-meter-sub">${clamped.toFixed(1)}% of ${esc(formatBytes(limit))}</div>
        </div>
      `;
    }).join("");
  }

  function renderAlerts() {
    const alerts = state.overview?.alerts || [];
    const feed = document.getElementById("alertsFeed");
    if (!alerts.length) {
      feed.innerHTML = '<p class="hint">No 80% threshold alerts recorded.</p>';
      return;
    }

    feed.innerHTML = alerts.map((a) => {
      const ackAt = a.acknowledgedAt ?? a.acknowledged_at;
      const severity = a.severity === "critical" ? "danger" : "warn";
      return `
        <div class="alert-banner ${a.severity === "critical" ? "error" : "warning"}" style="justify-content: space-between; align-items: center; flex-wrap: wrap;">
          <div>
            <span class="cf-pill ${severity}">${esc(a.severity || "warning")}</span>
            <span class="cf-pill info">${esc(a.scope || "platform")}</span>
            <strong>${esc(a.alertKey ?? a.alert_key ?? "")}</strong>:
            ${esc(a.message || "")}
          </div>
          <div>
            ${ackAt
              ? `<span class="cf-pill ok">Acknowledged</span>`
              : `<button type="button" class="btn-ghost btn-sm" data-ack-alert="${esc(a.id)}">Acknowledge</button>`}
          </div>
        </div>
      `;
    }).join("");
  }

  function renderAuditLog() {
    const allRows = state.overview?.auditLog || state.overview?.audit_log || [];
    const actionFilter = document.getElementById("auditActionFilter");
    if (actionFilter && actionFilter.options.length <= 1 && allRows.length > 0) {
      const actions = Array.from(new Set(allRows.map((r) => r.action).filter(Boolean))).sort();
      actions.forEach((act) => {
        const opt = document.createElement("option");
        opt.value = act;
        opt.textContent = act;
        actionFilter.append(opt);
      });
    }

    const searchQ = (document.getElementById("auditSearch")?.value || "").trim().toLowerCase();
    const selectedAction = actionFilter?.value || "";
    const rows = allRows.filter((r) => {
      if (selectedAction && r.action !== selectedAction) return false;
      if (!searchQ) return true;
      const hay = [
        r.actorEmail ?? r.actor_email ?? r.actorUserId ?? r.actor_user_id ?? "",
        r.action ?? "",
        r.targetType ?? r.target_type ?? "",
        r.targetId ?? r.target_id ?? "",
        r.reason ?? "",
        r.meta ? JSON.stringify(r.meta) : "",
      ].join(" ").toLowerCase();
      return hay.includes(searchQ);
    });

    const wrap = document.getElementById("auditTableWrap");
    if (!rows.length) {
      wrap.innerHTML = '<p class="hint">No matching audit log entries.</p>';
      return;
    }

    wrap.innerHTML = `
      <div tabindex="0" role="region" aria-labelledby="auditCaption" class="table-wrapper">
        <table class="cf-table">
          <caption id="auditCaption">Append-only platform_audit_log</caption>
          <thead>
            <tr>
              <th>Timestamp</th>
              <th>Actor</th>
              <th>Action</th>
              <th>Target</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map((r) => {
              const ts = r.createdAt ?? r.created_at ?? "";
              const actor = r.actorEmail ?? r.actor_email ?? r.actorUserId ?? r.actor_user_id ?? "";
              const targetType = r.targetType ?? r.target_type ?? "";
              const targetId = r.targetId ?? r.target_id ?? "";
              const metaStr = r.meta ? JSON.stringify(r.meta) : "";
              return `
                <tr>
                  <th>${ts ? esc(new Date(ts).toLocaleString()) : ""}</th>
                  <td data-label="Actor">${esc(actor)}</td>
                  <td data-label="Action"><span class="cf-pill info">${esc(r.action || "")}</span></td>
                  <td data-label="Target"><span class="cf-mono">${esc(targetType)}:${esc(targetId)}</span></td>
                  <td data-label="Details"><span class="cf-mono">${esc(metaStr)}</span></td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderUsersTable() {
    const wrap = document.getElementById("usersTableWrap");
    if (!state.users.length) {
      wrap.innerHTML = '<p class="hint">No matching accounts found.</p>';
      return;
    }

    wrap.innerHTML = `
      <div tabindex="0" role="region" aria-labelledby="usersCaption" class="table-wrapper">
        <table class="cf-table">
          <caption id="usersCaption">Platform accounts directory</caption>
          <thead>
            <tr>
              <th>Person</th>
              <th>Workspace / Company</th>
              <th>Plan / Role</th>
              <th>Last sign-in</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${state.users.map((u) => {
              const userId = u.userId ?? u.user_id;
              const plan = u.planTier ?? u.plan_tier ?? "free";
              const status = u.status || "active";
              const statusTone = status === "active" ? "ok" : status === "suspended" ? "warn" : "danger";
              const boardCount = u.boardCount ?? u.board_count ?? 0;
              const lastActive = u.lastActiveAt ?? u.last_active_at ?? null;
              const workspaceLabel = u.companyName ?? u.company_name ?? `${boardCount} ${boardCount === 1 ? "board" : "boards"}`;
              const displayName = u.displayName ?? u.display_name ?? "";
              return `
                <tr>
                  <th>
                    <div>${esc(displayName || u.email || userId)}</div>
                    ${displayName ? `<div class="cf-mono">${esc(u.email || "")}</div>` : ""}
                  </th>
                  <td data-label="Workspace">${esc(workspaceLabel)}</td>
                  <td data-label="Plan / Role"><span class="cf-pill info">${esc(plan)}</span></td>
                  <td data-label="Last sign-in">${lastActive ? esc(new Date(lastActive).toLocaleDateString()) : "Never"}</td>
                  <td data-label="Status"><span class="cf-pill ${statusTone}">${esc(status)}</span></td>
                  <td data-label="Actions">
                    <div class="cf-actions-row" style="margin-top: 0;">
                      <button type="button" class="btn-ghost btn-sm" data-edit-user="${esc(userId)}">Edit / Quotas</button>
                      ${status !== "banned" ? `<button type="button" class="btn-ghost btn-sm" data-suspend-user="${esc(userId)}" data-next-user-status="${status === "active" ? "suspended" : "active"}">${status === "active" ? "Suspend" : "Reactivate"}</button>` : ""}
                    </div>
                  </td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderWorkspaceDetail(board) {
    const panel = document.getElementById("workspaceDetailPanel");
    if (!panel) return;
    if (!board) {
      panel.hidden = true;
      panel.innerHTML = "";
      return;
    }
    const status = board.status || "active";
    const owner = board.ownerEmail ?? board.owner_email ?? board.createdBy ?? board.created_by ?? "";
    const plan = board.ownerPlanTier ?? board.owner_plan_tier ?? "free";
    const stories = board.storyCount ?? board.story_count ?? 0;
    const media = board.mediaCount ?? board.media_count ?? 0;
    const storage = board.storageBytesUsed ?? board.storage_bytes_used ?? 0;
    const editors = board.editorCount ?? board.editor_count ?? 0;

    panel.hidden = false;
    panel.innerHTML = `
      <div class="cf-page-head" style="margin-bottom: 10px;">
        <div>
          <span class="cf-eyebrow">Workspace detail</span>
          <h3>${esc(board.title || board.slug)}</h3>
          <p class="hint">Slug: <code>/b/${esc(board.slug)}</code></p>
        </div>
        <button type="button" class="btn-ghost btn-sm" id="closeWorkspaceDetailBtn">Close</button>
      </div>
      <div class="sa-detail-grid">
        <div class="sa-detail-item">
          <span class="sa-detail-label">Plan &amp; status</span>
          <strong>${esc(plan)}</strong> (${esc(status)}, ${esc(board.visibility || "unlisted")})
        </div>
        <div class="sa-detail-item">
          <span class="sa-detail-label">Usage</span>
          <strong>${esc(String(stories))}</strong> stories, <strong>${esc(String(media))}</strong> photos, <strong>${esc(formatBytes(storage))}</strong>
        </div>
        <div class="sa-detail-item">
          <span class="sa-detail-label">Owner</span>
          <strong>${esc(owner)}</strong>
        </div>
        <div class="sa-detail-item">
          <span class="sa-detail-label">Team</span>
          <strong>${esc(String(editors))}</strong> additional members
        </div>
      </div>
      <div class="cf-actions-row">
        <button type="button" class="btn-ghost btn-sm" data-edit-board="${esc(board.id)}">Manage settings</button>
        <button type="button" class="btn-danger btn-sm" data-toggle-board-status="${esc(board.id)}" data-next-status="${status === "active" ? "suspended" : "active"}">
          ${status === "active" ? "Suspend workspace" : "Reactivate workspace"}
        </button>
      </div>
    `;
    document.getElementById("closeWorkspaceDetailBtn")?.addEventListener("click", () => {
      state.selectedBoardId = null;
      renderWorkspaceDetail(null);
    });
  }

  function renderBoardsTable() {
    const overviewWrap = document.getElementById("overviewBoardsWrap");
    const wrap = document.getElementById("boardsTableWrap");
    const searchQ = (document.getElementById("overviewBoardsSearch")?.value || "").trim().toLowerCase();
    const overviewBoards = searchQ
      ? state.boards.filter((b) => {
          const hay = [b.title, b.slug, b.ownerEmail ?? b.owner_email ?? ""].join(" ").toLowerCase();
          return hay.includes(searchQ);
        })
      : state.boards;

    if (overviewWrap) {
      overviewWrap.innerHTML = overviewBoards.length
        ? `
          <div tabindex="0" role="region" aria-label="Overview workspaces" class="table-wrapper">
            <table class="cf-table">
              <thead>
                <tr>
                  <th>Workspace / Board</th>
                  <th>Owner</th>
                  <th>Status</th>
                  <th>Usage</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                ${overviewBoards.slice(0, 20).map((b) => {
                  const status = b.status || "active";
                  const statusTone = status === "active" ? "ok" : "danger";
                  const owner = b.ownerEmail ?? b.owner_email ?? b.createdBy ?? b.created_by ?? "";
                  const stories = b.storyCount ?? b.story_count ?? 0;
                  const storage = b.storageBytesUsed ?? b.storage_bytes_used ?? 0;
                  return `
                    <tr>
                      <th><div>${esc(b.title || b.slug)}</div><div class="cf-mono">/b/${esc(b.slug)}</div></th>
                      <td data-label="Owner">${esc(owner)}</td>
                      <td data-label="Status"><span class="cf-pill ${statusTone}">${esc(status)}</span></td>
                      <td data-label="Usage">${esc(String(stories))} stories, ${esc(formatBytes(storage))}</td>
                      <td data-label="Actions"><button type="button" class="btn-ghost btn-sm" data-view-board="${esc(b.id)}">Details</button></td>
                    </tr>
                  `;
                }).join("")}
              </tbody>
            </table>
          </div>
        `
        : '<p class="hint">No matching workspaces found.</p>';
    }

    if (!state.boards.length) {
      wrap.innerHTML = '<p class="hint">No matching boards found.</p>';
      renderWorkspaceDetail(null);
      return;
    }

    wrap.innerHTML = `
      <div tabindex="0" role="region" aria-labelledby="boardsCaption" class="table-wrapper">
        <table class="cf-table">
          <caption id="boardsCaption">Platform boards directory</caption>
          <thead>
            <tr>
              <th>Board</th>
              <th>Owner</th>
              <th>Visibility</th>
              <th>Status</th>
              <th>Usage</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${state.boards.map((b) => {
              const status = b.status || "active";
              const statusTone = status === "active" ? "ok" : "danger";
              const owner = b.ownerEmail ?? b.owner_email ?? b.createdBy ?? b.created_by ?? "";
              const stories = b.storyCount ?? b.story_count ?? 0;
              const storage = b.storageBytesUsed ?? b.storage_bytes_used ?? 0;
              const indexing = b.allowIndexing ?? b.allow_indexing;
              return `
                <tr>
                  <th>
                    <div>${esc(b.title || b.slug)}</div>
                    <div class="cf-mono">/b/${esc(b.slug)}</div>
                  </th>
                  <td data-label="Owner">${esc(owner)}</td>
                  <td data-label="Visibility">${esc(b.visibility || "unlisted")}${indexing ? " (indexed)" : ""}</td>
                  <td data-label="Status"><span class="cf-pill ${statusTone}">${esc(status)}</span></td>
                  <td data-label="Usage">${esc(String(stories))} stories, ${esc(formatBytes(storage))}</td>
                  <td data-label="Actions">
                    <div class="cf-actions-row" style="margin-top: 0;">
                      <button type="button" class="btn-ghost btn-sm" data-view-board="${esc(b.id)}">Details</button>
                      <button type="button" class="btn-ghost btn-sm" data-edit-board="${esc(b.id)}">Manage</button>
                      <button type="button" class="btn-ghost btn-sm" data-toggle-board-status="${esc(b.id)}" data-next-status="${status === "active" ? "suspended" : "active"}">
                        ${status === "active" ? "Suspend" : "Unsuspend"}
                      </button>
                    </div>
                  </td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>
    `;

    if (state.selectedBoardId) {
      const selected = state.boards.find((b) => b.id === state.selectedBoardId) || null;
      renderWorkspaceDetail(selected);
    }
  }

  function renderEarlyAccessTable() {
    const wrap = document.getElementById("earlyAccessTableWrap");
    const filtersEl = document.getElementById("earlyAccessFilters");
    if (filtersEl) {
      const counts = state.earlyAccessCounts || { all: 0, waiting: 0, invited: 0, joined: 0, active: 0 };
      const labels = {
        all: "All",
        waiting: "Waiting",
        invited: "Invited",
        joined: "Joined",
        active: "Active",
      };
      filtersEl.querySelectorAll("[data-ea-filter]").forEach((btn) => {
        const key = btn.dataset.eaFilter;
        btn.textContent = `${labels[key] || key} (${counts[key] ?? 0})`;
        btn.classList.toggle("active", state.earlyAccessFilter === key);
      });
    }

    if (!wrap) return;
    const allRows = Array.isArray(state.earlyAccess) ? state.earlyAccess : [];
    const rows = state.earlyAccessFilter === "all"
      ? allRows
      : allRows.filter((r) => (r.status || "waiting") === state.earlyAccessFilter);

    if (!rows.length) {
      wrap.innerHTML = '<p class="hint">No early access sign-ups in this view.</p>';
      return;
    }

    const statusToneMap = {
      waiting: "info",
      invited: "warn",
      joined: "ok",
      active: "ok",
    };
    const statusLabelMap = {
      waiting: "Waiting",
      invited: "Invited",
      joined: "Joined",
      active: "Active",
    };

    wrap.innerHTML = `
      <div tabindex="0" role="region" aria-label="Early access sign-ups" class="table-wrapper">
        <table class="cf-table">
          <thead>
            <tr>
              <th>Person</th>
              <th>Date asked</th>
              <th>Status</th>
              <th>Activity</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map((r) => {
              const st = r.status || (r.invited_at ? "invited" : "waiting");
              const isJoinedOrActive = st === "joined" || st === "active";
              const activityParts = isJoinedOrActive
                ? [
                    `Last sign-in: ${r.last_active_at ? new Date(r.last_active_at).toLocaleDateString() : "Unknown"}`,
                    `${r.board_count ?? 0} boards, ${r.story_count ?? 0} stories`,
                    ...(r.workspace_name ? [`Workspace: ${r.workspace_name}`] : []),
                  ]
                : [r.audience || ""].filter(Boolean);
              return `
                <tr>
                  <th>
                    <div>${esc(r.name || r.email)}</div>
                    ${r.name ? `<div class="cf-mono">${esc(r.email)}</div>` : ""}
                  </th>
                  <td data-label="Date asked">${esc(new Date(r.created_at).toLocaleDateString())}</td>
                  <td data-label="Status"><span class="cf-pill ${statusToneMap[st] || "info"}">${esc(statusLabelMap[st] || st)}</span></td>
                  <td data-label="Activity">${activityParts.map((p) => `<div>${esc(p)}</div>`).join("")}</td>
                  <td data-label="Actions">
                    <button type="button" class="btn-primary btn-sm" data-invite-early="${esc(r.id)}">${r.invited_at ? "Resend invite" : "Invite"}</button>
                  </td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  async function loadEarlyAccess() {
    const data = await apiJson("/api/superadmin/early-access").catch(() => ({ signups: [], counts: { all: 0, waiting: 0, invited: 0, joined: 0, active: 0 } }));
    state.earlyAccess = data.signups || [];
    state.earlyAccessCounts = data.counts || { all: state.earlyAccess.length, waiting: 0, invited: 0, joined: 0, active: 0 };
    renderEarlyAccessTable();
  }

  async function loadUsers() {
    const q = document.getElementById("usersSearch").value.trim();
    const status = document.getElementById("usersStatusFilter").value;
    const plan = document.getElementById("usersPlanFilter").value;
    const qs = new URLSearchParams();
    if (q) qs.set("q", q);
    if (status) qs.set("status", status);
    if (plan) qs.set("plan", plan);
    const data = await apiJson(`/api/superadmin/users${qs.toString() ? `?${qs.toString()}` : ""}`);
    state.users = data.users || data.accounts || [];
    renderUsersTable();
  }

  async function loadBoards() {
    const q = document.getElementById("boardsSearch").value.trim();
    const status = document.getElementById("boardsStatusFilter").value;
    const visibility = document.getElementById("boardsVisFilter").value;
    const qs = new URLSearchParams();
    if (q) qs.set("q", q);
    if (status) qs.set("status", status);
    if (visibility) qs.set("visibility", visibility);
    const data = await apiJson(`/api/superadmin/boards${qs.toString() ? `?${qs.toString()}` : ""}`);
    state.boards = data.boards || [];
    renderBoardsTable();
  }

  async function loadOverviewAndAll() {
    saBanner.hidden = true;
    try {
      const ov = await apiJson("/api/superadmin/overview");
      state.overview = ov;
      forbiddenPanel.hidden = true;
      saWorkspace.hidden = false;
      refreshAllBtn.hidden = false;
      renderCapacityAndTotals();
      renderAlerts();
      renderAuditLog();
      await Promise.all([loadUsers(), loadBoards(), loadTakedowns(), loadEarlyAccess()]);
    } catch (err) {
      saWorkspace.hidden = true;
      if (err.status === 401) {
        authPrompt.hidden = false;
      } else if (err.status === 403) {
        forbiddenPanel.hidden = false;
      } else {
        setBanner(saBanner, "error", `<div><strong>Error loading Super Admin overview:</strong> ${esc(err.message)}</div>`);
      }
    }
  }

  refreshAllBtn.addEventListener("click", loadOverviewAndAll);

  // Acknowledge alert
  document.getElementById("alertsFeed").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-ack-alert]");
    if (!btn) return;
    btn.disabled = true;
    try {
      await apiJson(`/api/superadmin/alerts/${encodeURIComponent(btn.dataset.ackAlert)}/ack`, {
        method: "POST",
      });
      await loadOverviewAndAll();
      setBanner(saBanner, "success", "<div>Alert acknowledged.</div>");
    } catch (err) {
      setBanner(saBanner, "error", `<div><strong>Acknowledge failed:</strong> ${esc(err.message)}</div>`);
    } finally {
      btn.disabled = false;
    }
  });

  // Filters
  document.getElementById("usersFilterForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await loadUsers();
    } catch (err) {
      setBanner(saBanner, "error", `<div><strong>Users search failed:</strong> ${esc(err.message)}</div>`);
    }
  });

  document.getElementById("boardsFilterForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await loadBoards();
    } catch (err) {
      setBanner(saBanner, "error", `<div><strong>Boards search failed:</strong> ${esc(err.message)}</div>`);
    }
  });

  // Edit User Dialog
  const editUserDialog = document.getElementById("editUserDialog");
  document.getElementById("usersTableWrap").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-edit-user]");
    if (!btn) return;
    const userId = btn.dataset.editUser;
    const u = state.users.find((x) => (x.userId ?? x.user_id) === userId);
    if (!u) return;

    clearDialogError(editUserDialog, "editUserDialogError");
    resetFormValidation(document.getElementById("editUserForm"));
    document.getElementById("euUserId").value = userId;
    document.getElementById("euEmailLabel").textContent = `${u.email || ""} (${userId})`;
    document.getElementById("euPlanTier").value = u.planTier ?? u.plan_tier ?? "free";
    document.getElementById("euStatus").value = u.status || "active";
    document.getElementById("euBillingRef").value = u.billingRef ?? u.billing_ref ?? "";
    document.getElementById("euMaxBoards").value = u.maxBoards ?? u.max_boards ?? "";
    document.getElementById("euMaxStories").value = u.maxStoriesPerBoard ?? u.max_stories_per_board ?? "";
    document.getElementById("euMaxMedia").value = u.maxMediaPerBoard ?? u.max_media_per_board ?? "";
    document.getElementById("euMaxStorage").value = u.maxStorageBytes ?? u.max_storage_bytes ?? "";
    document.getElementById("euMaxEditors").value = u.maxEditorsPerBoard ?? u.max_editors_per_board ?? "";
    editUserDialog.showModal();
  });

  document.getElementById("editUserForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const editForm = e.currentTarget;
    const dialogAlert = getOrCreateDialogAlert(editUserDialog, "editUserDialogError");
    clearDialogError(editUserDialog, "editUserDialogError");

    if (!editForm.checkValidity()) {
      const firstBad = markFormInvalidFields(editForm);
      setBanner(dialogAlert, "error", "<div>Please check the highlighted account fields before saving.</div>");
      firstBad?.focus();
      return;
    }

    const userId = document.getElementById("euUserId").value;
    const numOrNull = (id) => {
      const v = document.getElementById(id).value.trim();
      return v === "" ? null : Number(v);
    };
    const payload = {
      plan_tier: document.getElementById("euPlanTier").value,
      status: document.getElementById("euStatus").value,
      billing_ref: document.getElementById("euBillingRef").value.trim() || null,
      max_boards: numOrNull("euMaxBoards"),
      max_stories_per_board: numOrNull("euMaxStories"),
      max_media_per_board: numOrNull("euMaxMedia"),
      max_storage_bytes: numOrNull("euMaxStorage"),
      max_editors_per_board: numOrNull("euMaxEditors"),
    };

    if (payload.status === "banned") {
      const reason = window.prompt("Enter a reason for banning this account (at least 5 characters):");
      if (!reason || reason.trim().length < 5) {
        setBanner(dialogAlert, "error", "<div>Ban cancelled: a reason of at least 5 characters is required.</div>");
        return;
      }
      if (!window.confirm(`Permanently ban user ${userId}? Reason: "${reason.trim()}"`)) {
        return;
      }
      payload.confirm = true;
      payload.reason = reason.trim();
    }

    try {
      await apiJson(`/api/superadmin/users/${encodeURIComponent(userId)}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      editUserDialog.close();
      await loadOverviewAndAll();
      setBanner(saBanner, "success", "<div>Account updated and logged to platform audit log.</div>");
    } catch (err) {
      setBanner(dialogAlert, "error", `<div><strong>User update failed:</strong> ${esc(err.message)}</div>`);
    }
  });

  // Edit Board Dialog & Quick Suspend
  const editBoardDialog = document.getElementById("editBoardDialog");
  document.getElementById("boardsTableWrap").addEventListener("click", async (e) => {
    const toggleBtn = e.target.closest("[data-toggle-board-status]");
    if (toggleBtn) {
      toggleBtn.disabled = true;
      try {
        await apiJson(`/api/superadmin/boards/${encodeURIComponent(toggleBtn.dataset.toggleBoardStatus)}`, {
          method: "PATCH",
          body: JSON.stringify({ status: toggleBtn.dataset.nextStatus }),
        });
        await loadOverviewAndAll();
        setBanner(saBanner, "success", `<div>Board status set to ${esc(toggleBtn.dataset.nextStatus)}.</div>`);
      } catch (err) {
        setBanner(saBanner, "error", `<div><strong>Board update failed:</strong> ${esc(err.message)}</div>`);
      } finally {
        toggleBtn.disabled = false;
      }
      return;
    }

    const editBtn = e.target.closest("[data-edit-board]");
    if (!editBtn) return;
    const b = state.boards.find((x) => x.id === editBtn.dataset.editBoard);
    if (!b) return;

    clearDialogError(editBoardDialog, "editBoardDialogError");
    resetFormValidation(document.getElementById("editBoardForm"));
    document.getElementById("ebBoardId").value = b.id;
    document.getElementById("ebTitleLabel").textContent = `${b.title || b.slug} (/b/${b.slug})`;
    document.getElementById("ebStatus").value = b.status || "active";
    document.getElementById("ebVisibility").value = b.visibility || "unlisted";
    document.getElementById("ebAllowIndexing").checked = Boolean(b.allowIndexing ?? b.allow_indexing);
    document.getElementById("ebOwnerUserId").value = "";
    editBoardDialog.showModal();
  });

  document.getElementById("editBoardForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const editForm = e.currentTarget;
    const dialogAlert = getOrCreateDialogAlert(editBoardDialog, "editBoardDialogError");
    clearDialogError(editBoardDialog, "editBoardDialogError");

    if (!editForm.checkValidity()) {
      const firstBad = markFormInvalidFields(editForm);
      setBanner(dialogAlert, "error", "<div>Please check the highlighted board fields before saving.</div>");
      firstBad?.focus();
      return;
    }

    const boardId = document.getElementById("ebBoardId").value;
    const ownerUserId = document.getElementById("ebOwnerUserId").value.trim();
    const payload = {
      status: document.getElementById("ebStatus").value,
      visibility: document.getElementById("ebVisibility").value,
      allow_indexing: document.getElementById("ebAllowIndexing").checked,
      ...(ownerUserId ? { ownerUserId } : {}),
    };

    if (ownerUserId) {
      const reason = window.prompt("Enter a reason for transferring board ownership (at least 5 characters):");
      if (!reason || reason.trim().length < 5) {
        setBanner(dialogAlert, "error", "<div>Ownership transfer cancelled: a reason of at least 5 characters is required.</div>");
        return;
      }
      if (!window.confirm(`Transfer board ${boardId} ownership to ${ownerUserId}? Reason: "${reason.trim()}"`)) {
        return;
      }
      payload.confirm = true;
      payload.reason = reason.trim();
    }

    try {
      await apiJson(`/api/superadmin/boards/${encodeURIComponent(boardId)}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      editBoardDialog.close();
      await loadOverviewAndAll();
      setBanner(saBanner, "success", "<div>Board updated and logged to platform audit log.</div>");
    } catch (err) {
      setBanner(dialogAlert, "error", `<div><strong>Board update failed:</strong> ${esc(err.message)}</div>`);
    }
  });

  function formatCountdown48h(dueAt, createdAt) {
    const targetMs = dueAt
      ? new Date(dueAt).getTime()
      : new Date(createdAt || Date.now()).getTime() + 48 * 3600 * 1000;
    const diffMs = targetMs - Date.now();
    if (!Number.isFinite(diffMs)) return "48h target";
    if (diffMs <= 0) {
      const overHrs = Math.max(1, Math.ceil(Math.abs(diffMs) / 3600000));
      return `Overdue by ${overHrs}h`;
    }
    const hrs = Math.floor(diffMs / 3600000);
    const mins = Math.floor((diffMs % 3600000) / 60000);
    return `${hrs}h ${mins}m left`;
  }

  async function openSuperAdminTakedownDialog({ title, label, hint, confirmLabel, required = false, variant = "primary" }) {
    const wrap = document.createElement("div");
    wrap.className = "field";
    const lbl = document.createElement("label");
    const inputId = `sa-td-${Math.random().toString(36).slice(2, 8)}`;
    lbl.setAttribute("for", inputId);
    lbl.textContent = label;
    const hintEl = document.createElement("span");
    hintEl.className = "hint";
    hintEl.textContent = hint;
    const textarea = document.createElement("textarea");
    textarea.id = inputId;
    textarea.rows = 4;
    textarea.required = required;
    if (required) textarea.minLength = 5;
    textarea.maxLength = 2000;
    wrap.append(lbl, hintEl, textarea);

    const choice = await openDialog({
      title,
      contentNode: wrap,
      actions: [
        { label: "Cancel", value: "", variant: "ghost" },
        { label: confirmLabel, value: "submit", variant },
      ],
    });
    if (choice !== "submit") return null;
    const val = textarea.value.trim();
    if (required && val.length < 5) {
      setBanner(saBanner, "error", "<div>Please write a reason (at least 5 characters).</div>");
      return null;
    }
    return val;
  }

  function renderTakedownsQueue() {
    const wrap = document.getElementById("takedownsQueueWrap");
    const badge = document.getElementById("saTakedownCount");
    const overviewAlert = document.getElementById("saTakedownAlert");
    const overviewAlertText = document.getElementById("saTakedownAlertText");
    const items = Array.isArray(state.takedowns) ? state.takedowns : [];

    if (badge) {
      badge.textContent = String(items.length);
      badge.hidden = items.length === 0;
    }
    if (overviewAlert && overviewAlertText) {
      if (items.length > 0) {
        overviewAlertText.textContent = `${items.length} takedown ${items.length === 1 ? "request" : "requests"} waiting in the queue.`;
        overviewAlert.hidden = false;
      } else {
        overviewAlert.hidden = true;
      }
    }
    if (!wrap) return;
    wrap.innerHTML = "";

    if (!items.length) {
      wrap.innerHTML = `<div class="cf-empty">No takedown requests waiting in the queue.</div>`;
      return;
    }

    items.forEach((td) => {
      const card = document.createElement("article");
      card.className = "cf-story-item";
      const countdown = formatCountdown48h(td.due_at, td.created_at);
      const isOverdue = countdown.startsWith("Overdue");
      const about = td.about_person || td.requester_name || "Not specified";
      const ownerKept = td.owner_decision === "kept";

      card.innerHTML = `
        <div class="cf-story-body">
          <div class="cf-story-meta">
            <span class="status-pill ${isOverdue ? "rejected" : "pending_review"}" data-sa-countdown="${esc(td.due_at || td.created_at)}">${esc(countdown)}</span>
            ${ownerKept ? `<span class="cf-tag">Owner kept (reviewable)</span>` : `<span class="cf-tag">${esc(td.request_type === "edit" ? "Edit" : "Removal")}</span>`}
            <span>Board: <strong>${esc(td.board_title || td.board_slug)}</strong> (<code>/b/${esc(td.board_slug)}</code>)</span>
            <span>About: <strong>${esc(about)}</strong></span>
            <span>Requester: ${esc(td.requester_email)}</span>
          </div>
          ${td.story_quote ? `<p class="cf-story-quote">"${esc(td.story_quote)}" <span class="hint">by ${esc(td.story_byline || "Unknown")} (${esc(td.story_status || "")})</span></p>` : ""}
          <p class="cf-story-text"><strong>Reason:</strong> ${esc(td.reason)}</p>
          ${ownerKept && td.resolution_note ? `<p class="cf-story-text"><strong>Owner's written reason:</strong> ${esc(td.resolution_note)}</p>` : ""}
        </div>
        <div class="cf-story-actions"></div>
      `;

      const actions = card.querySelector(".cf-story-actions");
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "btn-danger btn-sm";
      removeBtn.textContent = "Remove story";
      removeBtn.addEventListener("click", async () => {
        const note = await openSuperAdminTakedownDialog({
          title: "Remove story from board and map",
          label: "Audit note (optional)",
          hint: "Removes the story immediately, notifies the requester, and records this in the platform audit log.",
          confirmLabel: "Remove story",
          required: false,
          variant: "danger",
        });
        if (note === null) return;
        try {
          await apiJson(`/api/superadmin/takedowns/${encodeURIComponent(td.id)}/decide`, {
            method: "POST",
            body: JSON.stringify({ decision: "remove", ...(note ? { reason: note } : {}) }),
          });
          await loadOverviewAndAll();
          setBanner(saBanner, "success", "<div>Story removed from board and map, and requester notified.</div>");
        } catch (err) {
          setBanner(saBanner, "error", `<div><strong>Could not remove story:</strong> ${esc(err.message)}</div>`);
        }
      });

      const keepBtn = document.createElement("button");
      keepBtn.type = "button";
      keepBtn.className = "btn-ghost btn-sm";
      keepBtn.textContent = "Keep and reply";
      keepBtn.addEventListener("click", async () => {
        const note = await openSuperAdminTakedownDialog({
          title: "Keep story and reply to requester",
          label: "Written reply to requester",
          hint: "Explain why the story is being kept. This is emailed to the requester and logged in the audit trail.",
          confirmLabel: "Keep story & send reply",
          required: true,
          variant: "primary",
        });
        if (!note) return;
        try {
          await apiJson(`/api/superadmin/takedowns/${encodeURIComponent(td.id)}/decide`, {
            method: "POST",
            body: JSON.stringify({ decision: "keep", reason: note }),
          });
          await loadOverviewAndAll();
          setBanner(saBanner, "success", "<div>Decision saved and reply sent to the requester.</div>");
        } catch (err) {
          setBanner(saBanner, "error", `<div><strong>Could not save decision:</strong> ${esc(err.message)}</div>`);
        }
      });

      actions.append(removeBtn, keepBtn);
      wrap.append(card);
    });
  }

  async function loadTakedowns() {
    const data = await apiJson("/api/superadmin/takedowns").catch(() => ({ takedowns: [] }));
    state.takedowns = data.takedowns || [];
    renderTakedownsQueue();
  }

  // Emergency Story Takedown
  const confirmTakedownDialog = document.getElementById("confirmTakedownDialog");
  document.getElementById("takedownForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const takedownForm = e.currentTarget;
    const storyIdInput = document.getElementById("takedownStoryId");
    const reasonInput = document.getElementById("takedownReason");
    const storyId = storyIdInput.value.trim();
    const reason = reasonInput.value.trim();

    storyIdInput.setCustomValidity(storyId ? "" : "Enter a valid Story UUID.");
    reasonInput.setCustomValidity(reason.length >= 4 ? "" : "Enter a takedown reason (at least 4 characters).");

    if (!takedownForm.checkValidity() || !storyId || reason.length < 4) {
      const firstBad = markFormInvalidFields(takedownForm);
      setBanner(saBanner, "error", "<div>Enter a valid Story UUID and a takedown reason (at least 4 characters).</div>");
      firstBad?.focus();
      return;
    }
    state.pendingTakedown = { storyId, reason };
    document.getElementById("confirmTakedownText").textContent =
      `Permanently delete story ${storyId} and purge its media? Reason: "${reason}".`;
    confirmTakedownDialog.showModal();
  });

  confirmTakedownDialog.addEventListener("close", async () => {
    const choice = confirmTakedownDialog.returnValue;
    confirmTakedownDialog.returnValue = "";
    const req = state.pendingTakedown;
    state.pendingTakedown = null;
    if (choice !== "confirm" || !req) return;

    try {
      await apiJson(`/api/superadmin/stories/${encodeURIComponent(req.storyId)}`, {
        method: "DELETE",
        body: JSON.stringify({ reason: req.reason, confirm: true }),
      });
      const takedownForm = document.getElementById("takedownForm");
      takedownForm.reset();
      resetFormValidation(takedownForm);
      await loadOverviewAndAll();
      setBanner(saBanner, "success", `<div>Emergency takedown completed for ${esc(req.storyId)}.</div>`);
    } catch (err) {
      setBanner(saBanner, "error", `<div><strong>Takedown failed:</strong> ${esc(err.message)}</div>`);
    }
  });

  document.getElementById("overviewBoardsSearchForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    renderBoardsTable();
  });
  document.getElementById("overviewBoardsSearch")?.addEventListener("input", () => {
    renderBoardsTable();
  });
  document.getElementById("auditFilterForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    renderAuditLog();
  });
  document.getElementById("earlyAccessFilters")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-ea-filter]");
    if (!btn) return;
    state.earlyAccessFilter = btn.dataset.eaFilter || "all";
    renderEarlyAccessTable();
  });

  document.getElementById("auditActionFilter")?.addEventListener("change", () => {
    renderAuditLog();
  });

  document.addEventListener("click", async (e) => {
    const viewBoardBtn = e.target.closest("[data-view-board]");
    if (viewBoardBtn) {
      const boardId = viewBoardBtn.dataset.viewBoard;
      state.selectedBoardId = boardId;
      activateTab("tabBoards");
      renderBoardsTable();
      document.getElementById("workspaceDetailPanel")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      return;
    }

    const suspendUserBtn = e.target.closest("[data-suspend-user]");
    if (suspendUserBtn) {
      const userId = suspendUserBtn.dataset.suspendUser;
      const nextStatus = suspendUserBtn.dataset.nextUserStatus;
      const reason = await openSuperAdminTakedownDialog({
        title: nextStatus === "suspended" ? "Suspend account" : "Reactivate account",
        label: "Reason (logged in audit trail)",
        hint: "Explain why this account status is changing.",
        confirmLabel: nextStatus === "suspended" ? "Suspend account" : "Reactivate account",
        required: true,
        variant: nextStatus === "suspended" ? "danger" : "primary",
      });
      if (!reason) return;
      try {
        await apiJson(`/api/superadmin/users/${encodeURIComponent(userId)}`, {
          method: "PATCH",
          body: JSON.stringify({ status: nextStatus, reason, confirm: true }),
        });
        await loadOverviewAndAll();
        setBanner(saBanner, "success", `<div>Account updated to ${esc(nextStatus)}.</div>`);
      } catch (err) {
        setBanner(saBanner, "error", `<div><strong>Could not update account:</strong> ${esc(err.message)}</div>`);
      }
      return;
    }

    const inviteEarlyBtn = e.target.closest("[data-invite-early]");
    if (inviteEarlyBtn) {
      const signupId = inviteEarlyBtn.dataset.inviteEarly;
      inviteEarlyBtn.disabled = true;
      try {
        await apiJson(`/api/superadmin/early-access/${encodeURIComponent(signupId)}/invite`, {
          method: "POST",
        });
        await loadOverviewAndAll();
        setBanner(saBanner, "success", "<div>Early access invite email sent.</div>");
      } catch (err) {
        inviteEarlyBtn.disabled = false;
        setBanner(saBanner, "error", `<div><strong>Could not send invite:</strong> ${esc(err.message)}</div>`);
      }
    }
  });

  if (!session) {
    return;
  }

  await loadOverviewAndAll();
}

if (typeof document !== "undefined") {
  initChrome({ mode: "auto", currentPage: "superadmin.html" });
  init();
}
