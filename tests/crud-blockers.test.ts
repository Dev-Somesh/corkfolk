import { readdirSync, readFileSync } from "node:fs";
import type { Context } from "@netlify/functions";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  capabilityForRole,
  effectiveBoardRole,
  requireBoardRole,
  setJwtVerifierForTests,
} from "../netlify/functions/_lib/auth";
import { setDbPoolForTests, type DbClient } from "../netlify/functions/_lib/db";
import { setEmailSenderForTests } from "../netlify/functions/_lib/email";
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  setTermsEnforcementForTests,
} from "../netlify/functions/_lib/terms";
import meHandler from "../netlify/functions/me";
import storiesReviewHandler from "../netlify/functions/stories-review";
import superadminEarlyAccessHandler, {
  setNeonAuthUserCreatorForTests,
} from "../netlify/functions/superadmin-early-access";
import superadminUsersHandler from "../netlify/functions/superadmin-users";
import { resolveDestination } from "../src/lib/destination.js";

const ctx = {} as Context;

/* ------------------------------------------------------------------ */
/* 0. Expired sessions: exp from the JWT, refresh before and on 401    */
/* ------------------------------------------------------------------ */

function b64url(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj)).toString("base64url");
}
function makeJwt(exp: number, sub = "u1"): string {
  return `${b64url({ alg: "EdDSA" })}.${b64url({ sub, exp })}.sig`;
}

describe("0: session refresh", () => {
  let store: Record<string, string>;
  const now = () => Math.floor(Date.now() / 1000);

  beforeEach(() => {
    vi.resetModules();
    store = {};
    (globalThis as any).localStorage = {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
      removeItem: (k: string) => {
        delete store[k];
      },
    };
    (globalThis as any).window = { CORKFOLK_CONFIG: { neonAuthUrl: "https://auth.test/neondb/auth" }, location: { protocol: "http:", hostname: "localhost" } };
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete (globalThis as any).window;
    delete (globalThis as any).localStorage;
  });

  function getSessionResponse(token: string) {
    return new Response(JSON.stringify({ user: { id: "u1" }, session: { expiresAt: new Date(Date.now() + 7 * 86400e3).toISOString() } }), {
      status: 200,
      headers: { "set-auth-jwt": token },
    });
  }

  it("stores expires_at from the JWT exp claim (not now+3600)", async () => {
    const exp = now() + 900;
    const jwt = makeJwt(exp);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ user: { id: "u1" } }), { status: 200, headers: { "set-auth-jwt": jwt } })));
    const { verifySignInCode, jwtExpiry } = await import("../src/lib/auth.js");
    expect(jwtExpiry(jwt)).toBe(exp);
    const r = await verifySignInCode("a@b.co", "123456");
    expect(r.ok).toBe(true);
    expect(JSON.parse(store["corkfolk.auth.session"]).expires_at).toBe(exp);
  });

  it("refreshSession also uses the JWT exp, not the longer cookie session expiry", async () => {
    const exp = now() + 600;
    vi.stubGlobal("fetch", vi.fn(async () => getSessionResponse(makeJwt(exp))));
    const { refreshSession } = await import("../src/lib/auth.js");
    const s = await refreshSession();
    expect(s?.expires_at).toBe(exp);
  });

  it("refreshes before an API call when the token expires within 60 seconds", async () => {
    const old = makeJwt(now() + 30);
    const fresh = makeJwt(now() + 900);
    store["corkfolk.auth.session"] = JSON.stringify({ access_token: old, expires_at: now() + 30 });
    const calls: Array<{ url: string; auth?: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit = {}) => {
        const auth = (init.headers as Record<string, string> | undefined)?.Authorization;
        calls.push({ url: String(url), auth });
        if (String(url).includes("/get-session")) return getSessionResponse(fresh);
        return new Response("{}", { status: 200 });
      })
    );
    const { authedFetch } = await import("../src/lib/api.js");
    const res = await authedFetch("/api/boards", { method: "POST" });
    expect(res.status).toBe(200);
    expect(calls.map((c) => c.url)).toEqual(["https://auth.test/neondb/auth/get-session", "/api/boards"]);
    expect(calls[1].auth).toBe(`Bearer ${fresh}`);
  });

  it("on a 401, refreshes once and retries once; a second 401 is not retried (no loop)", async () => {
    const t1 = makeJwt(now() + 900, "a");
    const t2 = makeJwt(now() + 900, "b");
    store["corkfolk.auth.session"] = JSON.stringify({ access_token: t1, expires_at: now() + 900 });
    let apiCalls = 0;
    let refreshCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("/get-session")) {
          refreshCalls += 1;
          return getSessionResponse(t2);
        }
        apiCalls += 1;
        return new Response(JSON.stringify({ error: { code: "UNAUTHORIZED", message: "expired" } }), { status: 401 });
      })
    );
    const { authedFetch } = await import("../src/lib/api.js");
    const res = await authedFetch("/api/me");
    expect(res.status).toBe(401);
    expect(apiCalls).toBe(2);
    expect(refreshCalls).toBe(1);
  });

  it("apiFetch succeeds after a refresh and only shows the expired sheet when refresh fails", async () => {
    const t1 = makeJwt(now() + 900, "a");
    const t2 = makeJwt(now() + 900, "b");
    store["corkfolk.auth.session"] = JSON.stringify({ access_token: t1, expires_at: now() + 900 });
    let refreshWorks = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit = {}) => {
        if (String(url).includes("/get-session")) {
          return refreshWorks ? getSessionResponse(t2) : new Response("{}", { status: 401 });
        }
        const auth = (init.headers as Record<string, string>).Authorization;
        return auth === `Bearer ${t2}`
          ? new Response(JSON.stringify({ ok: true }), { status: 200 })
          : new Response(JSON.stringify({ error: { code: "UNAUTHORIZED", message: "x" } }), { status: 401 });
      })
    );
    const { apiFetch } = await import("../src/lib/api.js");
    const onBefore = vi.fn();
    await expect(apiFetch("/api/x", { method: "POST", body: { a: 1 }, onBeforeSessionExpired: onBefore })).resolves.toEqual({ ok: true });
    expect(onBefore).not.toHaveBeenCalled();

    refreshWorks = false;
    store["corkfolk.auth.session"] = JSON.stringify({ access_token: t1, expires_at: now() + 900 });
    await expect(apiFetch("/api/x", { method: "POST", body: { a: 1 }, onBeforeSessionExpired: onBefore })).rejects.toMatchObject({ status: 401 });
    // The draft is saved before the session-expired sheet opens.
    expect(onBefore).toHaveBeenCalledTimes(1);
  });

  it("signed-out visitors never trigger a refresh request", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", f);
    const { authedFetch } = await import("../src/lib/api.js");
    await authedFetch("/api/boards/x");
    expect(f).toHaveBeenCalledTimes(1);
  });
});

