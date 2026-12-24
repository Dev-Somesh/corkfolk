/**
 * Shared Corkfolk chrome: App Header, Profile Menu, Mobile Drawer, Public Header & Public Footer.
 * Uses /api/me for the signed-in person, role, and active workspace.
 * Zero em dashes.
 */

import { getAccessToken, signOut } from "./auth.js";
import { esc } from "./sanitize.js";
import { roleTagHtml } from "./ui.js";
import wordmarkUrl from "../../brand/corkfolk-wordmark.svg";
import wordmarkLightUrl from "../../brand/corkfolk-wordmark-light.svg";

const FOOTER_LINKS = [
  { label: "Guide", href: "/guide.html" },
  { label: "Privacy", href: "/privacy.html" },
  { label: "Terms", href: "/terms.html" },
  { label: "Takedown request", href: "/takedown.html" },
];

export function getInitials(name, email) {
  const src = String(name || "").trim();
  if (src) {
    const parts = src.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }
    return src.slice(0, 2).toUpperCase();
  }
  const em = String(email || "").trim();
  return em ? em.slice(0, 2).toUpperCase() : "CF";
}

/**
 * Compute navigation items allowed for the current person's role.
 */
export function getNavItemsForRole(role, isSuperAdmin) {
  const r = String(role || "viewer").toLowerCase();
  const items = [
    { id: "boards", label: "Boards", href: "/board.html" },
  ];

  if (r === "owner" || r === "admin" || r === "contributor") {
    items.push({ id: "workspace", label: "Workspace", href: "/workspace.html" });
  }

  // Board admin (review queue, invites, members) for people who run boards.
  if (r === "owner" || r === "admin") {
    items.push({ id: "admin", label: "Admin", href: "/admin.html" });
  }

  // Map is reached from the Board/Map switch in each board's page bar, and
  // Super Admin lives in the profile menu, so neither is repeated here.
  void isSuperAdmin;
  return items;
}

// TODO(settings-page): point this at /settings.html once the Settings page
// ships. Until then the profile panel on the workspace page is the only home
// for account settings.
export const PROFILE_SETTINGS_HREF = "/workspace.html#settings";

/**
 * Phone menu sections per role, following the five designed menus
 * (Owner yxEDL, Admin r9rkL, Contributor odayn, Viewer nE9Fz, Super Admin sUC8y).
 * Items whose feature does not exist yet (Billing, Notifications, Request
 * contributor access, Audit log) are left out rather than linking nowhere.
 */
export function getMobileMenuForRole(role, isSuperAdmin, hasWorkspace = true) {
  const r = String(role || "viewer").toLowerCase();
  const sections = [];
  if (isSuperAdmin) {
    sections.push({
      id: "platform",
      label: "Platform",
      items: [
        { label: "Overview", href: "/superadmin.html#overview" },
        { label: "Workspaces", href: "/superadmin.html#workspaces" },
        { label: "People", href: "/superadmin.html#people" },
        { label: "Takedowns", href: "/superadmin.html#takedowns" },
        { label: "Early access", href: "/superadmin.html#early-access" },
      ],
    });
  }
  let ws = [];
  if (r === "owner" || r === "admin") {
    ws = [
      { label: "Home", href: "/workspace.html" },
      { label: "Boards", href: "/board.html" },
      { label: "Map", href: "/map.html" },
      { label: "Review queue", href: "/admin.html" },
      { label: "Members", href: "/workspace.html#membersSection" },
    ];
  } else if (r === "contributor") {
    ws = [
      { label: "Home", href: "/workspace.html" },
      { label: "My boards", href: "/board.html" },
      { label: "My stories", href: "/workspace.html#myStoriesSection" },
      { label: "Map", href: "/map.html" },
      { label: "Add a story", href: "/submit.html" },
    ];
  } else if (!isSuperAdmin || hasWorkspace) {
    ws = [
      { label: "Boards", href: "/board.html" },
      { label: "Map", href: "/map.html" },
    ];
  }
  if (ws.length) sections.push({ id: "workspace", label: "Workspace", items: ws });
  sections.push({
    id: "account",
    label: "Account",
    items: [
      { label: "Profile and settings", href: PROFILE_SETTINGS_HREF },
      { label: "Help and consent", href: "/guide.html" },
    ],
  });
  return sections;
}

