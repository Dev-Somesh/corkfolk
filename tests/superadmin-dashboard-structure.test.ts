import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderSuperAdminHeaderHtml } from "../src/lib/chrome.js";
import notificationsHandler from "../netlify/functions/superadmin-notifications";
import { DEFAULT_SUPERADMIN_PREFS } from "../netlify/functions/_lib/superadmin-notify";

const me = {
  account: { userId: "sa-1", email: "sa@corkfolk.test", displayName: "Sam Admin", isSuperAdmin: true },
  activeWorkspace: { id: "w1", name: "Sam's boards", role: "owner" },
};

describe("Super Admin header", () => {
  const html = renderSuperAdminHeaderHtml(me);

  it("shows only the logo, a Super Admin label and the profile menu (no app or public nav)", () => {
    expect(html).toContain('class="cf-brand"');
    expect(html).toContain('class="sa-header-label">Super Admin<');
    expect(html).toContain('id="cf-profile-menu"');
    expect(html).not.toContain("cf-nav-link");
    expect(html).not.toContain('class="cf-nav"');
    for (const href of ["/board.html", "/map.html", "/admin.html", "/superadmin.html", "/create.html"]) {
      expect(html, href).not.toContain(`href="${href}"`);
    }
  });

  it("profile menu holds account items only", () => {
    const menu = html.slice(html.indexOf('id="cf-profile-menu"'));
    const items = Array.from(menu.matchAll(/role="menuitem"[^>]*>([^<]+)</g)).map((m) => m[1].trim());
    expect(items).toEqual(["Profile and settings", "Open my workspace", "Sign out"]);
    expect(menu).toContain("sa@corkfolk.test");
    expect(menu).toContain('data-role="super_admin"');
  });

  it("hides Open my workspace when the Super Admin has no workspace", () => {
    const noWs = renderSuperAdminHeaderHtml({ account: me.account, activeWorkspace: null });
    expect(noWs).not.toContain("Open my workspace");
  });

  it("has the mobile menu button and bell", () => {
    expect(html).toContain('id="saMenuBtn"');
    expect(html).toContain('aria-controls="saSidebar"');
    expect(html).toContain('id="saBell"');
  });
});

describe("Super Admin page structure", () => {
  const page = readFileSync("superadmin.html", "utf8");
  const js = readFileSync("src/pages/superadmin.js", "utf8");

  it("puts every section in one sidebar, in the design's order, plus Notifications under Settings", () => {
    expect(page).toContain('id="saSidebar"');
    expect(page).toContain('id="saNav"');
    expect(page).toContain('id="saNavSettings"');
    const ids = Array.from(js.slice(js.indexOf("SA_SECTIONS = ["), js.indexOf("SA_SETTINGS_SECTIONS")).matchAll(/id: "([^"]+)"/g)).map((m) => m[1]);
    expect(ids).toEqual(["overview", "workspaces", "people", "boards", "takedowns", "audit", "early-access"]);
    expect(js).toMatch(/SA_SETTINGS_SECTIONS = \[\s*\{ id: "notifications"/);
    expect(js).toContain("sa-badge-danger");
  });

  it("has a panel for every section and stays noindex", () => {
    for (const p of ["panelOverview", "panelWorkspaces", "panelWorkspaceDetail", "panelUsers", "panelBoards", "panelTakedown", "panelAudit", "panelEarlyAccess", "panelNotifications"]) {
      expect(page, p).toContain(`id="${p}"`);
    }
    expect(page).toContain('content="noindex, nofollow"');
  });

  it("asks the shared chrome for the Super Admin header", () => {
    expect(js).toContain("superadmin: true");
  });

  it("keeps the copy free of em dashes", () => {
    expect(page).not.toContain("\u2014");
    expect(js).not.toContain("\u2014");
  });
});

describe("Super Admin notification settings endpoint", () => {
  it("needs a signed-in Super Admin", async () => {
    const res = await notificationsHandler(new Request("http://x/api/superadmin/notifications"));
    expect(res.status).toBe(401);
  });

  it("defaults every alert to on", () => {
    expect(DEFAULT_SUPERADMIN_PREFS).toEqual({ takedown_requests: true, early_access_signups: true, capacity_alerts: true });
  });
});