/* ------------------------------------------------------------------ */
/* 2. Workspace roles map to board capabilities                       */
/* ------------------------------------------------------------------ */

describe("2: workspace roles on board access", () => {
  afterEach(() => setDbPoolForTests(null));

  it("maps roles the same way as has_board_role/is_board_member", () => {
    expect(capabilityForRole(effectiveBoardRole({ ws_role: "owner" }))).toBe("owner");
    expect(capabilityForRole(effectiveBoardRole({ ws_role: "admin" }))).toBe("owner");
    expect(capabilityForRole(effectiveBoardRole({ ws_role: "editor" }))).toBe("editor");
    expect(capabilityForRole(effectiveBoardRole({ ws_role: "contributor" }))).toBe("viewer");
    expect(capabilityForRole(effectiveBoardRole({ ws_role: "viewer" }))).toBe("viewer");
    expect(capabilityForRole(effectiveBoardRole({ member_role: "editor", ws_role: "viewer" }))).toBe("editor");
    expect(capabilityForRole(effectiveBoardRole({ grant_role: "admin" }))).toBe("owner");
    expect(capabilityForRole(effectiveBoardRole({}))).toBeNull();
  });

  const dbWith = (row: Record<string, unknown>): DbClient => ({
    async query<T extends Record<string, unknown>>() {
      return {
        rows: [
          {
            id: "b1",
            slug: "s",
            title: "t",
            status: "active",
            visibility: "unlisted",
            created_by: "owner",
            owner_status: "active",
            member_role: null,
            ...row,
          } as unknown as T,
        ],
        rowCount: 1,
      };
    },
  });

  it("workspace Editor passes the review check without a board_members row", async () => {
    const r = await requireBoardRole(dbWith({ ws_role: "editor" }), "s", "u", ["owner", "editor"], true);
    expect(r.role).toBe("editor");
    expect(r.readOnly).toBe(false);
  });

  it("workspace Viewer is read-only: allowed where viewer is allowed, refused elsewhere", async () => {
    const r = await requireBoardRole(dbWith({ ws_role: "viewer" }), "s", "u", ["owner", "editor", "viewer"], true);
    expect(r.readOnly).toBe(true);
    await expect(requireBoardRole(dbWith({ ws_role: "viewer" }), "s", "u", ["owner", "editor"], true)).rejects.toMatchObject({ status: 403 });
  });

  it("admin page reads the read-only flag and hides write controls", () => {
    const js = readFileSync("src/pages/admin.js", "utf8");
    expect(js).toContain("adminData.readOnly");
    expect(js).toContain('classList.toggle("is-readonly"');
    const css = readFileSync("src/styles/app.css", "utf8");
    expect(css).toContain("#adminWorkspace.is-readonly [data-action]");
  });
});