const TAB_BAR_PAGES = new Set(["board.html", "map.html", "workspace.html"]);

function currentBoardSlug() {
  if (typeof window === "undefined") return "";
  const m = window.location.pathname.match(/^\/b\/([^/]+)/);
  if (m) return decodeURIComponent(m[1]);
  const q = new URLSearchParams(window.location.search);
  return (q.get("b") || q.get("board") || "").trim();
}

const TAB_ICONS = {
  board: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z"/><path d="M9 4v14M15 6v14"/>',
  add: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
  me: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
};

/**
 * Phone bottom tab bar (Board, Map, Add, Me) per the Board CtNHm and Map
 * zLRJF frames. Add is only shown to roles that can add stories. Me opens the
 * role menu. Full-screen flows (submit, create) do not get the bar.
 */
export function renderTabBarHtml(me, { currentPage = "", slug = "" } = {}) {
  if (!me || !TAB_BAR_PAGES.has(currentPage)) return "";
  const role = String(me.activeWorkspace?.role || "viewer").toLowerCase();
  const canAdd = role === "owner" || role === "admin" || role === "contributor";
  const enc = encodeURIComponent(slug);
  const tabs = [
    { id: "board", label: "Board", href: slug ? `/b/${enc}` : "/board.html", page: "board.html" },
    { id: "map", label: "Map", href: slug ? `/b/${enc}/map` : "/map.html", page: "map.html" },
  ];
  if (canAdd) {
    tabs.push({ id: "add", label: "Add", href: slug ? `/submit.html?b=${enc}` : "/workspace.html#boardsSection", page: "submit.html" });
  }
  const icon = (id) => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TAB_ICONS[id]}</svg>`;
  const links = tabs
    .map((t) => {
      const cur = t.page === currentPage ? ' aria-current="page"' : "";
      return `<a class="cf-tab" data-tab="${t.id}" href="${esc(t.href)}"${cur}>${icon(t.id)}<span>${esc(t.label)}</span></a>`;
    })
    .join("");
  return `<nav class="cf-tabbar" aria-label="Phone navigation">${links}<button type="button" class="cf-tab" data-tab="me" aria-haspopup="dialog" aria-controls="cf-mobile-drawer">${icon("me")}<span>Me</span></button></nav>`;
}

/**
 * Fetch /api/me when an access token is available. Returns null if signed out.
 */
export async function fetchMe() {
  let token = null;
  try {
    token = await Promise.resolve(getAccessToken());
  } catch {
    token = null;
  }
  if (!token) return null;
  try {
    const res = await fetch("/api/me", {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function currentPathMatch(href, currentPage) {
  if (currentPage) {
    return href.endsWith(`/${currentPage}`) || href === currentPage;
  }
  if (typeof window === "undefined") return false;
  const p = window.location.pathname;
  if (p === "/" && href === "/index.html") return true;
  return p === href || p.endsWith(href);
}

function renderBrandLink(dark = false) {
  const src = dark ? wordmarkLightUrl : wordmarkUrl;
  return `<a class="cf-brand" href="/index.html" aria-label="Corkfolk home">
    <img src="${esc(src)}" alt="Corkfolk" width="113" height="28" />
  </a>`;
}

function renderPublicHeaderHtml({ dark = false, currentPage = "" } = {}) {
  const guideActive = currentPathMatch("/guide.html", currentPage) ? ' aria-current="page"' : "";
  const loginActive = currentPathMatch("/login.html", currentPage) ? ' aria-current="page"' : "";
  return `
    <div class="cf-header-inner">
      ${renderBrandLink(dark)}
      <nav class="cf-public-actions" aria-label="Public navigation">
        <a class="cf-public-link" href="/guide.html"${guideActive}>How it works</a>
        <a class="cf-public-link" href="/login.html"${loginActive}>Sign in</a>
        <a class="btn-primary" href="/index.html#early">Get early access</a>
      </nav>
      <button type="button" class="cf-mobile-menu-btn" aria-label="Open menu" aria-expanded="false" aria-controls="cf-mobile-drawer">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <line x1="3" y1="6" x2="21" y2="6" />
          <line x1="3" y1="12" x2="21" y2="12" />
          <line x1="3" y1="18" x2="21" y2="18" />
        </svg>
      </button>
    </div>
  `;
}

function renderAppHeaderHtml(me, { dark = false, currentPage = "", unreadCount = 0 } = {}) {
  const account = me?.account || {};
  const ws = me?.activeWorkspace || null;
  const isSuperAdmin = Boolean(account.isSuperAdmin);
  const role = String(ws?.role || (isSuperAdmin ? "super_admin" : "viewer")).toLowerCase();
  const canCreate = role === "owner" || role === "admin";
  const displayName = account.displayName || account.email?.split("@")[0] || "Account";
  const email = account.email || "";
  const initials = getInitials(displayName, email);
  const navItems = getNavItemsForRole(role, isSuperAdmin);

  const navHtml = navItems
    .map((item) => {
      const active = currentPathMatch(item.href, currentPage) ? ' aria-current="page"' : "";
      return `<a class="cf-nav-link" href="${esc(item.href)}"${active}>${esc(item.label)}</a>`;
    })
    .join("");

  void unreadCount;

  const newBoardHtml = canCreate
    ? `<a class="btn-primary cf-new-board" href="/create.html"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>New board</a>`
    : "";

  const roleTag = roleTagHtml(isSuperAdmin && !ws ? "super_admin" : role);
  const wsName = ws?.name || "Personal workspace";

  const superAdminMenuLink = isSuperAdmin
    ? `<a class="cf-menu-item" role="menuitem" href="/superadmin.html">Super Admin</a>`
    : "";

  return `
    <div class="cf-header-inner">
      ${renderBrandLink(dark)}
      <nav class="cf-nav" aria-label="Main navigation">
        ${navHtml}
      </nav>
      <div class="cf-header-right">
        <!-- Bell hidden until notifications exist (no notifications section yet). -->
        ${newBoardHtml}
        <div class="cf-profile-wrap">
          <button
            type="button"
            id="cfProfileTrigger"
            class="cf-profile-trigger"
            aria-haspopup="menu"
            aria-expanded="false"
            aria-controls="cf-profile-menu"
          >
            <span class="cf-avatar" aria-hidden="true">${esc(initials)}</span>
            <span class="cf-profile-name">${esc(displayName)}</span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>
          <div id="cf-profile-menu" class="cf-profile-menu" role="menu" aria-labelledby="cfProfileTrigger" hidden>
            <div class="cf-profile-identity">
              <span class="cf-profile-identity-name">${esc(displayName)}</span>
              ${email ? `<span class="cf-profile-identity-email">${esc(email)}</span>` : ""}
              <div>${roleTag}</div>
            </div>
            <div class="cf-profile-ws">
              <span class="cf-profile-ws-cap">Workspace</span>
              <div class="cf-profile-ws-row">
                <span>${esc(wsName)}</span>
                <a href="/workspace.html" style="font-size:12.5px;color:var(--ocean);text-decoration:none;font-weight:600">Switch</a>
              </div>
            </div>
            <div class="cf-menu-list">
              <a class="cf-menu-item" role="menuitem" href="${PROFILE_SETTINGS_HREF}">Profile and settings</a>
              <a class="cf-menu-item" role="menuitem" href="/workspace.html">Workspace</a>
              ${superAdminMenuLink}
              <hr class="cf-menu-sep" aria-hidden="true" />
              <button type="button" id="cfSignOutMenuBtn" class="cf-menu-item danger" role="menuitem">Sign out</button>
            </div>
          </div>
        </div>
      </div>
      <button type="button" class="cf-mobile-menu-btn" aria-label="Open menu" aria-expanded="false" aria-controls="cf-mobile-drawer">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <line x1="3" y1="6" x2="21" y2="6" />
          <line x1="3" y1="12" x2="21" y2="12" />
          <line x1="3" y1="18" x2="21" y2="18" />
        </svg>
      </button>
    </div>
  `;
}

/**
 * Super Admin header: logo, a "Super Admin" label and an account-only profile menu.
 * No public or app nav links: every Super Admin control lives in the page sidebar.
 * On mobile it becomes: menu button, "Super Admin" title, bell.
 */
export function renderSuperAdminHeaderHtml(me) {
  const account = me?.account || {};
  const ws = me?.activeWorkspace || null;
  const displayName = account.displayName || account.email?.split("@")[0] || "Account";
  const email = account.email || "";
  const initials = getInitials(displayName, email);
  const openWorkspace = ws
    ? `<a class="cf-menu-item" role="menuitem" href="/workspace.html">Open my workspace</a>`
    : "";
  return `
    <div class="cf-header-inner sa-header">
      <button type="button" id="saMenuBtn" class="sa-menu-btn" aria-label="Open Super Admin menu" aria-expanded="false" aria-controls="saSidebar">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <line x1="4" y1="6" x2="20" y2="6" /><line x1="4" y1="12" x2="20" y2="12" /><line x1="4" y1="18" x2="20" y2="18" />
        </svg>
      </button>
      ${renderBrandLink(false)}
      <span class="sa-header-label">Super Admin</span>
      <div class="sa-header-right">
        <a id="saBell" class="sa-bell" href="#takedowns" aria-label="Takedown requests">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" />
          </svg>
          <span id="saBellDot" class="sa-bell-dot" hidden></span>
        </a>
        <div class="cf-profile-wrap sa-profile">
          <button type="button" id="cfProfileTrigger" class="cf-profile-trigger" aria-haspopup="menu" aria-expanded="false" aria-controls="cf-profile-menu">
            <span class="cf-avatar" aria-hidden="true">${esc(initials)}</span>
            <span class="cf-profile-name">${esc(displayName)}</span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="6 9 12 15 18 9" /></svg>
          </button>
          <div id="cf-profile-menu" class="cf-profile-menu" role="menu" aria-labelledby="cfProfileTrigger" hidden>
            <div class="cf-profile-identity">
              <span class="cf-profile-identity-name">${esc(displayName)}</span>
              ${email ? `<span class="cf-profile-identity-email">${esc(email)}</span>` : ""}
              <div>${roleTagHtml("super_admin")}</div>
            </div>
            <div class="cf-menu-list">
              <a class="cf-menu-item" role="menuitem" href="/workspace.html#settings">Profile and settings</a>
              ${openWorkspace}
              <hr class="cf-menu-sep" aria-hidden="true" />
              <button type="button" id="cfSignOutMenuBtn" class="cf-menu-item danger" role="menuitem">Sign out</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderMobileDrawerHtml(me, { currentPage = "" } = {}) {
  const topLogo = `
    <div class="cf-drawer-top">
      ${renderBrandLink(false)}
      <button type="button" id="cfDrawerCloseBtn" class="cf-close-btn" aria-label="Close menu" autofocus>&times;</button>
    </div>
  `;

  if (!me) {
    return `
      <div class="cf-drawer-sheet">
        ${topLogo}
        <nav aria-label="Mobile navigation">
          <a class="cf-drawer-item" href="/guide.html"${currentPathMatch("/guide.html", currentPage) ? ' aria-current="page"' : ""}>How it works</a>
          <a class="cf-drawer-item" href="/login.html"${currentPathMatch("/login.html", currentPage) ? ' aria-current="page"' : ""}>Sign in</a>
        </nav>
        <p class="cf-drawer-note">Sign-ups are closed for now. "Start a board" replaces early access when they open.</p>
        <div class="cf-drawer-bottom">
          <a class="btn-primary" href="/index.html#early" style="width:100%">Get early access</a>
        </div>
      </div>
    `;
  }

  const account = me.account || {};
  const ws = me.activeWorkspace || null;
  const isSuperAdmin = Boolean(account.isSuperAdmin);
  const role = String(ws?.role || (isSuperAdmin ? "super_admin" : "viewer")).toLowerCase();
  const displayName = account.displayName || account.email?.split("@")[0] || "Account";
  const email = account.email || "";
  const initials = getInitials(displayName, email);
  const wsName = ws?.name || "Personal workspace";
  const wsInitial = wsName[0]?.toUpperCase() || "W";
  const roleTag = roleTagHtml(isSuperAdmin && !ws ? "super_admin" : role);

  const sections = getMobileMenuForRole(role, isSuperAdmin, Boolean(ws));
  const sectionsHtml = sections
    .map((sec) => {
      const links = sec.items
        .map((l) => {
          const cur = currentPathMatch(l.href, currentPage) && !l.href.includes("#") ? ' aria-current="page"' : "";
          return `<a class="cf-drawer-item" href="${esc(l.href)}"${cur}>${esc(l.label)}</a>`;
        })
        .join("");
      return `<span class="cf-drawer-cap">${esc(sec.label)}</span>${links}`;
    })
    .join("");

  return `
    <div class="cf-drawer-sheet">
      ${topLogo}
      <div class="cf-drawer-profile">
        <span class="cf-avatar" aria-hidden="true">${esc(initials)}</span>
        <div class="cf-drawer-who">
          <span class="cf-drawer-who-name">${esc(displayName)}</span>
          ${email ? `<span class="cf-drawer-who-email">${esc(email)}</span>` : ""}
          <div>${roleTag}</div>
        </div>
      </div>
      <div class="cf-drawer-ws">
        <span class="cf-drawer-ws-badge" aria-hidden="true">${esc(wsInitial)}</span>
        <span class="cf-drawer-ws-name">${esc(wsName)}</span>
        <a class="cf-drawer-ws-switch" href="/workspace.html">Switch</a>
      </div>
      <nav aria-label="Mobile menu">
        ${sectionsHtml}
        <button type="button" id="cfDrawerSignOutBtn" class="cf-drawer-item danger">Sign out</button>
      </nav>
    </div>
  `;
}

