import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { getInitials, getMobileMenuForRole, getNavItemsForRole, renderPublicFooterHtml, renderTabBarHtml } from "../src/lib/chrome.js";
import { planTagHtml, roleTagHtml, statusTagHtml } from "../src/lib/ui.js";

describe("B0 Foundations: chrome, roles, tags, and page hygiene", () => {
  it("computes initials cleanly from name or email", () => {
    expect(getInitials("Maya Arden", "maya@example.com")).toBe("MA");
    expect(getInitials("Priya", "priya@example.com")).toBe("PR");
    expect(getInitials("", "sam@example.com")).toBe("SA");
    expect(getInitials("", "")).toBe("CF");
  });

  it("top nav is Boards, Workspace and board Admin by role; no Map, no Super Admin", () => {
    const ownerNav = getNavItemsForRole("owner", false).map((i) => i.href);
    expect(ownerNav).toEqual(["/board.html", "/workspace.html", "/admin.html"]);
    expect(getNavItemsForRole("admin", false).map((i) => i.href)).toEqual(["/board.html", "/workspace.html", "/admin.html"]);

    const contribNav = getNavItemsForRole("contributor", false).map((i) => i.href);
    expect(contribNav).toEqual(["/board.html", "/workspace.html"]);

    const viewerNav = getNavItemsForRole("viewer", false).map((i) => i.href);
    expect(viewerNav).toEqual(["/board.html"]);

    // Super Admin lives only in the profile menu on app pages.
    const saNav = getNavItemsForRole("owner", true).map((i) => i.href);
    expect(saNav).not.toContain("/superadmin.html");
    for (const r of ["owner", "admin", "contributor", "viewer"]) {
      expect(getNavItemsForRole(r, true).map((i) => i.href)).not.toContain("/map.html");
    }
  });

  it("phone menus follow the five role designs and only link to real pages", () => {
    const labels = (r: string, sa = false) =>
      getMobileMenuForRole(r, sa).flatMap((s: { items: { label: string }[] }) => s.items.map((i) => i.label));
    expect(labels("owner")).toContain("Review queue");
    expect(labels("contributor")).toContain("Add a story");
    expect(labels("contributor")).not.toContain("Review queue");
    expect(labels("viewer")).not.toContain("Add a story");
    expect(labels("viewer", true)).toContain("Takedowns");
    expect(labels("owner")).not.toContain("Takedowns");
    for (const r of ["owner", "admin", "contributor", "viewer"]) expect(labels(r)).toContain("Profile and settings");
  });

  it("tab bar shows Board, Map, Add, Me; viewers get no Add; full-screen submit gets none", () => {
    const me = (role: string) => ({ account: { email: "a@example.com" }, activeWorkspace: { role } });
    const owner = renderTabBarHtml(me("owner"), { currentPage: "board.html", slug: "fam" });
    expect(owner).toContain('href="/b/fam/map"');
    expect(owner).toContain('data-tab="add"');
    expect(owner).toContain('data-tab="me"');
    expect(renderTabBarHtml(me("viewer"), { currentPage: "map.html" })).not.toContain('data-tab="add"');
    expect(renderTabBarHtml(me("owner"), { currentPage: "submit.html" })).toBe("");
    expect(renderTabBarHtml(null, { currentPage: "board.html" })).toBe("");
  });

  it("renders public footer with only existing pages", () => {
    const html = renderPublicFooterHtml();
    expect(html).toContain("/guide.html");
    expect(html).toContain("/privacy.html");
    expect(html).toContain("/terms.html");
    expect(html).toContain("/takedown.html");
    expect(html).not.toContain("/help.html");
    expect(html).not.toContain("/cookies.html");
    expect(html).not.toContain("/board.html");
  });

  it("renders status, plan, and role tags with expected attributes", () => {
    expect(statusTagHtml("pending_review")).toContain('data-status="pending_review"');
    expect(statusTagHtml("pending_review")).toContain("In review");
    expect(planTagHtml("team")).toContain('data-plan="team"');
    expect(roleTagHtml("super_admin")).toContain("Super Admin");
    expect(roleTagHtml("contributor")).toContain('data-tone="1"');
  });

  it("removes demo buttons from signed-in pages and CEO wording from superadmin.html", () => {
    const signedInPages = ["workspace.html", "admin.html", "superadmin.html", "create.html", "accept-invite.html"];
    for (const file of signedInPages) {
      const html = fs.readFileSync(path.join(process.cwd(), file), "utf8");
      expect(html).not.toContain("Demo board");
      expect(html).not.toContain("Preview workspace demo");
      expect(html).not.toContain("Preview admin demo");
      expect(html).not.toContain("Preview superadmin demo");
      expect(html).toContain("cf-chrome-header");
      expect(html).toContain("cf-chrome-footer");
    }

    const saHtml = fs.readFileSync(path.join(process.cwd(), "superadmin.html"), "utf8");
    expect(saHtml).not.toContain("CEO Platform Control Panel");
  });
});