/* ------------------------------------------------------------------ */
/* 3, 5, 7: /api/me, early access invite audit, terms gate            */
/* ------------------------------------------------------------------ */

type Q = (sql: string, params: unknown[]) => { rows: unknown[]; rowCount: number } | null;
function mockPool(account: Record<string, unknown>, extra: Q = () => null) {
  setDbPoolForTests({
    connect: async () => ({
      release() {},
      async query<T extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
        const s = sql.replace(/\s+/g, " ").trim();
        const hit = extra(s, params);
        if (hit) return hit as { rows: T[]; rowCount: number };
        if (s.startsWith("INSERT INTO public.accounts")) {
          return { rows: [account as T], rowCount: 1 };
        }
        return { rows: [] as T[], rowCount: 0 };
      },
    }),
  });
}

describe("3, 5, 7: Super Admin landing, invite audit, terms gate", () => {
  const savedSuperAdmins = process.env.SUPERADMIN_USER_IDS;
  const accepted = { terms_version: CURRENT_TERMS_VERSION, privacy_version: CURRENT_PRIVACY_VERSION };
  const sa = { user_id: "sa-1", email: "sa@example.com", display_name: "SA", plan_tier: "free", status: "active" };

  beforeEach(() => {
    process.env.SUPERADMIN_USER_IDS = "sa-1";
    setJwtVerifierForTests(async () => ({ sub: "sa-1", email: "sa@example.com", email_verified: true, name: "SA" }));
  });
  afterEach(() => {
    setJwtVerifierForTests(null);
    setDbPoolForTests(null);
    setTermsEnforcementForTests(null);
    setEmailSenderForTests(null);
    setNeonAuthUserCreatorForTests(null);
    if (savedSuperAdmins === undefined) delete process.env.SUPERADMIN_USER_IDS;
    else process.env.SUPERADMIN_USER_IDS = savedSuperAdmins;
  });

  it("3: /api/me returns top-level isSuperAdmin and the sign-in page routes it to the dashboard", async () => {
    mockPool({ ...sa, ...accepted });
    const res = await meHandler(new Request("https://corkfolk.test/api/me", { headers: { Authorization: "Bearer x" } }), ctx);
    expect(res.status).toBe(200);
    const meData = (await res.json()) as { isSuperAdmin: boolean; workspaces: unknown[] };
    expect(meData.isSuperAdmin).toBe(true);
    // Real API data, with workspaces present (the case that used to land on /workspace.html).
    expect(resolveDestination(false, "/create.html", { ...meData, workspaces: [{ id: "w" }] })).toBe("/superadmin.html");
    expect(resolveDestination(false, "/create.html", { isSuperAdmin: false, workspaces: [{ id: "w" }] })).toBe("/workspace.html");
  });

  it("5: a finished invite reports success even if the audit write fails", async () => {
    setEmailSenderForTests(async () => ({ sent: true, id: "m1" }));
    setNeonAuthUserCreatorForTests(async () => {});
    const signup = { id: "40000000-0000-4000-8000-000000000009", email: "e@example.com", name: "E", invited_at: null, invited_by: null };
    mockPool({ ...sa, ...accepted }, (s) => {
      if (s.startsWith("UPDATE public.early_access_signups")) return { rows: [{ id: signup.id }], rowCount: 1 };
      if (s.includes("FROM public.early_access_signups")) return { rows: [signup], rowCount: 1 };
      if (s.startsWith("INSERT INTO public.platform_audit_log")) {
        expect(s).toContain("actor_user_id");
        expect(s).not.toMatch(/\bactor_id\b|\breason\b/);
        throw new Error("audit table unavailable");
      }
      return null;
    });
    const res = await superadminEarlyAccessHandler(
      new Request(`https://corkfolk.test/api/superadmin/early-access/${signup.id}/invite`, { method: "POST", headers: { Authorization: "Bearer x" } }),
      ctx
    );
    expect(res.status).toBe(200);
  });

  it("4: early access list counts stories by created_by (the real column)", () => {
    const src = readFileSync("netlify/functions/superadmin-early-access.ts", "utf8");
    expect(src).not.toContain("submitted_by");
    const schema = readdirSync("db/migrations").map((f) => readFileSync(`db/migrations/${f}`, "utf8")).join("\n");
    expect(schema).not.toMatch(/submitted_by/);
  });

  it("7: writes return 403 TERMS_REQUIRED until accepted; Super Admins are not exempt", async () => {
    setTermsEnforcementForTests(true);
    mockPool({ ...sa, terms_version: null, privacy_version: null });
    const patch = await superadminUsersHandler(
      new Request("https://corkfolk.test/api/superadmin/users/u2", {
        method: "PATCH",
        headers: { Authorization: "Bearer x", "Content-Type": "application/json" },
        body: JSON.stringify({ status: "suspended" }),
      }),
      ctx
    );
    expect(patch.status).toBe(403);
    expect(((await patch.json()) as { error: { code: string } }).error.code).toBe("TERMS_REQUIRED");

    const review = await storiesReviewHandler(
      new Request("https://corkfolk.test/api/stories/40000000-0000-4000-8000-000000000001/review", {
        method: "POST",
        headers: { Authorization: "Bearer x", "Content-Type": "application/json" },
        body: JSON.stringify({ action: "approve" }),
      }),
      ctx
    );
    expect(review.status).toBe(403);
    expect(((await review.json()) as { error: { code: string } }).error.code).toBe("TERMS_REQUIRED");

    const me = await meHandler(new Request("https://corkfolk.test/api/me", { headers: { Authorization: "Bearer x" } }), ctx);
    expect(me.status).toBe(200);

    mockPool({ ...sa, terms_version: null, privacy_version: null }, (s) =>
      s.startsWith("UPDATE public.accounts SET terms_version") ? { rows: [accepted], rowCount: 1 } : null
    );
    const accept = await meHandler(
      new Request("https://corkfolk.test/api/me/accept-terms", {
        method: "POST",
        headers: { Authorization: "Bearer x", "Content-Type": "application/json" },
        body: JSON.stringify({ termsVersion: CURRENT_TERMS_VERSION, privacyVersion: CURRENT_PRIVACY_VERSION }),
      }),
      ctx
    );
    expect(accept.status).toBe(200);
  });
});

