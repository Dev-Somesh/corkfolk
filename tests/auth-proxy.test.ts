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
    expect(readFileSync("src/lib/destination.js", "utf8")).toContain("return \"/superadmin.html\"");
    expect(js).toContain("resolveDestination(");
  });
});

describe("stale sessions are dropped", () => {
  it("getSession ignores a non-JWT token", async () => {
    const store: Record<string, string> = {};
    (globalThis as any).localStorage = {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => { store[k] = v; },
      removeItem: (k: string) => { delete store[k]; },
    };
    store["corkfolk.auth.session"] = JSON.stringify({ access_token: "opaque-session-id", expires_at: 9999999999 });
    const { getSession } = await import("../src/lib/auth.js");
    expect(getSession()).toBeNull();
    expect(store["corkfolk.auth.session"]).toBeUndefined();
  });

  it("login signs out and shows the form when /api/me says 401", () => {
    const js = readFileSync("src/pages/login.js", "utf8");
    expect(js).toContain("meRes.status === 401");
  });
});
