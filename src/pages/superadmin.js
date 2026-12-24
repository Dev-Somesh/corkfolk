import {
  isConfigured,
  getSession,
  refreshSession,
  signOut,
} from "/src/lib/auth.js";
import { esc } from "/src/lib/sanitize.js";
import { initChrome } from "/src/lib/chrome.js";
import { authedFetch } from "/src/lib/api.js";
import { openDialog, renderLoadError, roleTagHtml, showToast } from "/src/lib/ui.js";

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

/* ------------------------------------------------------------------ */
/* Small formatting helpers                                            */
/* ------------------------------------------------------------------ */

const GB = 1024 * 1024 * 1024;
const MB = 1024 * 1024;

function trimNum(n, digits = 2) {
  return Number(n.toFixed(digits)).toString();
}

/** "0.31 / 1 GB" style pair, picking one unit for both sides. */
function formatBytePair(used, cap) {
  const unit = Math.max(used, cap) >= GB ? GB : MB;
  const label = unit === GB ? "GB" : "MB";
  return `${trimNum(used / unit)} / ${trimNum(cap / unit)} ${label}`;
}

function formatSize(bytes) {
  const n = Number(bytes || 0);
  if (n >= GB) return `${trimNum(n / GB, 1)} GB`;
  if (n >= MB) return `${trimNum(n / MB, 1)} MB`;
  if (n > 0) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return "0 MB";
}

function isUnlimitedLimit(limit) {
  return limit === null || limit === undefined || Number(limit) < 0 || !Number.isFinite(Number(limit));
}

function usedOfLimit(used, limit, fmt = (v) => String(v)) {
  return isUnlimitedLimit(limit) ? `${fmt(used)} / Unlimited` : `${fmt(used)} / ${fmt(Number(limit))}`;
}

const timeFmt = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const dayFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const fullFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

function startOfDay(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x.getTime();
}

/** "Today, 09:12", "Yesterday", "21 Dec". */
function formatWhen(ts, { withTime = true } = {}) {
  if (!ts) return "Never";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const today = startOfDay(Date.now());
  const day = startOfDay(d);
  if (day === today) return withTime ? `Today, ${timeFmt.format(d)}` : "Today";
  if (day === today - 86400000) return "Yesterday";
  return dayFmt.format(d);
}

/** Short time for activity lists: "09:12", "Yesterday", "21 Dec". */
function formatShort(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  if (startOfDay(d) === startOfDay(Date.now())) return timeFmt.format(d);
  return formatWhen(ts, { withTime: false });
}

function joinedThisWeek(rows, key = "created_at") {
  const weekAgo = Date.now() - 7 * 86400000;
  return rows.filter((r) => {
    const t = new Date(r[key] ?? r.createdAt ?? 0).getTime();
    return Number.isFinite(t) && t >= weekAgo;
  }).length;
}

