import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("sign-in goes through the same-origin proxy", () => {
  it("netlify.toml proxies /auth/* to Neon Auth before other rules", () => {
    const toml = readFileSync("netlify.toml", "utf8");
    const first = toml.indexOf("[[redirects]]");
    expect(toml.slice(first, first + 400)).toMatch(/from = "\/auth\/\*"[\s\S]*status = 200[\s\S]*force = true/);
  });

  it("the client uses /auth on corkfolk.com", () => {
    const js = readFileSync("src/lib/auth.js", "utf8");
    expect(js).toContain("`${win.location.origin}/auth`");
  });

  it("Super Admins land on the dashboard after sign-in", () => {
    const js = readFileSync("src/pages/login.js", "utf8");
    expect(js).toContain('if (meData?.isSuperAdmin) return "/superadmin.html";');
  });
});
