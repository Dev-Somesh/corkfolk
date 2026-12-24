import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { emptyStateHtml, errorCodeFor, errorScreenHtml, skeletonHtml } from "../src/lib/ui.js";

const EM_DASH = "\u2014";

describe("System states: shared helpers in ui.js", () => {
  it("maps API errors to the right screen", () => {
    expect(errorCodeFor({ status: 403 })).toBe(403);
    expect(errorCodeFor({ status: 404 })).toBe(404);
    expect(errorCodeFor({ status: 500 })).toBe(500);
    expect(errorCodeFor({ status: 502 })).toBe(500);
    expect(errorCodeFor(new Error("network"))).toBe(500);
  });

  it("builds the 403 screen from the signed-in person and escapes everything", () => {
    const html = errorScreenHtml(403, {
      email: "<b>jo</b>@example.com",
      role: "contributor",
      workspaceName: "Riverside & Co",
      helpers: [{ name: "Priya Shah", email: "priya@example.com", role: "owner" }],
    });
    expect(html).toContain("You do not have access to this page");
    expect(html).toContain("&lt;b&gt;jo&lt;/b&gt;@example.com");
    expect(html).toContain("Riverside &amp; Co");
    expect(html).toContain(">PS<");
    expect(html).toContain("Back to workspace");
    expect(html).not.toContain("<b>jo</b>");
  });

  it("leaves out Ask an admin when nobody with an email is known", () => {
    const html = errorScreenHtml(403, {});
    expect(html).not.toContain("Ask an admin");
    expect(html).not.toContain("Who can help");
  });

  it("shows the request id on the 500 screen only when there is one", () => {
    expect(errorScreenHtml(500, { requestId: "cf-7Q2X9" })).toContain("Copy error ID: <span class=\"cf-state-reqid\">cf-7Q2X9</span>");
    const noId = errorScreenHtml(500, {});
    expect(noId).not.toContain("Copy error ID");
    expect(noId).toContain("Try again");
  });

  it("falls back to 500 for unknown codes and offers Go back on 404", () => {
    expect(errorScreenHtml(418, {})).toContain('data-code="500"');
    const html = errorScreenHtml(404, {});
    expect(html).toContain("This page came unpinned");
    expect(html).toContain('data-state-action="back"');
  });

  it("renders skeletons for lists, cards and tables, marked busy for screen readers", () => {
    const list = skeletonHtml({ kind: "list", count: 3 });
    expect(list).toContain('aria-busy="true"');
    expect(list.match(/cf-skeleton-item/g)).toHaveLength(3);
    expect(skeletonHtml({ kind: "table", count: 2 }).match(/cf-skeleton-row/g)).toHaveLength(2);
    expect(skeletonHtml({ kind: "board", count: 4 }).match(/cf-skeleton-card/g)).toHaveLength(4);
    expect(skeletonHtml({ kind: "cards", count: 999 }).match(/cf-skeleton-card/g)).toHaveLength(24);
  });

  it("renders empty states with an icon, escaped text and an optional action", () => {
    const html = emptyStateHtml({ icon: "inbox", title: "Nothing to review", body: "New <stories> land here.", actionLabel: "Invite people", actionHref: "/admin.html#invites" });
    expect(html).toContain("<svg");
    expect(html).toContain("New &lt;stories&gt; land here.");
    expect(html).toContain('href="/admin.html#invites"');
    expect(emptyStateHtml({ title: "x", actionLabel: "Go" })).toContain("data-empty-action");
    expect(emptyStateHtml({ title: "x" })).not.toContain("btn-primary");
  });

  it("keeps system state copy free of em dashes and fixed code-expiry minutes", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src/lib/ui.js"), "utf8");
    const css = fs.readFileSync(path.join(process.cwd(), "src/styles/states.css"), "utf8");
    const page404 = fs.readFileSync(path.join(process.cwd(), "404.html"), "utf8");
    for (const text of [src, css, page404]) {
      expect(text).not.toContain(EM_DASH);
      expect(text).not.toMatch(/\d+\s*minutes/i);
    }
    expect(css).toContain("prefers-reduced-motion: no-preference");
    expect(page404).toContain("This page came unpinned");
  });
});
