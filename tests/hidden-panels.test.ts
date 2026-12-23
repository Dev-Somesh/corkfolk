import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("hidden admin panels stay hidden", () => {
  it("tokens.css makes [hidden] win over class display rules", () => {
    const css = readFileSync("src/styles/tokens.css", "utf8");
    expect(css).toMatch(/\[hidden\]\s*{\s*display:\s*none\s*!important;?\s*}/);
  });

  it("every page loads tokens.css", () => {
    const pages = readdirSync(".").filter((f) => f.endsWith(".html"));
    for (const page of pages) {
      expect(readFileSync(page, "utf8"), page).toContain("tokens.css");
    }
  });

  it("Super Admin sends signed-out visitors to sign in before showing anything", () => {
    const js = readFileSync("src/pages/superadmin.js", "utf8");
    expect(js).toContain('window.location.replace("/login.html?next="');
    const html = readFileSync("superadmin.html", "utf8");
    expect(html).toMatch(/id="saWorkspace"[^>]*hidden/);
  });
});
