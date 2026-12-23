import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { getInitials, getNavItemsForRole, renderPublicFooterHtml } from "../src/lib/chrome.js";
import { planTagHtml, roleTagHtml, statusTagHtml } from "../src/lib/ui.js";

describe("B0 Foundations: chrome, roles, tags, and page hygiene", () => {
  it("computes initials cleanly from name or email", () => {
    expect(getInitials("Maya Arden", "maya@example.com")).toBe("MA");
    expect(getInitials("Priya", "priya@example.com")).toBe("PR");
    expect(getInitials("", "sam@example.com")).toBe("SA");
    expect(getInitials("", "")).toBe("CF");
  });

  it("hides Admin link for non-super-admins and restricts Workspace for viewers", () => {
    const ownerNav = getNavItemsForRole("owner", false).map((i) => i.href);
    expect(ownerNav).toEqual(["/board.html", "/workspace.html", "/map.html"]);

    const contribNav = getNavItemsForRole("contributor", false).map((i) => i.href);
    expect(contribNav).toEqual(["/board.html", "/workspace.html", "/map.html"]);
    expect(contribNav).not.toContain("/superadmin.html");
    expect(contribNav).not.toContain("/admin.html");

    const viewerNav = getNavItemsForRole("viewer", false).map((i) => i.href);
    expect(viewerNav).toEqual(["/board.html", "/map.html"]);
    expect(viewerNav).not.toContain("/superadmin.html");
    expect(viewerNav).not.toContain("/admin.html");

    const saNav = getNavItemsForRole("owner", true).map((i) => i.href);
    expect(saNav).toContain("/superadmin.html");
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
