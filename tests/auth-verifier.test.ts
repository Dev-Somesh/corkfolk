import { describe, it, expect, beforeEach, vi } from "vitest";

describe("refreshSession with Neon Auth session verifier", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });

  it("forwards the verifier, uses the set-auth-jwt header and strips the verifier", async () => {
    const replaceState = vi.fn();
    vi.stubGlobal("window", {
      CORKFOLK_CONFIG: { neonAuthUrl: "https://auth.example.test/neondb/auth" },
      location: { search: "?neon_auth_session_verifier=abc123&next=x", href: "https://corkfolk.test/create.html?neon_auth_session_verifier=abc123&next=x", hash: "" },
      history: { state: null, replaceState },
    });
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain("/get-session?neon_auth_session_verifier=abc123");
      return {
        ok: true,
        headers: { get: (h: string) => (h === "set-auth-jwt" ? "jwt-token" : null) },
        json: async () => ({ user: { id: "u1", email: "a@b.test" }, session: { token: "opaque" } }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);
    const { refreshSession } = await import("../src/lib/auth.js");
    const session = await refreshSession();
    expect(session?.access_token).toBe("jwt-token");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(replaceState).toHaveBeenCalledWith(null, "", "/create.html?next=x");
  });

  it("keeps Google hidden unless the flag is on", async () => {
    vi.stubGlobal("window", { CORKFOLK_CONFIG: { neonAuthUrl: "https://auth.example.test" } });
    let mod = await import("../src/lib/auth.js");
    expect(mod.isGoogleEnabled()).toBe(false);
    vi.resetModules();
    vi.stubGlobal("window", { CORKFOLK_CONFIG: { neonAuthUrl: "https://auth.example.test", googleSignIn: true } });
    mod = await import("../src/lib/auth.js");
    expect(mod.isGoogleEnabled()).toBe(true);
  });

  it("signs in with an emailed code and stores the JWT", async () => {
    vi.stubGlobal("window", { CORKFOLK_CONFIG: { neonAuthUrl: "https://auth.example.test/neondb/auth" } });
    const calls: Array<{ url: string; body: any }> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: any) => {
      calls.push({ url, body: JSON.parse(init.body) });
      return {
        ok: true,
        headers: { get: (h: string) => (h === "set-auth-jwt" ? "h.jwt-otp.s" : null) },
        json: async () => (url.endsWith("/sign-in/email-otp") ? { user: { id: "u1" }, token: "opaque" } : { success: true }),
      };
    }));
    const auth = await import("../src/lib/auth.js");
    expect((await auth.sendSignInCode("a@b.test")).ok).toBe(true);
    expect(calls[0]).toEqual({ url: "https://auth.example.test/neondb/auth/email-otp/send-verification-otp", body: { email: "a@b.test", type: "sign-in" } });
    const r = await auth.verifySignInCode("a@b.test", "123 456");
    expect(r.ok).toBe(true);
    expect(calls[1].body).toEqual({ email: "a@b.test", otp: "123456" });
    expect(auth.getAccessToken()).toBe("h.jwt-otp.s");
  });
});