/* ------------------------------------------------------------------ */
/* 6, 8, 9: UI and routing                                             */
/* ------------------------------------------------------------------ */

describe("6, 8, 9: early access errors, Netlify routing, guardian field", () => {
  it("6: the Early access tab shows the shared error screen instead of an empty list", () => {
    const js = readFileSync("src/pages/superadmin.js", "utf8");
    const fn = js.slice(js.indexOf("async function loadEarlyAccess"), js.indexOf("async function loadUsers"));
    expect(fn).toContain("renderLoadError(err");
    expect(fn).not.toMatch(/\.catch\(\(\) => \(\{ signups: \[\]/);
  });

  it("8: no /api redirect repeats a function's config.path (except /api/health, which has none)", () => {
    const toml = readFileSync("netlify.toml", "utf8");
    const froms = [...toml.matchAll(/from\s*=\s*"([^"]+)"/g)].map((m) => m[1]);
    expect(froms.filter((f) => f.startsWith("/api/"))).toEqual(["/api/health"]);
    expect(froms).toContain("/auth/*");
    expect(froms).toContain("/b/:slug/admin");

    // Every path+method pair belongs to exactly one function.
    const owners = new Map<string, string>();
    for (const f of readdirSync("netlify/functions").filter((n) => n.endsWith(".ts"))) {
      const src = readFileSync(`netlify/functions/${f}`, "utf8");
      const cfg = src.match(/export const config: Config = \{([\s\S]*?)\n\};/);
      if (!cfg || !/path:/.test(cfg[1])) continue;
      const paths = [...cfg[1].matchAll(/"(\/api\/[^"]+)"/g)].map((m) => m[1]);
      const methods = [...(cfg[1].match(/method:\s*([\s\S]*?)(,\s*$|$)/m)?.[1] ?? "").matchAll(/"([A-Z]+)"/g)].map((m) => m[1]);
      for (const p of paths) for (const m of methods) {
        const key = `${m} ${p}`;
        expect(owners.get(key), `${key} claimed twice`).toBeUndefined();
        owners.set(key, f);
      }
    }
    expect(owners.get("PATCH /api/boards/:slug")).toBe("boards-get.ts");
    expect(owners.get("DELETE /api/boards/:slug")).toBe("boards-get.ts");
    expect(owners.get("PATCH /api/stories/:id")).toBe("stories-own.ts");
    expect(owners.get("DELETE /api/stories/:id")).toBe("stories-delete.ts");
    expect(owners.get("POST /api/workspaces/:id/invites")).toBe("workspace-invites.ts");
  });

  it("9: 'How the guardian agreed' is required for minors", () => {
    const html = readFileSync("submit.html", "utf8");
    expect(html).toMatch(/How the guardian agreed <span class="hint">\(required\)<\/span>/);
    expect(html).toContain('<option value="">Choose one</option>');
    const js = readFileSync("src/pages/submit.js", "utf8");
    expect(js).toContain("guardianMethodSel.required = checked");
  });
});