export function renderPublicFooterHtml() {
  const links = FOOTER_LINKS.map(
    (l) => `<a href="${esc(l.href)}">${esc(l.label)}</a>`
  ).join("");
  return `
    <div class="cf-public-footer-inner">
      <div class="cf-public-footer-brand">
        <img src="${esc(wordmarkUrl)}" alt="Corkfolk" width="113" height="28" />
        <span>&copy; 2026 Corkfolk</span>
      </div>
      <nav class="cf-public-footer-links" aria-label="Footer navigation">
        ${links}
      </nav>
    </div>
  `;
}

function wireProfileMenu(headerEl) {
  const trigger = headerEl.querySelector("#cfProfileTrigger");
  const menu = headerEl.querySelector("#cf-profile-menu");
  if (!trigger || !menu) return;

  const items = () =>
    Array.from(menu.querySelectorAll('[role="menuitem"]')).filter((el) => !el.disabled);

  const openMenu = (focusFirst = false) => {
    menu.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    if (focusFirst) {
      items()[0]?.focus();
    }
  };

  const closeMenu = (restoreFocus = false) => {
    if (menu.hidden) return;
    menu.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    if (restoreFocus) trigger.focus();
  };

  trigger.addEventListener("click", () => {
    if (menu.hidden) openMenu(false);
    else closeMenu(false);
  });

  trigger.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openMenu(true);
    }
  });

  menu.addEventListener("keydown", (e) => {
    const list = items();
    const idx = list.indexOf(document.activeElement);
    if (e.key === "Escape") {
      e.preventDefault();
      closeMenu(true);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      list[(idx + 1) % list.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      list[(idx - 1 + list.length) % list.length]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      list[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      list[list.length - 1]?.focus();
    } else if (e.key === "Tab") {
      closeMenu(false);
    }
  });

  document.addEventListener("click", (e) => {
    if (!menu.hidden && !headerEl.contains(e.target)) {
      closeMenu(false);
    }
  });

  const signOutBtn = menu.querySelector("#cfSignOutMenuBtn");
  signOutBtn?.addEventListener("click", async () => {
    await signOut().catch(() => {});
    window.location.href = "/login.html";
  });
}

function wireMobileDrawer(headerEl, me, opts) {
  const openBtn = headerEl.querySelector(".cf-mobile-menu-btn");
  if (!openBtn) return;

  let drawer = document.getElementById("cf-mobile-drawer");
  if (!drawer) {
    drawer = document.createElement("dialog");
    drawer.id = "cf-mobile-drawer";
    drawer.className = "cf-drawer";
    drawer.setAttribute("aria-label", "Navigation menu");
    document.body.appendChild(drawer);
  }
  drawer.innerHTML = renderMobileDrawerHtml(me, opts);

  const sheet = drawer.querySelector(".cf-drawer-sheet");
  const closeBtn = drawer.querySelector("#cfDrawerCloseBtn");

  const closeDrawer = () => {
    if (drawer.open) drawer.close();
    openBtn.setAttribute("aria-expanded", "false");
  };

  openBtn.addEventListener("click", () => {
    if (!drawer.open) {
      drawer.showModal();
      openBtn.setAttribute("aria-expanded", "true");
    }
  });

  closeBtn?.addEventListener("click", closeDrawer);

  drawer.addEventListener("click", (e) => {
    if (sheet && !sheet.contains(e.target)) {
      closeDrawer();
    }
  });

  drawer.addEventListener("close", () => {
    openBtn.setAttribute("aria-expanded", "false");
  });

  const signOutBtn = drawer.querySelector("#cfDrawerSignOutBtn");
  signOutBtn?.addEventListener("click", async () => {
    await signOut().catch(() => {});
    window.location.href = "/login.html";
  });
}

function wireTabBar(me, { currentPage = "" } = {}) {
  document.getElementById("cf-tabbar-host")?.remove();
  document.body.classList.remove("has-cf-tabbar");
  const html = renderTabBarHtml(me, { currentPage, slug: currentBoardSlug() });
  if (!html) return;
  const host = document.createElement("div");
  host.id = "cf-tabbar-host";
  host.innerHTML = html;
  document.body.appendChild(host);
  document.body.classList.add("has-cf-tabbar");
  const meBtn = host.querySelector('[data-tab="me"]');
  meBtn?.addEventListener("click", () => {
    const drawer = document.getElementById("cf-mobile-drawer");
    if (drawer && !drawer.open) drawer.showModal();
  });
}

/**
 * Initialize shared header and footer on the current page.
 * @param {{ mode?: 'app'|'public'|'auto', dark?: boolean, currentPage?: string, unreadCount?: number, me?: any, superadmin?: boolean }} opts
 */
export async function initChrome(opts = {}) {
  const {
    mode = "auto",
    dark = false,
    currentPage = "",
    unreadCount = 0,
    superadmin = false,
  } = opts;

  let me = "me" in opts ? opts.me : null;
  if (!("me" in opts) && mode !== "public") {
    me = await fetchMe();
  }

  const headerHost = document.getElementById("cf-chrome-header") || document.querySelector("header.cf-header");
  if (headerHost) {
    // The header is always the light paper bar, even above the indigo map,
    // to match the design. `dark` is still accepted so older callers work.
    void dark;
    headerHost.className = "cf-header";
    if (superadmin && me?.account?.isSuperAdmin) {
      headerHost.classList.add("sa-header-host");
      headerHost.innerHTML = renderSuperAdminHeaderHtml(me);
      wireProfileMenu(headerHost);
      const footerEl = document.getElementById("cf-chrome-footer");
      if (footerEl) footerEl.hidden = true;
      return { me };
    }
    const showApp = mode === "app" ? Boolean(me) : mode === "auto" ? Boolean(me) : false;
    headerHost.innerHTML = showApp
      ? renderAppHeaderHtml(me, { dark: false, currentPage, unreadCount })
      : renderPublicHeaderHtml({ dark: false, currentPage });
    if (showApp) {
      wireProfileMenu(headerHost);
    }
    wireMobileDrawer(headerHost, showApp ? me : null, { currentPage });
    wireTabBar(showApp ? me : null, { currentPage });
  }

  const footerHost = document.getElementById("cf-chrome-footer") || document.querySelector("footer.cf-public-footer");
  if (footerHost) {
    footerHost.className = "cf-public-footer";
    footerHost.innerHTML = renderPublicFooterHtml();
  }

  return { me };
}
