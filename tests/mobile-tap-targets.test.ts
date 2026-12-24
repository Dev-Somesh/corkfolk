import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (f: string) => readFileSync(join(root, f), "utf8");

describe("mobile layout guards", () => {
  it.each(["cookies.html", "privacy.html", "terms.html", "guidelines.html"])(
    "%s: the legal contents column can shrink on small screens",
    (page) => {
      const html = read(page);
      const mobile = html.slice(html.lastIndexOf("@media (max-width: 820px)"));
      expect(mobile).toMatch(/\.legal-shell\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    },
  );

  it("cookies.html: the cookie table scrolls instead of widening the page", () => {
    expect(read("cookies.html")).toMatch(/\.cookie-table\s*\{\s*display:\s*block;\s*overflow-x:\s*auto;/);
  });

  it("header logo link and focused skip link are at least 44px tall", () => {
    expect(read("src/styles/app.css")).toMatch(/\.cf-brand\s*\{[^}]*min-height:\s*44px/);
    expect(read("src/styles/tokens.css")).toMatch(/\.skip-link:focus[^{]*\{[^}]*min-height:\s*44px/);
  });

  it("map count badges have a 44px hit area", () => {
    expect(read("map.html")).toMatch(/\.country-badge::before\s*\{[^}]*height:\s*44px/);
  });

  it("takedown confirm label and index controls reach 44px", () => {
    expect(read("takedown.html")).toMatch(/\.td-check-field label\s*\{[^}]*min-height:\s*44px/);
    const index = read("index.html");
    expect(index).toMatch(/\.sway-toggle\s*\{[^}]*min-block-size:\s*44px/);
    expect(index).toMatch(/\.qp-field select\s*\{[^}]*min-block-size:\s*44px/);
    expect(read("src/styles/app.css")).toMatch(/\.cf-shape-option\s*\{[^}]*min-height:\s*44px/);
  });
});