function plural(n, one, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

function capitalise(s) {
  const t = String(s || "");
  return t ? t[0].toUpperCase() + t.slice(1) : t;
}

function humanAction(action) {
  return capitalise(String(action || "").replace(/[_.:-]+/g, " ").trim());
}

function actionTone(action) {
  const a = String(action || "").toLowerCase();
  if (/(remove|delete|suspend|ban|takedown|reject|decline)/.test(a)) return "sa-pill-red";
  if (/(invite|grant|restore|reactivat|unsuspend)/.test(a)) return "sa-pill-teal";
  if (/(publish|approve|consent|ack)/.test(a)) return "sa-pill-green";
  return "";
}

function planPill(label) {
  const key = String(label || "").toLowerCase();
  const tone = key === "unlimited" ? "sa-pill-deep" : key === "free" ? "" : "sa-pill-teal";
  return `<span class="sa-pill ${tone}">${esc(label)}</span>`;
}

function statusPill(status) {
  const s = String(status || "active").toLowerCase();
  const tone = s === "active" ? "sa-pill-green" : s === "suspended" || s === "banned" ? "sa-pill-red" : "sa-pill-grey";
  return `<span class="sa-pill ${tone}">${esc(capitalise(s.replace(/_/g, " ")))}</span>`;
}

const ICONS = {
  overview: '<path d="M12 14l4-4" /><path d="M3.3 19a9 9 0 1 1 17.4 0" />',
  workspaces: '<rect x="4" y="3" width="16" height="18" rx="2" /><path d="M9 21v-4h6v4" /><path d="M8 7h2M14 7h2M8 11h2M14 11h2" />',
  people: '<circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7" /><path d="M18 14a6.5 6.5 0 0 1 3.5 6" />',
  boards: '<rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" />',
  takedowns: '<path d="M5 21V4" /><path d="M5 4h11l-2 4 2 4H5" />',
  audit: '<path d="M8 3h9a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H8" /><path d="M5 7h0M5 12h0M5 17h0" /><path d="M9 8h6M9 12h6M9 16h4" />',
  "early-access": '<rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" />',
  notifications: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" />',
  shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z" />',
  person: '<circle cx="10" cy="8" r="4" /><path d="M3 20a7 7 0 0 1 14 0" /><path d="M19 8v6M16 11h6" />',
  image: '<rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="m21 17-5-5-9 8" />',
};

function icon(name, size = 18) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.audit}</svg>`;
}

/** Sidebar sections. Every Super Admin control lives here, nowhere else. */
export const SA_SECTIONS = [
  { id: "overview", label: "Overview", panel: "panelOverview" },
  { id: "workspaces", label: "Workspaces", panel: "panelWorkspaces" },
  { id: "people", label: "People", panel: "panelUsers" },
  { id: "boards", label: "Boards", panel: "panelBoards" },
  { id: "takedowns", label: "Takedowns", panel: "panelTakedown" },
  { id: "audit", label: "Audit log", panel: "panelAudit" },
  { id: "early-access", label: "Early access", panel: "panelEarlyAccess" },
];
export const SA_SETTINGS_SECTIONS = [
  { id: "notifications", label: "Notifications", panel: "panelNotifications" },
];

/** Group boards into workspaces (by workspace, falling back to the owner). */
export function groupWorkspaces(boards) {
  const map = new Map();
  for (const b of boards || []) {
    const key = String(b.workspace_id || `owner-${b.created_by}`);
    let ws = map.get(key);
    if (!ws) {
      const unlimited = Boolean(b.owner_unlimited);
      ws = {
        key,
        id: b.workspace_id || null,
        name: b.workspace_name || b.owner_company || b.owner_display_name || b.owner_email || "Workspace",
        ownerUserId: b.created_by,
        ownerEmail: b.owner_email || "",
        ownerName: b.owner_display_name || "",
        unlimited,
        plan: unlimited ? "Unlimited" : capitalise(b.workspace_plan_key || b.owner_plan_tier || "free"),
        workspaceStatus: b.workspace_status || null,
        createdAt: b.workspace_created_at || b.created_at,
        boards: [],
        stories: 0,
        media: 0,
        storage: 0,
        editors: 0,
      };
      map.set(key, ws);
    }
    ws.boards.push(b);
    ws.stories += Number(b.story_count ?? 0);
    ws.media += Number(b.media_count ?? 0);
    ws.storage += Number(b.storage_bytes_used ?? 0);
    ws.editors += Number(b.editor_count ?? 0);
    if (b.created_at && (!ws.createdAt || new Date(b.created_at) < new Date(ws.createdAt))) {
      ws.createdAt = ws.createdAt || b.created_at;
    }
  }
  for (const ws of map.values()) {
    const anyActive = ws.boards.some((b) => (b.status || "active") === "active");
    ws.status = ws.workspaceStatus === "suspended" || !anyActive ? "suspended" : "active";
  }
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

async function init(chromeReady) {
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

  // Signed-out visitors go to sign-in before anything shows.
  if (!session && isConfigured()) {
    window.location.replace("/login.html?next=" + encodeURIComponent("/superadmin.html"));
    return;
  }

  if (!session) {
    if (!isConfigured() && authPrompt) {
      authPrompt.innerHTML =
        '<div><strong>Accounts open soon:</strong> Hosted accounts are not switched on here yet.<div class="cf-actions-row"><a class="btn-primary" href="/index.html">Back home</a></div></div>';
    }
    authPrompt.hidden = false;
    return;
  }

  const state = {
    overview: null,
    users: [],
    boards: [],
    workspaces: [],
    takedowns: [],
    earlyAccess: [],
    earlyAccessCounts: { all: 0, waiting: 0, invited: 0, joined: 0, active: 0 },
    earlyAccessFilter: "waiting",
    eaSelected: new Set(),
    selectedTakedownId: null,
    pendingTakedown: null,
    auditPage: 0,
    refreshedAt: null,
    notif: null,
    me: null,
    loaded: false,
  };

  /* ---------------- Navigation ---------------- */

  const allSections = [...SA_SECTIONS, ...SA_SETTINGS_SECTIONS];

  function badgeFor(id) {
    switch (id) {
      case "workspaces": return { n: state.workspaces.length };
      case "people": return { n: state.users.length };
      case "boards": return { n: state.boards.length };
      case "takedowns": return { n: state.takedowns.length, danger: state.takedowns.length > 0, hideZero: true };
      case "audit": return { n: (state.overview?.auditLog || []).length, hideZero: true };
      case "early-access": return { n: state.earlyAccessCounts.waiting ?? 0 };
      default: return null;
    }
  }

  function badgeHtml(id) {
    const b = badgeFor(id);
    if (!b || !state.loaded || (b.hideZero && !b.n)) return "";
    const label = id === "takedowns" ? `${b.n} open` : `${b.n}`;
    return `<span class="sa-badge${b.danger ? " sa-badge-danger" : ""}" aria-label="${esc(label)}">${esc(String(b.n))}</span>`;
  }

  function currentRoute() {
    const raw = decodeURIComponent(window.location.hash.replace(/^#/, ""));
    if (raw.startsWith("workspace/")) return { section: "workspaces", panel: "workspace", key: raw.slice(10) };
    const found = allSections.find((s) => s.id === raw);
    return { section: found ? found.id : "overview", panel: found ? found.id : "overview" };
  }

  function renderNav() {
    const route = currentRoute();
    const link = (s, cls) =>
      `<a class="${cls}" href="#${s.id}" data-section="${s.id}"${route.section === s.id ? ' aria-current="page"' : ""}>${cls === "sa-nav-link" ? icon(s.id) : ""}<span class="sa-nav-label">${esc(s.label)}</span>${badgeHtml(s.id)}</a>`;
    document.getElementById("saNav").innerHTML = SA_SECTIONS.map((s) => link(s, "sa-nav-link")).join("");
    document.getElementById("saNavSettings").innerHTML = SA_SETTINGS_SECTIONS.map((s) => link(s, "sa-nav-link")).join("");
    document.getElementById("saTabs").innerHTML = allSections.map((s) => link(s, "sa-tab")).join("");
    const dot = document.getElementById("saBellDot");
    if (dot) dot.hidden = state.takedowns.length === 0;
    const bell = document.getElementById("saBell");
    if (bell) bell.setAttribute("aria-label", state.takedowns.length ? `Takedown requests, ${state.takedowns.length} open` : "Takedown requests");
    document.querySelector("#saTabs [aria-current='page']")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }

  function showRoute() {
    const route = currentRoute();
    document.querySelectorAll(".sa-panel").forEach((p) => {
      p.hidden = p.dataset.panel !== route.panel;
    });
    if (route.panel === "workspace") renderWorkspaceDetail(route.key);
    if (route.panel === "notifications" && !state.notif) loadNotifications();
    renderNav();
  }

  window.addEventListener("hashchange", () => {
    showRoute();
    closeSidebar(false);
    document.querySelector(".sa-main")?.scrollTo?.(0, 0);
    window.scrollTo(0, 0);
  });

  /* Mobile sidebar drawer */
  const sidebar = document.getElementById("saSidebar");
  const scrim = document.getElementById("saScrim");
  let menuBtn = null;
  function openSidebar() {
    sidebar.classList.add("is-open");
    scrim.hidden = false;
    menuBtn?.setAttribute("aria-expanded", "true");
    sidebar.querySelector("a, button")?.focus();
  }
  function closeSidebar(restore = true) {
    if (!sidebar.classList.contains("is-open")) return;
    sidebar.classList.remove("is-open");
    scrim.hidden = true;
    menuBtn?.setAttribute("aria-expanded", "false");
    if (restore) menuBtn?.focus();
  }
  scrim.addEventListener("click", () => closeSidebar());
  document.getElementById("saSidebarClose")?.addEventListener("click", () => closeSidebar());
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeSidebar();
  });

  chromeReady.then(({ me } = {}) => {
    state.me = me || null;
    menuBtn = document.getElementById("saMenuBtn");
    menuBtn?.addEventListener("click", () => (sidebar.classList.contains("is-open") ? closeSidebar() : openSidebar()));
    renderSideAccount();
    renderNav();
  }).catch(() => {});

  function renderSideAccount() {
    const el = document.getElementById("saSideAccount");
    const acc = state.me?.account;
    if (!el || !acc) return;
    const name = acc.displayName || acc.email?.split("@")[0] || "Account";
    el.innerHTML = `
      <span class="sa-side-cap">Account</span>
      <div class="sa-who">${esc(name)}<span>${esc(acc.email || "")}</span><span>${roleTagHtml("super_admin")}</span></div>
      <a class="sa-nav-link" href="/workspace.html#settings">Profile and settings</a>
      ${state.me?.activeWorkspace ? '<a class="sa-nav-link" href="/workspace.html">Open my workspace</a>' : ""}
      <button type="button" class="sa-nav-link" id="saSideSignOut">Sign out</button>
    `;
    document.getElementById("saSideSignOut")?.addEventListener("click", async () => {
      await signOut().catch(() => {});
      window.location.assign("/login.html?next=/superadmin.html");
    });
  }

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

  /* ---------------- Overview ---------------- */

  function renderRefreshed() {
    const text = (() => {
      if (!state.refreshedAt) return "Loading…";
      const mins = Math.floor((Date.now() - state.refreshedAt) / 60000);
      if (mins < 1) return "Last refreshed just now.";
      return `Last refreshed ${plural(mins, "minute")} ago.`;
    })();
    document.querySelectorAll("[data-refreshed]").forEach((el) => {
      el.textContent = text;
    });
  }
  setInterval(renderRefreshed, 30000);

  function gaugeCard(label, item, fallbackCap) {
    const used = Number(item?.usedBytes ?? item?.used ?? 0);
    const cap = Number(item?.capBytes ?? item?.limitBytes ?? item?.limit ?? fallbackCap);
    const pct = Number(item?.pct ?? Math.round((used / Math.max(1, cap)) * 1000) / 10);
    const clamped = Math.min(100, Math.max(0, pct));
    const tone = clamped >= 95 ? "danger" : clamped >= 80 ? "warn" : "";
    return `
      <div class="sa-stat">
        <span class="sa-stat-label">${esc(label)}</span>
        <span class="sa-stat-value">${esc(formatBytePair(used, cap))}</span>
        <div class="sa-bar ${tone}" role="img" aria-label="${esc(label)} ${clamped}% of capacity"><span style="width:${clamped}%"></span></div>
        <span class="sa-stat-sub">${esc(trimNum(clamped, 1))}% of capacity</span>
      </div>`;
  }

  function renderOverview() {
    const ov = state.overview || {};
    const cap = ov.capacity || {};
    const wss = state.workspaces;
    const free = wss.filter((w) => !w.unlimited && w.plan.toLowerCase() === "free").length;
    const unlimited = wss.filter((w) => w.unlimited).length;
    const paid = wss.length - free - unlimited;
    const activePeople = state.users.filter((u) => (u.status || "active") === "active").length;
    const joined = joinedThisWeek(state.users);

    document.getElementById("ovStats").innerHTML = `
      <div class="sa-stat">
        <span class="sa-stat-label">Workspaces</span>
        <span class="sa-stat-value">${wss.length}</span>
        <span class="sa-stat-sub">${free} free, ${paid} paid${unlimited ? `, ${unlimited} unlimited` : ""}</span>
      </div>
      <div class="sa-stat">
        <span class="sa-stat-label">Active people</span>
        <span class="sa-stat-value">${activePeople}</span>
        <span class="sa-stat-sub">${joined} joined this week</span>
      </div>
      ${gaugeCard("Database storage", cap.db, 1073741824)}
      ${gaugeCard("Photo storage", cap.storage, 5368709120)}
    `;

    // Egress and threshold alerts keep their existing behaviour.
    const eg = cap.egress || {};
    const egUsed = Number(eg.usedBytes ?? 0);
    const egCap = Number(eg.capBytes ?? 5368709120);
    const egPct = Math.min(100, Number(eg.pct ?? Math.round((egUsed / Math.max(1, egCap)) * 1000) / 10));
    document.getElementById("capacityGauges").innerHTML = `
      <div class="sa-gauge">
        <span>Monthly photo traffic</span>
        <strong>${esc(formatBytePair(egUsed, egCap))}</strong>
        <div class="sa-bar ${egPct >= 80 ? "warn" : ""}"><span style="width:${egPct}%"></span></div>
        <span class="sa-muted">${esc(trimNum(egPct, 1))}% of capacity</span>
      </div>
      <div class="sa-gauge">
        <span>Stories</span>
        <strong>${esc(String(ov.totals?.stories ?? ov.totals?.storiesTotal ?? 0))}</strong>
        <span class="sa-muted">${esc(String(ov.totals?.pendingStories ?? 0))} waiting for review</span>
      </div>
      <div class="sa-gauge">
        <span>Accounts</span>
        <strong>${esc(String(ov.totals?.users ?? state.users.length))}</strong>
        <span class="sa-muted">Across ${plural(Number(ov.totals?.boards ?? state.boards.length), "board")}</span>
      </div>
    `;
    renderAlerts();
    renderTakedownAlert();
    renderOverviewWorkspaces();
    renderActivity();
    renderRefreshed();
  }

  function renderTakedownAlert() {
    const items = state.takedowns;
    const alert = document.getElementById("saTakedownAlert");
    if (!items.length) {
      alert.hidden = true;
      return;
    }
    const oldest = items[0];
    const left = formatCountdown48h(oldest.due_at, oldest.created_at);
    document.getElementById("saTakedownAlertTitle").textContent =
      `${items.length} takedown ${items.length === 1 ? "request" : "requests"} waiting.`;
    document.getElementById("saTakedownAlertText").textContent =
      `The oldest is for a story on ${oldest.board_title || oldest.board_slug}: ${left.toLowerCase()}. Tap to review.`;
    alert.hidden = false;
  }

  function renderAlerts() {
    const alerts = state.overview?.alerts || [];
    const feed = document.getElementById("alertsFeed");
    if (!alerts.length) {
      feed.innerHTML = '<p class="sa-muted" style="margin:0">No alerts at 80% or above.</p>';
      return;
    }
    feed.innerHTML = alerts.map((a) => {
      const ackAt = a.acknowledgedAt ?? a.acknowledged_at;
      return `
        <div class="sa-alert-row">
          <span><span class="sa-pill ${a.severity === "critical" ? "sa-pill-red" : ""}">${esc(capitalise(a.severity || "warning"))}</span> ${esc(a.message || a.alertKey || a.alert_key || "")}</span>
          ${ackAt
            ? '<span class="sa-pill sa-pill-green">Acknowledged</span>'
            : `<button type="button" class="sa-btn sa-btn-ghost sa-btn-sm" data-ack-alert="${esc(a.id)}">Acknowledge</button>`}
        </div>`;
    }).join("");
  }

  function workspaceRowsHtml(list) {
    return `
      <table class="sa-table">
        <thead><tr><th scope="col">Workspace</th><th scope="col">Owner</th><th scope="col">Plan</th><th scope="col">Boards</th><th scope="col">Stories</th><th scope="col">Storage</th><th scope="col"><span class="sa-visually-hidden">Actions</span></th></tr></thead>
        <tbody>
          ${list.map((w) => `
            <tr>
              <th scope="row">${esc(w.name)}${w.status === "suspended" ? ' <span class="sa-pill sa-pill-red">Suspended</span>' : ""}</th>
              <td data-label="Owner">${esc(w.ownerEmail)}</td>
              <td data-label="Plan">${planPill(w.plan)}</td>
              <td data-label="Boards" class="sa-num">${w.boards.length}</td>
              <td data-label="Stories" class="sa-num">${w.stories}</td>
              <td data-label="Storage" class="sa-num">${esc(formatSize(w.storage))}</td>
              <td class="sa-end sa-no-label"><a class="sa-action" href="#workspace/${encodeURIComponent(w.key)}" aria-label="Open ${esc(w.name)}">Open</a></td>
            </tr>`).join("")}
        </tbody>
      </table>
      <ul class="sa-mlist">
        ${list.map((w) => `
          <li><a href="#workspace/${encodeURIComponent(w.key)}">
            <span class="sa-mlist-main">
              <strong>${esc(w.name)}</strong>
              <span>${esc(w.ownerEmail)}</span>
              <span class="sa-mlist-meta">${esc(plural(w.boards.length, "board"))} · ${esc(plural(w.stories, "story", "stories"))} · ${esc(formatSize(w.storage))}</span>
            </span>
            ${w.status === "suspended" ? '<span class="sa-pill sa-pill-red">Suspended</span>' : planPill(w.plan)}
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="9 6 15 12 9 18" /></svg>
          </a></li>`).join("")}
      </ul>`;
  }

  function filterWorkspaces(q, status = "") {
    const query = String(q || "").trim().toLowerCase();
    return state.workspaces.filter((w) => {
      if (status && w.status !== status) return false;
      if (!query) return true;
      return [w.name, w.ownerEmail, w.ownerName, ...w.boards.map((b) => `${b.title} ${b.slug}`)].join(" ").toLowerCase().includes(query);
    });
  }

  function renderOverviewWorkspaces() {
    const wrap = document.getElementById("overviewWorkspacesWrap");
    const q = document.getElementById("overviewBoardsSearch").value;
    const list = filterWorkspaces(q);
    if (!state.workspaces.length) {
      wrap.innerHTML = '<p class="sa-empty">No workspaces yet. They show up here once someone creates a board.</p>';
      return;
    }
    if (!list.length) {
      wrap.innerHTML = '<p class="sa-empty">No workspaces match that search.</p>';
      return;
    }
    wrap.innerHTML = workspaceRowsHtml(list.slice(0, 8));
  }

  function renderWorkspacesPanel() {
    const wrap = document.getElementById("workspacesWrap");
    const list = filterWorkspaces(document.getElementById("wsSearch").value, document.getElementById("wsStatusFilter").value);
    document.getElementById("wsCountHeading").textContent = plural(list.length, "workspace");
    if (!state.workspaces.length) {
      wrap.innerHTML = '<p class="sa-empty">No workspaces yet.</p>';
      return;
    }
    wrap.innerHTML = list.length ? workspaceRowsHtml(list) : '<p class="sa-empty">No workspaces match these filters.</p>';
  }

  function auditTarget(r) {
    const meta = r.meta || {};
    const title = meta.title || meta.boardTitle || meta.board_title || meta.email || meta.storyQuote || "";
    const type = String(r.targetType ?? r.target_type ?? "").replace(/_/g, " ");
    if (title) return `${capitalise(type)} ${title}`.trim();
    const id = String(r.targetId ?? r.target_id ?? "");
    return `${capitalise(type)} ${id.length > 12 ? `${id.slice(0, 8)}…` : id}`.trim();
  }

  function auditIcon(action) {
    const a = String(action || "").toLowerCase();
    if (a.includes("takedown") || a.includes("story")) return "takedowns";
    if (a.includes("invite") || a.includes("user") || a.includes("account")) return "person";
    if (a.includes("media") || a.includes("photo")) return "image";
    return "shield";
  }

  function renderActivity() {
    const rows = (state.overview?.auditLog || []).slice(0, 5);
    const wrap = document.getElementById("ovActivityWrap");
    if (!rows.length) {
      wrap.innerHTML = '<p class="sa-empty">Nothing yet. Super Admin changes and decisions show up here.</p>';
      return;
    }
    wrap.innerHTML = `<ul class="sa-activity">${rows.map((r) => {
      const actor = r.actorEmail ?? r.actor_email ?? "Someone";
      const ts = r.createdAt ?? r.created_at;
      return `<li>${icon(auditIcon(r.action))}<span class="sa-act-text">${esc(actor)}: ${esc(humanAction(r.action).toLowerCase())}, ${esc(auditTarget(r))}</span><time datetime="${esc(ts || "")}">${esc(formatShort(ts))}</time></li>`;
    }).join("")}</ul>`;
  }

  /* ---------------- Audit log ---------------- */

  const AUDIT_PAGE = 20;
  function renderAuditLog() {
    const allRows = state.overview?.auditLog || state.overview?.audit_log || [];
    const actionFilter = document.getElementById("auditActionFilter");
    if (actionFilter && actionFilter.options.length <= 1 && allRows.length > 0) {
      Array.from(new Set(allRows.map((r) => r.action).filter(Boolean))).sort().forEach((act) => {
        const opt = document.createElement("option");
        opt.value = act;
        opt.textContent = humanAction(act);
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

    document.getElementById("auditCountHeading").textContent = plural(rows.length, "entry", "entries");
    const pages = Math.max(1, Math.ceil(rows.length / AUDIT_PAGE));
    state.auditPage = Math.min(state.auditPage, pages - 1);
    const start = state.auditPage * AUDIT_PAGE;
    const pageRows = rows.slice(start, start + AUDIT_PAGE);
    document.getElementById("auditShowing").textContent = rows.length ? `Showing ${start + 1} to ${start + pageRows.length}` : "";
    const pager = document.getElementById("auditPager");
    pager.innerHTML = pages > 1
      ? `<button type="button" class="sa-action" data-audit-page="${state.auditPage - 1}" ${state.auditPage === 0 ? "disabled" : ""}>Previous</button>
         ${Array.from({ length: pages }, (_, i) => `<button type="button" class="sa-action" data-audit-page="${i}" ${i === state.auditPage ? 'aria-current="page" disabled' : ""}>${i + 1}</button>`).join("")}
         <button type="button" class="sa-action" data-audit-page="${state.auditPage + 1}" ${state.auditPage >= pages - 1 ? "disabled" : ""}>Next</button>`
      : "";

    const wrap = document.getElementById("auditTableWrap");
    if (!allRows.length) {
      wrap.innerHTML = '<p class="sa-empty">No entries yet.</p>';
      return;
    }
    if (!rows.length) {
      wrap.innerHTML = '<p class="sa-empty">No entries match these filters.</p>';
      return;
    }
    wrap.innerHTML = `
      <table class="sa-table">
        <thead><tr><th scope="col">Time</th><th scope="col">Actor</th><th scope="col">Action</th><th scope="col">Target</th><th scope="col">Details</th></tr></thead>
        <tbody>
          ${pageRows.map((r) => {
            const ts = r.createdAt ?? r.created_at ?? "";
            const actor = r.actorEmail ?? r.actor_email ?? r.actorUserId ?? r.actor_user_id ?? "";
            const meta = r.meta && typeof r.meta === "object" ? r.meta : null;
            const details = meta
              ? Object.entries(meta).slice(0, 3).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join(", ")
              : "";
            return `
              <tr>
                <th scope="row" class="sa-num">${ts ? esc(`${dayFmt.format(new Date(ts))}, ${timeFmt.format(new Date(ts))}`) : ""}</th>
                <td data-label="Actor">${esc(actor)}</td>
                <td data-label="Action"><span class="sa-pill ${actionTone(r.action)}">${esc(humanAction(r.action))}</span></td>
                <td data-label="Target">${esc(auditTarget(r))}</td>
                <td data-label="Details"><span class="sa-mono">${esc(details.length > 120 ? `${details.slice(0, 120)}…` : details)}</span></td>
              </tr>`;
          }).join("")}
        </tbody>
      </table>`;
  }

  document.getElementById("auditPager").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-audit-page]");
    if (!btn || btn.disabled) return;
    state.auditPage = Math.max(0, Number(btn.dataset.auditPage));
    renderAuditLog();
  });

  /* ---------------- People ---------------- */

  function renderUsersTable() {
    const wrap = document.getElementById("usersTableWrap");
    document.getElementById("usersCountHeading").textContent = plural(state.users.length, "person", "people");
    document.getElementById("usersJoinedNote").textContent = state.users.length ? `${joinedThisWeek(state.users)} joined this week` : "";
    if (!state.users.length) {
      wrap.innerHTML = '<p class="sa-empty">No accounts match these filters.</p>';
      return;
    }
    wrap.innerHTML = `
      <table class="sa-table">
        <thead><tr><th scope="col">Person</th><th scope="col">Workspace</th><th scope="col">Plan</th><th scope="col">Last sign-in</th><th scope="col">Status</th><th scope="col"><span class="sa-visually-hidden">Actions</span></th></tr></thead>
        <tbody>
          ${state.users.map((u) => {
            const userId = u.userId ?? u.user_id;
            const plan = u.unlimited ? "Unlimited" : capitalise(u.planTier ?? u.plan_tier ?? "free");
            const status = u.status || "active";
            const boardCount = u.boardCount ?? u.board_count ?? 0;
            const lastActive = u.lastActiveAt ?? u.last_active_at ?? null;
            const workspaceLabel = u.companyName ?? u.company_name ?? plural(Number(boardCount), "board");
            const displayName = u.displayName ?? u.display_name ?? "";
            const name = displayName || u.email || userId;
            const toggle = status === "banned"
              ? ""
              : status === "active"
                ? `<button type="button" class="sa-action sa-action-danger" data-suspend-user="${esc(userId)}" data-next-user-status="suspended" data-user-name="${esc(name)}">Suspend</button>`
                : `<button type="button" class="sa-action" data-suspend-user="${esc(userId)}" data-next-user-status="active" data-user-name="${esc(name)}">Restore</button>`;
            return `
              <tr>
                <th scope="row">${esc(name)}${displayName ? `<span class="sa-cell-sub">${esc(u.email || "")}</span>` : ""}</th>
                <td data-label="Workspace">${esc(workspaceLabel)}</td>
                <td data-label="Plan">${planPill(plan)}</td>
                <td data-label="Last sign-in">${esc(formatWhen(lastActive))}</td>
                <td data-label="Status">${statusPill(status)}</td>
                <td class="sa-no-label"><div class="sa-row-actions">
                  <button type="button" class="sa-action" data-edit-user="${esc(userId)}">Plan and limits</button>
                  ${toggle}
                </div></td>
              </tr>`;
          }).join("")}
        </tbody>
      </table>`;
  }

  /* ---------------- Boards ---------------- */

  function renderBoardsTable() {
    const wrap = document.getElementById("boardsTableWrap");
    document.getElementById("boardsCountHeading").textContent = plural(state.boards.length, "board");
    if (!state.boards.length) {
      wrap.innerHTML = '<p class="sa-empty">No boards match these filters.</p>';
      return;
    }
    wrap.innerHTML = `
      <table class="sa-table">
        <thead><tr><th scope="col">Board</th><th scope="col">Workspace</th><th scope="col">Visibility</th><th scope="col">Stories</th><th scope="col">Storage</th><th scope="col">Status</th><th scope="col"><span class="sa-visually-hidden">Actions</span></th></tr></thead>
        <tbody>
          ${state.boards.map((b) => {
            const status = b.status || "active";
            const stories = b.storyCount ?? b.story_count ?? 0;
            const storage = b.storageBytesUsed ?? b.storage_bytes_used ?? 0;
            const indexing = b.allowIndexing ?? b.allow_indexing;
            const storyLimit = b.quota?.stories?.limit;
            const wsName = b.workspace_name || b.owner_company || b.owner_email || "";
            return `
              <tr>
                <th scope="row">${esc(b.title || b.slug)}<span class="sa-cell-sub">/b/${esc(b.slug)}</span></th>
                <td data-label="Workspace">${esc(wsName)}</td>
                <td data-label="Visibility"><span class="sa-pill ${b.visibility === "public" ? "sa-pill-teal" : "sa-pill-grey"}">${esc(capitalise(b.visibility || "unlisted"))}</span>${indexing ? ' <span class="sa-muted">indexed</span>' : ""}</td>
                <td data-label="Stories" class="sa-num">${esc(storyLimit === undefined ? String(stories) : usedOfLimit(stories, storyLimit))}</td>
                <td data-label="Storage" class="sa-num">${esc(formatSize(storage))}</td>
                <td data-label="Status">${statusPill(status)}</td>
                <td class="sa-no-label"><div class="sa-row-actions">
                  <a class="sa-action" href="/b/${encodeURIComponent(b.slug)}" target="_blank" rel="noopener">Open</a>
                  <button type="button" class="sa-action" data-edit-board="${esc(b.id)}">Manage</button>
                  <button type="button" class="sa-action ${status === "active" ? "sa-action-danger" : ""}" data-toggle-board-status="${esc(b.id)}" data-next-status="${status === "active" ? "suspended" : "active"}">${status === "active" ? "Suspend" : "Restore"}</button>
                </div></td>
              </tr>`;
          }).join("")}
        </tbody>
      </table>`;
  }

  /* ---------------- Workspace detail ---------------- */

  function renderWorkspaceDetail(key) {
    const panel = document.getElementById("workspaceDetailPanel");
    if (!state.loaded) {
      panel.innerHTML = '<p class="sa-muted">Loading…</p>';
      return;
    }
    const ws = state.workspaces.find((w) => w.key === key);
    if (!ws) {
      panel.innerHTML = `
        <div class="sa-head"><div><span class="sa-crumb"><a href="#workspaces">Workspaces</a></span><h2 class="sa-title" id="wdTitle">Workspace not found</h2>
        <p class="sa-sub">It may have been removed, or it has no boards yet.</p></div></div>`;
      return;
    }
    const owner = state.users.find((u) => (u.userId ?? u.user_id) === ws.ownerUserId) || null;
    const limits = owner?.effectiveLimits || null;
    const unlimited = ws.unlimited || Boolean(owner?.unlimited);
    const maxPct = (metric) => Math.max(0, ...ws.boards.map((b) => Number(b.quota?.[metric]?.pct ?? 0)));
    const statCard = (label, value, pct, sub) => {
      const clamped = Math.min(100, Math.max(0, pct));
      const tone = clamped >= 95 ? "danger" : clamped >= 80 ? "warn" : "";
      return `
        <div class="sa-stat">
          <span class="sa-stat-label">${esc(label)}</span>
          <span class="sa-stat-value">${esc(value)}</span>
          ${unlimited ? "" : `<div class="sa-bar ${tone}"><span style="width:${clamped}%"></span></div>`}
          <span class="sa-stat-sub">${esc(sub)}</span>
        </div>`;
    };
    const boardLimit = limits?.maxBoards;
    const boardsPct = unlimited || !boardLimit ? 0 : Math.round((ws.boards.length / boardLimit) * 100);
    const perBoard = (lim, fmt = (v) => String(v)) => (unlimited || isUnlimitedLimit(lim) ? "Unlimited on this plan" : `Up to ${fmt(lim)} per board`);
    const anyActive = ws.status === "active";
    const ownerLast = owner ? formatWhen(owner.lastActiveAt ?? owner.last_active_at) : "";

    panel.innerHTML = `
      <div class="sa-panel">
      <div class="sa-head">
        <div>
          <span class="sa-crumb"><a href="#workspaces">Workspaces</a> / ${esc(ws.name)}</span>
          <h2 class="sa-title" id="wdTitle">${esc(ws.name)}</h2>
          <p class="sa-sub">Owned by ${esc(ws.ownerEmail)}.${ws.createdAt ? ` Created ${esc(fullFmt.format(new Date(ws.createdAt)))}.` : ""}</p>
        </div>
        <div class="sa-head-actions">
          ${ws.ownerEmail ? `<a class="sa-btn sa-btn-ghost" href="mailto:${esc(ws.ownerEmail)}">Email owner</a>` : ""}
          <button type="button" class="sa-btn sa-btn-primary" ${owner ? `data-edit-user="${esc(ws.ownerUserId)}"` : 'disabled title="Owner account not in the current People list"'}>Change plan</button>
        </div>
      </div>
      <div class="sa-meta-row">
        ${planPill(unlimited ? "Unlimited plan" : `${ws.plan} plan`)}
        ${statusPill(ws.status)}
        <span>${esc(plural(ws.boards.length, "board"))}</span><span aria-hidden="true">·</span>
        <span>${esc(plural(ws.stories, "story", "stories"))}</span>
        ${ownerLast ? `<span aria-hidden="true">·</span><span>Owner last signed in ${esc(ownerLast.toLowerCase())}</span>` : ""}
      </div>
      <div class="sa-stats">
        ${statCard("Boards", usedOfLimit(ws.boards.length, unlimited ? -1 : boardLimit), boardsPct, unlimited ? "Unlimited on this plan" : boardLimit ? `${boardsPct}% of plan` : "Plan limit not loaded")}
        ${statCard("Stories", String(ws.stories), maxPct("stories"), perBoard(limits?.maxStoriesPerBoard))}
        ${statCard("Photo storage", formatSize(ws.storage), maxPct("storageBytes"), perBoard(limits?.maxStorageBytes, formatSize))}
        ${statCard("Editors", String(ws.editors), maxPct("editors"), perBoard(limits?.maxEditorsPerBoard))}
      </div>
      <div class="sa-two">
        <section class="sa-card" aria-labelledby="wdBoardsHeading">
          <div class="sa-card-head"><h2 id="wdBoardsHeading">Boards</h2></div>
          <table class="sa-table">
            <thead><tr><th scope="col">Board</th><th scope="col">Stories</th><th scope="col">Visibility</th><th scope="col"><span class="sa-visually-hidden">Actions</span></th></tr></thead>
            <tbody>${ws.boards.map((b) => `
              <tr>
                <th scope="row">${esc(b.title || b.slug)}${(b.status || "active") !== "active" ? ' <span class="sa-pill sa-pill-red">Suspended</span>' : ""}</th>
                <td data-label="Stories" class="sa-num">${esc(String(b.story_count ?? 0))}</td>
                <td data-label="Visibility"><span class="sa-pill ${b.visibility === "public" ? "sa-pill-teal" : "sa-pill-grey"}">${esc(capitalise(b.visibility || "unlisted"))}</span></td>
                <td class="sa-no-label"><div class="sa-row-actions">
                  <a class="sa-action" href="/b/${encodeURIComponent(b.slug)}" target="_blank" rel="noopener">Open</a>
                  <button type="button" class="sa-action" data-edit-board="${esc(b.id)}">Manage</button>
                </div></td>
              </tr>`).join("")}</tbody>
          </table>
        </section>
        <section class="sa-card" aria-labelledby="wdPeopleHeading">
          <div class="sa-card-head"><h2 id="wdPeopleHeading">Owner</h2><span class="sa-muted">${esc(plural(ws.editors, "editor"))} across boards</span></div>
          <table class="sa-table">
            <thead><tr><th scope="col">Person</th><th scope="col">Role</th><th scope="col">Last sign-in</th></tr></thead>
            <tbody><tr>
              <th scope="row">${esc(ws.ownerName || ws.ownerEmail)}${ws.ownerName ? `<span class="sa-cell-sub">${esc(ws.ownerEmail)}</span>` : ""}</th>
              <td data-label="Role">${roleTagHtml("owner")}</td>
              <td data-label="Last sign-in">${esc(ownerLast || "Not known")}</td>
            </tr></tbody>
          </table>
        </section>
      </div>
      <section class="sa-danger" aria-labelledby="wdDangerHeading">
        <h2 id="wdDangerHeading">${'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12" y2="17" /></svg>'}Danger zone</h2>
        <div class="sa-danger-grid">
          <div>
            <h3>${anyActive ? "Suspend this workspace" : "Restore this workspace"}</h3>
            <p>${anyActive
              ? `${ws.boards.length === 1 ? "Its board goes" : `All ${ws.boards.length} boards go`} offline. Nothing is deleted, and you can restore it at any time. We'll note this in the audit log.`
              : "Its boards come back online with the settings they had before."}</p>
          </div>
          <div>
            <label for="wdConfirm">Type ${esc(ws.name)} to confirm</label>
            <input id="wdConfirm" type="text" autocomplete="off" spellcheck="false" />
          </div>
          <button type="button" id="wdSuspendBtn" class="sa-btn ${anyActive ? "sa-btn-danger" : "sa-btn-primary"}" disabled data-next-status="${anyActive ? "suspended" : "active"}">${anyActive ? "Suspend workspace" : "Restore workspace"}</button>
        </div>
      </section>
      </div>`;

    const input = document.getElementById("wdConfirm");
    const btn = document.getElementById("wdSuspendBtn");
    input.addEventListener("input", () => {
      btn.disabled = input.value.trim() !== ws.name.trim();
    });
    btn.addEventListener("click", async () => {
      if (input.value.trim() !== ws.name.trim()) return;
      btn.disabled = true;
      const next = btn.dataset.nextStatus;
      const targets = ws.boards.filter((b) => (b.status || "active") !== next);
      let failed = 0;
      for (const b of targets) {
        try {
          await apiJson(`/api/superadmin/boards/${encodeURIComponent(b.id)}`, {
            method: "PATCH",
            body: JSON.stringify({ status: next }),
          });
        } catch {
          failed += 1;
        }
      }
      await loadOverviewAndAll();
      if (failed) {
        setBanner(saBanner, "error", `<div><strong>Some boards didn't change:</strong> ${failed} of ${targets.length} failed. Try again.</div>`);
      } else {
        setBanner(saBanner, "success", `<div>${esc(ws.name)} is now ${next === "suspended" ? "suspended" : "active again"}.</div>`);
      }
    });
  }

  /* ---------------- Early access ---------------- */

  function canInviteNow(r) {
    if (!r.invited_at) return true;
    return Date.now() - new Date(r.invited_at).getTime() >= 24 * 3600 * 1000;
  }

  function eaVisibleRows() {
    const allRows = Array.isArray(state.earlyAccess) ? state.earlyAccess : [];
    const q = (document.getElementById("eaSearch")?.value || "").trim().toLowerCase();
    return allRows.filter((r) => {
      const st = r.status || (r.invited_at ? "invited" : "waiting");
      if (state.earlyAccessFilter !== "all" && st !== state.earlyAccessFilter) return false;
      if (q && !`${r.email} ${r.name || ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function renderEarlyAccessTable() {
    const counts = state.earlyAccessCounts || { all: 0, waiting: 0, invited: 0, joined: 0, active: 0 };
    const labels = { all: "All", waiting: "Waiting", invited: "Invited", joined: "Joined", active: "Active" };
    document.querySelectorAll("[data-ea-filter]").forEach((btn) => {
      const key = btn.dataset.eaFilter;
      btn.textContent = `${labels[key] || key} (${counts[key] ?? 0})`;
      btn.setAttribute("aria-pressed", state.earlyAccessFilter === key ? "true" : "false");
    });

    const rows = eaVisibleRows();
    const invitable = new Set(rows.filter(canInviteNow).map((r) => r.id));
    for (const id of Array.from(state.eaSelected)) if (!invitable.has(id)) state.eaSelected.delete(id);

    const sel = state.eaSelected.size;
    const bulkBtn = document.getElementById("eaInviteSelectedBtn");
    bulkBtn.disabled = sel === 0;
    bulkBtn.textContent = sel ? `Invite selected (${sel})` : "Invite selected";
    document.getElementById("eaSelectedNote").textContent = sel ? `${sel} selected` : "";
    document.getElementById("eaCountHeading").textContent =
      `${rows.length} ${state.earlyAccessFilter === "all" ? (rows.length === 1 ? "sign-up" : "sign-ups") : labels[state.earlyAccessFilter].toLowerCase()}`;
    document.getElementById("eaShowing").textContent = `Showing ${rows.length} of ${counts.all ?? state.earlyAccess.length}`;

    const wrap = document.getElementById("earlyAccessTableWrap");
    if (!state.earlyAccess.length) {
      wrap.innerHTML = '<p class="sa-empty">No one has asked for early access yet.</p>';
      return;
    }
    if (!rows.length) {
      wrap.innerHTML = '<p class="sa-empty">No sign-ups in this view.</p>';
      return;
    }
    const allChecked = invitable.size > 0 && Array.from(invitable).every((id) => state.eaSelected.has(id));
    wrap.innerHTML = `
      <table class="sa-table">
        <thead><tr>
          <th scope="col" class="sa-check-cell"><input type="checkbox" class="sa-check" id="eaSelectAll" aria-label="Select everyone who can be invited" ${allChecked ? "checked" : ""} ${invitable.size ? "" : "disabled"} /></th>
          <th scope="col">Email</th><th scope="col">Name</th><th scope="col">What they want to pin</th><th scope="col">Signed up</th>${state.earlyAccessFilter === "all" ? '<th scope="col">Status</th>' : ""}<th scope="col"><span class="sa-visually-hidden">Actions</span></th>
        </tr></thead>
        <tbody>
          ${rows.map((r) => {
            const st = r.status || (r.invited_at ? "invited" : "waiting");
            const ok = canInviteNow(r);
            const isJoined = st === "joined" || st === "active";
            const want = r.idea || r.audience || "Not told";
            return `
              <tr>
                <td class="sa-check-cell sa-no-label">${ok ? `<label><span class="sa-visually-hidden">Select ${esc(r.email)}</span><input type="checkbox" class="sa-check" data-ea-select="${esc(r.id)}" ${state.eaSelected.has(r.id) ? "checked" : ""} /></label>` : ""}</td>
                <th scope="row">${esc(r.email)}</th>
                <td data-label="Name">${esc(r.name || "Not told")}</td>
                <td data-label="Wants to pin">${esc(want)}${isJoined ? `<span class="sa-cell-sub">${esc(plural(Number(r.board_count ?? 0), "board"))}, ${esc(plural(Number(r.story_count ?? 0), "story", "stories"))}${r.workspace_name ? `, ${esc(r.workspace_name)}` : ""}</span>` : ""}</td>
                <td data-label="Signed up">${esc(formatWhen(r.created_at, { withTime: false }))}</td>
                ${state.earlyAccessFilter === "all" ? `<td data-label="Status">${statusPill(st)}</td>` : ""}
                <td class="sa-end sa-no-label">${isJoined
                  ? ""
                  : `<button type="button" class="sa-action" data-invite-early="${esc(r.id)}" ${ok ? "" : 'disabled title="You can resend once every 24 hours"'}>${r.invited_at ? (ok ? "Resend invite" : "Invited") : "Invite"}</button>`}</td>
              </tr>`;
          }).join("")}
        </tbody>
      </table>`;
  }

  document.getElementById("earlyAccessTableWrap").addEventListener("change", (e) => {
    const box = e.target.closest("[data-ea-select]");
    if (box) {
      if (box.checked) state.eaSelected.add(box.dataset.eaSelect);
      else state.eaSelected.delete(box.dataset.eaSelect);
      renderEarlyAccessTable();
      return;
    }
    if (e.target.id === "eaSelectAll") {
      const rows = eaVisibleRows().filter(canInviteNow);
      if (e.target.checked) rows.forEach((r) => state.eaSelected.add(r.id));
      else rows.forEach((r) => state.eaSelected.delete(r.id));
      renderEarlyAccessTable();
    }
  });
  document.getElementById("eaSearch").addEventListener("input", renderEarlyAccessTable);

  // Bulk invite: a simple loop over the existing single invite endpoint.
  document.getElementById("eaInviteSelectedBtn").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const ids = Array.from(state.eaSelected);
    if (!ids.length) return;
    btn.disabled = true;
    let sent = 0;
    const problems = [];
    for (const [i, id] of ids.entries()) {
      btn.textContent = `Sending ${i + 1} of ${ids.length}…`;
      try {
        await apiJson(`/api/superadmin/early-access/${encodeURIComponent(id)}/invite`, { method: "POST" });
        sent += 1;
      } catch (err) {
        const row = state.earlyAccess.find((r) => r.id === id);
        problems.push(`${row?.email || "one person"}: ${err.message}`);
      }
    }
    state.eaSelected.clear();
    await loadOverviewAndAll();
    if (problems.length) {
      setBanner(saBanner, "error", `<div><strong>Sent ${sent} of ${ids.length} invites.</strong> ${problems.map((p) => esc(p)).join("; ")}</div>`);
    } else {
      setBanner(saBanner, "success", `<div>Sent ${plural(sent, "invite")}.</div>`);
    }
  });

  /* ---------------- Takedowns ---------------- */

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
    return hrs >= 1 ? `${hrs}h left` : `${Math.max(1, Math.floor(diffMs / 60000))}m left`;
  }

  function hoursLeft(td) {
    const target = td.due_at ? new Date(td.due_at).getTime() : new Date(td.created_at).getTime() + 48 * 3600000;
    return (target - Date.now()) / 3600000;
  }

  function quoteOf(td, max = 60) {
    const q = String(td.story_quote || "").trim();
    if (!q) return "";
    return q.length > max ? `${q.slice(0, max - 1)}…` : q;
  }

  function renderTakedownsQueue() {
    const wrap = document.getElementById("takedownsQueueWrap");
    const items = Array.isArray(state.takedowns) ? state.takedowns : [];
    if (!items.find((t) => t.id === state.selectedTakedownId)) {
      state.selectedTakedownId = items[0]?.id ?? null;
    }
    if (!items.length) {
      wrap.innerHTML = '<p class="sa-empty">Nothing waiting. New takedown requests show up here.</p>';
      renderTakedownDetail(null);
      return;
    }
    wrap.innerHTML = items.map((td) => {
      const h = hoursLeft(td);
      const tone = h < 24 ? "sa-pill-red" : "sa-pill-teal";
      const ownerKept = td.owner_decision === "kept";
      const title = quoteOf(td) ? `"${quoteOf(td)}"` : td.request_type === "edit" ? "Edit request" : "Removal request";
      return `
        <button type="button" class="sa-td-item" data-select-takedown="${esc(td.id)}" ${td.id === state.selectedTakedownId ? 'aria-current="true"' : ""}>
          <span class="sa-td-top"><span>${esc(td.board_title || td.board_slug)}</span><span class="sa-pill ${tone}">${esc(formatCountdown48h(td.due_at, td.created_at))}</span></span>
          <span class="sa-td-title">${esc(title)}</span>
          <span class="sa-td-sub">${ownerKept ? "Owner kept it. Needs your review." : `Submitted ${esc(formatWhen(td.created_at).toLowerCase())}`}</span>
        </button>`;
    }).join("");
    renderTakedownDetail(items.find((t) => t.id === state.selectedTakedownId));
  }

  function renderTakedownDetail(td) {
    const el = document.getElementById("takedownDetail");
    if (!td) {
      el.innerHTML = '<p class="sa-muted" style="margin:0">Pick a request to see the story and decide.</p>';
      el.hidden = !state.takedowns.length;
      return;
    }
    el.hidden = false;
    const ownerKept = td.owner_decision === "kept";
    const due = td.due_at ? new Date(td.due_at) : new Date(new Date(td.created_at).getTime() + 48 * 3600000);
    const elapsedPct = Math.min(100, Math.max(0, Math.round(((48 - hoursLeft(td)) / 48) * 100)));
    const q = quoteOf(td, 80);
    el.innerHTML = `
      <div class="sa-td-head">
        <div>
          <span class="sa-td-meta">${esc(td.request_type === "edit" ? "Edit request" : "Removal request")}</span>
          <h2>${q ? `Takedown for "${esc(q)}"` : `Takedown on ${esc(td.board_title || td.board_slug)}`}</h2>
        </div>
        <div class="sa-td-deadline">
          <span class="sa-pill ${ownerKept ? "" : "sa-pill-teal"}">${ownerKept ? "Owner kept" : "Open"}</span>
          <span>Decide by ${esc(dayFmt.format(due))}, ${esc(timeFmt.format(due))} (${esc(formatCountdown48h(td.due_at, td.created_at))})</span>
          <div class="sa-bar ${hoursLeft(td) < 24 ? "danger" : ""}" role="img" aria-label="${elapsedPct}% of the 48 hours used"><span style="width:${elapsedPct}%"></span></div>
        </div>
      </div>
      <div class="sa-td-body">
        <div class="sa-td-story">
          <div class="sa-td-note">
            ${td.story_quote ? `<blockquote>${esc(td.story_quote)}</blockquote>` : '<blockquote>The story is no longer on the board.</blockquote>'}
            <small>${td.story_byline ? `Pinned by ${esc(td.story_byline)}` : ""}${td.story_status ? ` (${esc(td.story_status)})` : ""}</small>
          </div>
          <span class="sa-td-board">Board: ${esc(td.board_title || td.board_slug || "")}</span>
        </div>
        <div class="sa-td-facts">
          <div><h3>Requested by</h3><p>${esc(td.requester_email)}${td.requester_name ? `, ${esc(td.requester_name)}` : ""}</p></div>
          ${td.about_person ? `<div><h3>Who the story is about</h3><p>${esc(td.about_person)}</p></div>` : ""}
          <div><h3>Reason</h3><p>${esc(td.reason)}</p></div>
          ${ownerKept && td.resolution_note ? `<div><h3>Why the owner kept it</h3><p>${esc(td.resolution_note)}</p></div>` : ""}
          ${td.story_link ? `<div><h3>Link they gave</h3><p class="sa-mono">${esc(td.story_link)}</p></div>` : ""}
          <div>
            <h3><label for="tdReply">Reply to requester</label></h3>
            <textarea id="tdReply" maxlength="2000" placeholder="Needed if you keep the story. Optional if you remove it."></textarea>
          </div>
        </div>
      </div>
      <div class="sa-td-foot">
        <p>The requester gets an email either way. Your decision is written to the audit log.</p>
        <div class="sa-head-actions">
          <button type="button" class="sa-btn sa-btn-ghost" data-td-decide="keep">Keep and reply</button>
          <button type="button" class="sa-btn sa-btn-danger" data-td-decide="remove">Remove story</button>
        </div>
      </div>`;
  }

  document.getElementById("takedownsQueueWrap").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-select-takedown]");
    if (!btn) return;
    state.selectedTakedownId = btn.dataset.selectTakedown;
    renderTakedownsQueue();
    if (window.matchMedia("(max-width: 1180px)").matches) {
      document.getElementById("takedownDetail")?.scrollIntoView({ block: "start" });
    }
  });

  document.getElementById("takedownDetail").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-td-decide]");
    if (!btn) return;
    const td = state.takedowns.find((t) => t.id === state.selectedTakedownId);
    if (!td) return;
    const decision = btn.dataset.tdDecide;
    const note = (document.getElementById("tdReply")?.value || "").trim();
    if (decision === "keep" && note.length < 5) {
      setBanner(saBanner, "error", "<div>Please write a reply to the requester (at least 5 characters) before keeping the story.</div>");
      document.getElementById("tdReply")?.focus();
      return;
    }
    if (decision === "remove") {
      const choice = await openDialog({
        title: "Remove this story?",
        body: "It comes off the board and the map straight away, and the requester is told.",
        actions: [
          { label: "Cancel", value: "", variant: "ghost" },
          { label: "Remove story", value: "ok", variant: "danger" },
        ],
      });
      if (choice !== "ok") return;
    }
    btn.disabled = true;
    try {
      await apiJson(`/api/superadmin/takedowns/${encodeURIComponent(td.id)}/decide`, {
        method: "POST",
        body: JSON.stringify(decision === "keep" ? { decision: "keep", reason: note } : { decision: "remove", ...(note ? { reason: note } : {}) }),
      });
      await loadOverviewAndAll();
      setBanner(saBanner, "success", decision === "keep"
        ? "<div>Decision saved and your reply sent to the requester.</div>"
        : "<div>Story removed from the board and map, and the requester told.</div>");
    } catch (err) {
      if (err.status === 409) {
        await loadOverviewAndAll();
        setBanner(saBanner, "error", "<div><strong>Already decided:</strong> someone else made a decision on this request. The list is up to date now.</div>");
      } else {
        setBanner(saBanner, "error", `<div><strong>Could not save the decision:</strong> ${esc(err.message)}</div>`);
      }
      btn.disabled = false;
    }
  });

  /* ---------------- Notifications ---------------- */

  const NOTIF_ROWS = [
    { key: "takedown_requests", title: "New takedown request", hint: "Someone asks for a story to come down. Each one needs a decision within 48 hours." },
    { key: "early_access_signups", title: "New early access sign-up", hint: "Someone new asks to try Corkfolk." },
    { key: "capacity_alerts", title: "Platform capacity alerts", hint: "Database, photo storage or photo traffic reaches 80% of capacity." },
  ];

  async function loadNotifications() {
    const rowsEl = document.getElementById("notifRows");
    rowsEl.innerHTML = '<p class="sa-empty">Loading…</p>';
    try {
      state.notif = await apiJson("/api/superadmin/notifications");
    } catch (err) {
      state.notif = null;
      rowsEl.innerHTML = `<p class="sa-empty">Could not load your settings: ${esc(err.message)}</p>`;
      return;
    }
    renderNotifications();
  }

  function renderNotifications() {
    const n = state.notif;
    if (!n) return;
    document.getElementById("notifEmailNote").textContent = `Alerts go to ${n.email}, the email on your account.`;
    document.getElementById("notifNotice").innerHTML = n.emailConfigured
      ? ""
      : '<div class="sa-callout sa-callout-info"><span><strong>Email sending isn\'t switched on here.</strong><span>Your choices are saved, but no emails go out from this environment until email is set up.</span></span></div>';
    document.getElementById("notifRows").innerHTML = NOTIF_ROWS.map((r) => `
      <div class="sa-notif-row">
        <div><strong id="nt-${r.key}">${esc(r.title)}</strong><span class="sa-muted">${esc(r.hint)}</span></div>
        <label class="sa-switch"><input type="checkbox" role="switch" data-notif="${r.key}" aria-labelledby="nt-${r.key}" ${n.prefs?.[r.key] ? "checked" : ""} /><span class="sa-switch-track"></span></label>
      </div>`).join("") + `
      <div class="sa-notif-row">
        <div><strong id="nt-digest">Daily digest</strong><span class="sa-muted">One morning email with everything from the day before.</span></div>
        <span class="sa-soon">Coming soon</span>
      </div>`;
    document.getElementById("notifSystemRows").innerHTML = `
      <div class="sa-notif-row">
        <div><strong>Platform health checks</strong><span class="sa-muted">${n.healthAlertsConfigured
          ? "When the database can't be reached, an email goes to the platform alert address."
          : "No platform alert address is set, so health check failures aren't emailed."}</span></div>
        <span class="sa-pill ${n.healthAlertsConfigured ? "sa-pill-green" : "sa-pill-grey"}">${n.healthAlertsConfigured ? "On" : "Off"}</span>
      </div>
      <div class="sa-notif-row">
        <div><strong>Workspace usage emails</strong><span class="sa-muted">Workspace owners get their own email when a board reaches 80% of a limit. Unlimited workspaces never do.</span></div>
        <span class="sa-pill sa-pill-green">On</span>
      </div>`;
  }

  document.getElementById("notifRows").addEventListener("change", async (e) => {
    const box = e.target.closest("[data-notif]");
    if (!box || !state.notif) return;
    const key = box.dataset.notif;
    const value = box.checked;
    box.disabled = true;
    try {
      const res = await apiJson("/api/superadmin/notifications", {
        method: "PUT",
        body: JSON.stringify({ [key]: value }),
      });
      state.notif = { ...state.notif, ...res };
      setBanner(saBanner, "success", "<div>Notification settings saved.</div>");
    } catch (err) {
      box.checked = !value;
      setBanner(saBanner, "error", `<div><strong>Could not save:</strong> ${esc(err.message)}</div>`);
    } finally {
      box.disabled = false;
    }
  });

  /* ---------------- Loading ---------------- */

  async function loadEarlyAccess() {
    let data;
    try {
      data = await apiJson("/api/superadmin/early-access");
    } catch (err) {
      // Show the real problem, never an empty "All (0)" list that looks like nobody signed up.
      state.earlyAccess = [];
      const labels = { all: "All", waiting: "Waiting", invited: "Invited", joined: "Joined", active: "Active" };
      document.querySelectorAll("[data-ea-filter]").forEach((btn) => {
        btn.textContent = labels[btn.dataset.eaFilter] || btn.dataset.eaFilter;
      });
      renderLoadError(err, {
        container: document.getElementById("earlyAccessTableWrap"),
        onRetry: () => loadEarlyAccess(),
      });
      showToast({
        type: "error",
        message: `Could not load early access sign-ups.${err?.requestId ? ` Error ID: ${err.requestId}` : ""}`,
      });
      return;
    }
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
    // Workspaces are grouped from the unfiltered board list.
    if (!qs.toString()) state.workspaces = groupWorkspaces(state.boards);
    renderBoardsTable();
  }

  async function loadTakedowns() {
    const data = await apiJson("/api/superadmin/takedowns").catch(() => ({ takedowns: [] }));
    state.takedowns = data.takedowns || [];
    renderTakedownsQueue();
  }

  async function loadOverviewAndAll() {
    saBanner.hidden = true;
    try {
      const ov = await apiJson("/api/superadmin/overview");
      state.overview = ov;
      forbiddenPanel.hidden = true;
      if (authPrompt) authPrompt.hidden = true;
      saWorkspace.hidden = false;
      await Promise.all([loadUsers(), loadBoards(), loadTakedowns(), loadEarlyAccess()]);
      state.loaded = true;
      state.refreshedAt = Date.now();
      renderOverview();
      renderWorkspacesPanel();
      renderAuditLog();
      showRoute();
    } catch (err) {
      if (err.status === 401) {
        saWorkspace.hidden = true;
        authPrompt.hidden = false;
      } else if (err.status === 403) {
        saWorkspace.hidden = true;
        forbiddenPanel.hidden = false;
      } else {
        saWorkspace.hidden = false;
        setBanner(saBanner, "error", `<div><strong>Could not load Super Admin data:</strong> ${esc(err.message)}</div>`);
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
      await apiJson(`/api/superadmin/alerts/${encodeURIComponent(btn.dataset.ackAlert)}/ack`, { method: "POST" });
      await loadOverviewAndAll();
      setBanner(saBanner, "success", "<div>Alert acknowledged.</div>");
    } catch (err) {
      setBanner(saBanner, "error", `<div><strong>Could not acknowledge:</strong> ${esc(err.message)}</div>`);
    } finally {
      btn.disabled = false;
    }
  });

  // Filters
  document.getElementById("usersFilterForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await loadUsers();
      renderNav();
    } catch (err) {
      setBanner(saBanner, "error", `<div><strong>People search failed:</strong> ${esc(err.message)}</div>`);
    }
  });
  ["usersStatusFilter", "usersPlanFilter"].forEach((id) =>
    document.getElementById(id).addEventListener("change", () => document.getElementById("usersFilterForm").requestSubmit()));

  document.getElementById("boardsFilterForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await loadBoards();
      renderNav();
    } catch (err) {
      setBanner(saBanner, "error", `<div><strong>Board search failed:</strong> ${esc(err.message)}</div>`);
    }
  });
  ["boardsStatusFilter", "boardsVisFilter"].forEach((id) =>
    document.getElementById(id).addEventListener("change", () => document.getElementById("boardsFilterForm").requestSubmit()));

  document.getElementById("overviewBoardsSearch").addEventListener("input", renderOverviewWorkspaces);
  document.getElementById("wsSearch").addEventListener("input", renderWorkspacesPanel);
  document.getElementById("wsStatusFilter").addEventListener("change", renderWorkspacesPanel);
  document.getElementById("auditFilterForm").addEventListener("submit", (e) => {
    e.preventDefault();
    state.auditPage = 0;
    renderAuditLog();
  });
  document.getElementById("auditSearch").addEventListener("input", () => {
    state.auditPage = 0;
    renderAuditLog();
  });
  document.getElementById("auditActionFilter").addEventListener("change", () => {
    state.auditPage = 0;
    renderAuditLog();
  });
  document.getElementById("earlyAccessFilters").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-ea-filter]");
    if (!btn) return;
    state.earlyAccessFilter = btn.dataset.eaFilter || "all";
    renderEarlyAccessTable();
  });

  /* ---------------- Edit account dialog ---------------- */

  const editUserDialog = document.getElementById("editUserDialog");
  function openEditUser(userId) {
    const u = state.users.find((x) => (x.userId ?? x.user_id) === userId);
    if (!u) return;
    clearDialogError(editUserDialog, "editUserDialogError");
    resetFormValidation(document.getElementById("editUserForm"));
    document.getElementById("euUserId").value = userId;
    document.getElementById("euEmailLabel").textContent = `${u.email || ""} (${userId})`;
    document.getElementById("euUnlimitedNote").hidden = !u.unlimited;
    document.getElementById("euPlanTier").value = u.planTier ?? u.plan_tier ?? "free";
    document.getElementById("euStatus").value = u.status || "active";
    document.getElementById("euBillingRef").value = u.billingRef ?? u.billing_ref ?? "";
    document.getElementById("euMaxBoards").value = u.maxBoards ?? u.max_boards ?? "";
    document.getElementById("euMaxStories").value = u.maxStoriesPerBoard ?? u.max_stories_per_board ?? "";
    document.getElementById("euMaxMedia").value = u.maxMediaPerBoard ?? u.max_media_per_board ?? "";
    document.getElementById("euMaxStorage").value = u.maxStorageBytes ?? u.max_storage_bytes ?? "";
    document.getElementById("euMaxEditors").value = u.maxEditorsPerBoard ?? u.max_editors_per_board ?? "";
    editUserDialog.showModal();
  }

  document.getElementById("editUserForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const editForm = e.currentTarget;
    const dialogAlert = getOrCreateDialogAlert(editUserDialog, "editUserDialogError");
    clearDialogError(editUserDialog, "editUserDialogError");

    if (!editForm.checkValidity()) {
      const firstBad = markFormInvalidFields(editForm);
      setBanner(dialogAlert, "error", "<div>Please check the highlighted fields before saving.</div>");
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
      const reason = window.prompt("Why are you banning this account? (at least 5 characters)");
      if (!reason || reason.trim().length < 5) {
        setBanner(dialogAlert, "error", "<div>Ban cancelled: a reason of at least 5 characters is needed.</div>");
        return;
      }
      if (!window.confirm(`Ban ${userId}? Reason: "${reason.trim()}"`)) {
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
      setBanner(saBanner, "success", "<div>Account updated and written to the audit log.</div>");
    } catch (err) {
      setBanner(dialogAlert, "error", `<div><strong>Could not update the account:</strong> ${esc(err.message)}</div>`);
    }
  });

  /* ---------------- Edit board dialog ---------------- */

  const editBoardDialog = document.getElementById("editBoardDialog");
  function openEditBoard(boardId) {
    const b = state.boards.find((x) => x.id === boardId)
      || state.workspaces.flatMap((w) => w.boards).find((x) => x.id === boardId);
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
  }

  document.getElementById("editBoardForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const editForm = e.currentTarget;
    const dialogAlert = getOrCreateDialogAlert(editBoardDialog, "editBoardDialogError");
    clearDialogError(editBoardDialog, "editBoardDialogError");

    if (!editForm.checkValidity()) {
      const firstBad = markFormInvalidFields(editForm);
      setBanner(dialogAlert, "error", "<div>Please check the highlighted fields before saving.</div>");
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
      const reason = window.prompt("Why are you moving this board to a new owner? (at least 5 characters)");
      if (!reason || reason.trim().length < 5) {
        setBanner(dialogAlert, "error", "<div>Move cancelled: a reason of at least 5 characters is needed.</div>");
        return;
      }
      if (!window.confirm(`Move board ${boardId} to ${ownerUserId}? Reason: "${reason.trim()}"`)) {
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
      setBanner(saBanner, "success", "<div>Board updated and written to the audit log.</div>");
    } catch (err) {
      setBanner(dialogAlert, "error", `<div><strong>Could not update the board:</strong> ${esc(err.message)}</div>`);
    }
  });

  /* ---------------- Emergency story removal ---------------- */

  const confirmTakedownDialog = document.getElementById("confirmTakedownDialog");
  document.getElementById("takedownForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const takedownForm = e.currentTarget;
    const storyIdInput = document.getElementById("takedownStoryId");
    const reasonInput = document.getElementById("takedownReason");
    const storyId = storyIdInput.value.trim();
    const reason = reasonInput.value.trim();

    storyIdInput.setCustomValidity(storyId ? "" : "Enter a story ID.");
    reasonInput.setCustomValidity(reason.length >= 4 ? "" : "Enter a reason (at least 4 characters).");

    if (!takedownForm.checkValidity() || !storyId || reason.length < 4) {
      const firstBad = markFormInvalidFields(takedownForm);
      setBanner(saBanner, "error", "<div>Enter a story ID and a reason (at least 4 characters).</div>");
      firstBad?.focus();
      return;
    }
    state.pendingTakedown = { storyId, reason };
    document.getElementById("confirmTakedownText").textContent =
      `This permanently deletes story ${storyId} and its photos. Reason: "${reason}".`;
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
      setBanner(saBanner, "success", `<div>Story ${esc(req.storyId)} removed.</div>`);
    } catch (err) {
      setBanner(saBanner, "error", `<div><strong>Could not remove the story:</strong> ${esc(err.message)}</div>`);
    }
  });

  /* ---------------- Shared row actions ---------------- */

  document.addEventListener("click", async (e) => {
    const editUserBtn = e.target.closest("[data-edit-user]");
    if (editUserBtn && !editUserBtn.disabled) {
      openEditUser(editUserBtn.dataset.editUser);
      return;
    }

    const editBoardBtn = e.target.closest("[data-edit-board]");
    if (editBoardBtn) {
      openEditBoard(editBoardBtn.dataset.editBoard);
      return;
    }

    const toggleBtn = e.target.closest("[data-toggle-board-status]");
    if (toggleBtn) {
      toggleBtn.disabled = true;
      try {
        await apiJson(`/api/superadmin/boards/${encodeURIComponent(toggleBtn.dataset.toggleBoardStatus)}`, {
          method: "PATCH",
          body: JSON.stringify({ status: toggleBtn.dataset.nextStatus }),
        });
        await loadOverviewAndAll();
        setBanner(saBanner, "success", `<div>Board ${toggleBtn.dataset.nextStatus === "suspended" ? "suspended" : "restored"}.</div>`);
      } catch (err) {
        setBanner(saBanner, "error", `<div><strong>Could not update the board:</strong> ${esc(err.message)}</div>`);
        toggleBtn.disabled = false;
      }
      return;
    }

    const suspendUserBtn = e.target.closest("[data-suspend-user]");
    if (suspendUserBtn) {
      const userId = suspendUserBtn.dataset.suspendUser;
      const nextStatus = suspendUserBtn.dataset.nextUserStatus;
      const name = suspendUserBtn.dataset.userName || "this person";
      const reason = await openReasonDialog({
        title: nextStatus === "suspended" ? `Suspend ${name}?` : `Restore ${name}?`,
        intro: nextStatus === "suspended"
          ? "They will be signed out and can't sign in until you restore them. Their stories stay on the board. We'll note this in the audit log."
          : "They can sign in again straight away. We'll note this in the audit log.",
        label: "Reason (only Super Admins see this)",
        confirmLabel: nextStatus === "suspended" ? "Suspend person" : "Restore person",
        variant: nextStatus === "suspended" ? "danger" : "primary",
      });
      if (!reason) return;
      try {
        await apiJson(`/api/superadmin/users/${encodeURIComponent(userId)}`, {
          method: "PATCH",
          body: JSON.stringify({ status: nextStatus, reason, confirm: true }),
        });
        await loadOverviewAndAll();
        setBanner(saBanner, "success", `<div>${esc(name)} is now ${nextStatus === "suspended" ? "suspended" : "active"}.</div>`);
      } catch (err) {
        setBanner(saBanner, "error", `<div><strong>Could not update the account:</strong> ${esc(err.message)}</div>`);
      }
      return;
    }

    const inviteEarlyBtn = e.target.closest("[data-invite-early]");
    if (inviteEarlyBtn && !inviteEarlyBtn.disabled) {
      inviteEarlyBtn.disabled = true;
      try {
        await apiJson(`/api/superadmin/early-access/${encodeURIComponent(inviteEarlyBtn.dataset.inviteEarly)}/invite`, { method: "POST" });
        await loadOverviewAndAll();
        setBanner(saBanner, "success", "<div>Invite sent.</div>");
      } catch (err) {
        inviteEarlyBtn.disabled = false;
        setBanner(saBanner, "error", `<div><strong>Could not send the invite:</strong> ${esc(err.message)}</div>`);
      }
    }
  });

  async function openReasonDialog({ title, intro, label, confirmLabel, variant = "primary" }) {
    const wrap = document.createElement("div");
    const p = document.createElement("p");
    p.textContent = intro;
    p.style.marginTop = "0";
    const field = document.createElement("div");
    field.className = "field";
    const inputId = `sa-reason-${Math.random().toString(36).slice(2, 8)}`;
    const lbl = document.createElement("label");
    lbl.setAttribute("for", inputId);
    lbl.textContent = label;
    const input = document.createElement("input");
    input.type = "text";
    input.id = inputId;
    input.required = true;
    input.minLength = 5;
    input.maxLength = 500;
    field.append(lbl, input);
    wrap.append(p, field);
    const choice = await openDialog({
      title,
      contentNode: wrap,
      actions: [
        { label: "Cancel", value: "", variant: "ghost" },
        { label: confirmLabel, value: "submit", variant },
      ],
    });
    if (choice !== "submit") return null;
    const val = input.value.trim();
    if (val.length < 5) {
      setBanner(saBanner, "error", "<div>Please write a reason (at least 5 characters).</div>");
      return null;
    }
    return val;
  }

  showRoute();
  await loadOverviewAndAll();
}

if (typeof document !== "undefined") {
  const chromeReady = initChrome({ mode: "auto", currentPage: "superadmin.html", superadmin: true });
  init(chromeReady);
}
