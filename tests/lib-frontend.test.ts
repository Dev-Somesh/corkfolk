import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  esc,
  resolvePhotoUrl,
  safeImgUrl,
  safeShape,
  safeTape,
  slugify,
  youtubeId,
} from "../src/lib/sanitize.js";
import {
  findTemplateForRole,
  getTemplateRoles,
  getTemplates,
} from "../src/lib/templates.js";
import {
  MAX_UPLOAD_BYTES,
  uploadStoryImage,
  validateImageFile,
} from "../src/lib/upload.js";
import { loadBoardData } from "../src/lib/board-data.js";
import {
  acceptTerms,
  fetchMe,
  getAccessToken,
  getOAuthUrl,
  getSession,
  isConfigured,
  mapNeonAuthError,
  parseRetryAfterSeconds,
  parseSessionFromHash,
  refreshSession,
  sendMagicLink,
  sendSignInCode,
  signOut,
  verifySignInCode,
} from "../src/lib/auth.js";

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
  };
}

describe("src/lib/sanitize.js", () => {
  it("esc() escapes XSS vectors including script tags, event handlers, and quotes", () => {
    const vector = `<script>alert("xss")</script><img src=x onerror='alert(1)&'>`;
    const escaped = esc(vector);
    expect(escaped).toBe(
      "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;&lt;img src=x onerror=&#39;alert(1)&amp;&#39;&gt;"
    );
    expect(escaped).not.toContain("<");
    expect(escaped).not.toContain(">");
    expect(esc(null)).toBe("");
    expect(esc(undefined)).toBe("");
    expect(esc(42)).toBe("42");
  });

  it("safeImgUrl() blocks javascript:, data:text/html, and http:, while allowing https:, safe data:image, and relative URLs when location.origin exists", () => {
    expect(safeImgUrl("javascript:alert(1)")).toBe("");
    expect(safeImgUrl("  JAVASCRIPT:alert(1)  ")).toBe("");
    expect(safeImgUrl("data:text/html,<script>alert(1)</script>")).toBe("");
    expect(safeImgUrl("http://example.com/photo.jpg")).toBe("");
    expect(safeImgUrl("vbscript:msgbox(1)")).toBe("");

    expect(safeImgUrl("https://cdn.corkfolk.test/img.webp")).toBe(
      "https://cdn.corkfolk.test/img.webp"
    );
    expect(safeImgUrl("data:image/png;base64,iVBORw0KGgo=")).toBe(
      "data:image/png;base64,iVBORw0KGgo="
    );
    expect(safeImgUrl("data:image/svg+xml;utf8,<svg></svg>")).toBe(
      "data:image/svg+xml;utf8,<svg></svg>"
    );

    vi.stubGlobal("location", { origin: "https://corkfolk.netlify.app" });
    expect(safeImgUrl("/media/pic.webp")).toBe(
      "https://corkfolk.netlify.app/media/pic.webp"
    );
    vi.unstubAllGlobals();
  });

  it("youtubeId() extracts 11-character IDs from watch, share, embed, nocookie, and shorts URLs", () => {
    expect(youtubeId("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe(
      "dQw4w9WgXcQ"
    );
    expect(youtubeId("https://youtu.be/abc_DEF-123?t=10")).toBe("abc_DEF-123");
    expect(
      youtubeId("https://www.youtube-nocookie.com/embed/xyz12345678?rel=0")
    ).toBe("xyz12345678");
    expect(youtubeId("https://www.youtube.com/shorts/shortId_901")).toBe(
      "shortId_901"
    );
    expect(youtubeId("https://example.com/not-youtube")).toBeNull();
    expect(youtubeId("")).toBeNull();
  });

  it("resolvePhotoUrl() rewrites Google Drive links and validates https URLs", () => {
    expect(
      resolvePhotoUrl(
        "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing"
      )
    ).toBe("https://drive.google.com/thumbnail?id=1AbCdEfGhIjKlMnOp&sz=w1000");
    expect(
      resolvePhotoUrl("https://drive.google.com/open?id=9ZyXwVuTsR")
    ).toBe("https://drive.google.com/thumbnail?id=9ZyXwVuTsR&sz=w1000");
    expect(resolvePhotoUrl("http://insecure.example.com/a.jpg")).toBeNull();
    expect(resolvePhotoUrl("https://images.example.org/a.webp")).toBe(
      "https://images.example.org/a.webp"
    );
  });

  it("slugify() avoids reserving 'all', handles Unicode letters, and uses fallback when empty", () => {
    expect(slugify("All")).toBe("all-role");
    expect(slugify("ALL")).toBe("all-role");
    expect(slugify("Café Música")).toBe("café-música");
    expect(slugify("Senior Volunteer!")).toBe("senior-volunteer");
    expect(slugify("!!!", "guest")).toBe("guest");
  });

  it("safeShape() and safeTape() whitelist valid values and fall back safely", () => {
    expect(safeShape("shape-polaroid")).toBe("shape-polaroid");
    expect(safeShape("shape-evil\" onclick=\"alert(1)")).toBe("shape-notebook");
    expect(safeTape("t2")).toBe("t2");
    expect(safeTape("t99")).toBe("t0");
  });
});

describe("src/lib/templates.js", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns built-in templates, clones role lists, and finds matching template keys", () => {
    const templates = getTemplates();
    expect(Object.keys(templates)).toEqual(
      expect.arrayContaining(["community", "team", "family", "event"])
    );
    expect(Object.keys(templates)).not.toContain("school");

    const roles = getTemplateRoles("community");
    expect(roles.length).toBeGreaterThanOrEqual(3);
    roles[0].label = "Mutated";
    expect(getTemplateRoles("community")[0].label).not.toBe("Mutated");

    expect(findTemplateForRole("educator")).toBeNull();
    expect(findTemplateForRole("volunteer")).toBe("community");
    expect(findTemplateForRole("nonexistent")).toBeNull();
  });

  it("prefers window.BOARD_TEMPLATES when defined", () => {
    vi.stubGlobal("window", {
      BOARD_TEMPLATES: {
        custom: {
          label: "Custom",
          roles: [{ id: "curator", label: "Curator", plural: "Curators", icon: "🎨", tone: 0 }],
        },
      },
    });
    expect(Object.keys(getTemplates())).toEqual(["custom"]);
    expect(findTemplateForRole("curator")).toBe("custom");
  });
});

describe("src/lib/upload.js", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("validateImageFile() enforces 5 MB limit, non-empty size, and allowed MIME types", () => {
    expect(validateImageFile(null).ok).toBe(false);
    expect(
      validateImageFile({ type: "image/svg+xml", size: 1024 }).ok
    ).toBe(false);
    expect(
      validateImageFile({ type: "text/html", size: 1024 }).ok
    ).toBe(false);
    expect(
      validateImageFile({ type: "image/jpeg", size: 0 }).ok
    ).toBe(false);
    expect(
      validateImageFile({ type: "image/jpeg", size: MAX_UPLOAD_BYTES + 1 }).ok
    ).toBe(false);
    expect(
      validateImageFile({ type: "image/webp", size: MAX_UPLOAD_BYTES }).ok
    ).toBe(true);
    expect(
      validateImageFile({ type: "image/png", size: 12345 }).ok
    ).toBe(true);
    expect(
      validateImageFile({ type: "image/gif", size: 12345 }).ok
    ).toBe(true);
  });

  it("uploadStoryImage() requests signed URL, PUTs bytes, and forwards finalizeToken + inviteToken to finalize", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url === "/api/media/upload-url") {
        return new Response(
          JSON.stringify({
            mediaId: "11111111-1111-4111-8111-111111111111",
            uploadUrl: "https://storage.example.test/signed-raw-put",
            expiresAt: "2026-12-05T02:00:00Z",
            finalizeToken: "signed-finalize-token.abc",
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url === "https://storage.example.test/signed-raw-put") {
        return new Response("", { status: 200 });
      }
      if (url === "/api/media/finalize") {
        return new Response(
          JSON.stringify({
            mediaId: "11111111-1111-4111-8111-111111111111",
            displayUrl: "https://cdn.example.test/display.webp",
            thumbUrl: "https://cdn.example.test/thumb.webp",
            width: 800,
            height: 600,
            processedBytes: 42000,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    vi.stubGlobal("fetch", fetchMock);

    const file = new File([new Uint8Array(2048)], "photo.jpg", {
      type: "image/jpeg",
    });
    const out = await uploadStoryImage(file, {
      boardSlug: "harbor-stories",
      inviteToken: "raw-invite-secret",
      turnstileToken: "cf-turnstile-pass",
    });

    expect(out.mediaId).toBe("11111111-1111-4111-8111-111111111111");
    expect(out.displayUrl).toBe("https://cdn.example.test/display.webp");
    expect(calls).toHaveLength(3);

    const uploadInitBody = JSON.parse(String(calls[0].init?.body));
    expect(uploadInitBody).toEqual({
      boardSlug: "harbor-stories",
      mimeType: "image/jpeg",
      byteSize: 2048,
      inviteToken: "raw-invite-secret",
      turnstileToken: "cf-turnstile-pass",
    });

    expect(calls[1].init?.method).toBe("PUT");

    const finalizeBody = JSON.parse(String(calls[2].init?.body));
    expect(finalizeBody).toEqual({
      mediaId: "11111111-1111-4111-8111-111111111111",
      finalizeToken: "signed-finalize-token.abc",
      inviteToken: "raw-invite-secret",
    });
  });

  it("uploadStoryImage() forwards Bearer accessToken when authenticated", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/api/media/upload-url") {
        return new Response(
          JSON.stringify({
            mediaId: "22222222-2222-4222-8222-222222222222",
            uploadUrl: "https://storage.example.test/put2",
            finalizeToken: "tok2",
          }),
          { status: 201 }
        );
      }
      if (url === "https://storage.example.test/put2") {
        return new Response("", { status: 200 });
      }
      return new Response(
        JSON.stringify({ mediaId: "22222222-2222-4222-8222-222222222222" }),
        { status: 200 }
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const file = new File([new Uint8Array(512)], "a.png", { type: "image/png" });
    await uploadStoryImage(file, {
      boardSlug: "team-board",
      accessToken: "jwt-abc",
    });

    const firstHeaders = fetchMock.mock.calls[0][1].headers;
    const thirdHeaders = fetchMock.mock.calls[2][1].headers;
    expect(firstHeaders.Authorization).toBe("Bearer jwt-abc");
    expect(thirdHeaders.Authorization).toBe("Bearer jwt-abc");
  });
});

describe("src/lib/board-data.js", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("loads live board data via GET /api/boards/:slug when slug or ?b= or /b/:slug is present", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          board: {
            slug: "civic-roots",
            title: "Civic Roots",
            roles: [
              { id: "member", slug: "member", label: "Member", plural: "Members", icon: "🙂", tone: 1 },
            ],
          },
          program: {
            Portugal: {
              label: "Portugal",
              iso: "620",
              region: "Europe",
              stories: [
                {
                  id: "s1",
                  role: "member",
                  q: "Hello Lisbon",
                  by: "Ada",
                  place: "Lisbon",
                },
              ],
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", {
      location: { search: "", pathname: "/b/civic-roots/board" },
    });

    const loaded = await loadBoardData({ accessToken: "tok-1" });
    expect(loaded.mode).toBe("live");
    expect(loaded.board.slug).toBe("civic-roots");
    expect(loaded.helpers.roleOf("member").label).toBe("Member");
    expect(loaded.helpers.roleTone("member")).toBe("tone-1");
    expect(loaded.helpers.getStoryMeta("Portugal", 0).globalIdx).toBe(0);

    expect(fetchMock).toHaveBeenCalledWith("/api/boards/civic-roots", {
      headers: {
        Accept: "application/json",
        Authorization: "Bearer tok-1",
      },
    });
  });

  it("propagates API errors with status and code in live mode", async () => {
    vi.stubGlobal("fetch", async () => {
      return new Response(
        JSON.stringify({
          error: { code: "FORBIDDEN", message: "This board is suspended." },
        }),
        { status: 403 }
      );
    });
    await expect(loadBoardData({ slug: "suspended-board" })).rejects.toMatchObject({
      status: 403,
      code: "FORBIDDEN",
      message: "This board is suspended.",
    });
  });

  it("falls back to window.BOARD and window.PROGRAM in demo mode when no slug is set", async () => {
    vi.stubGlobal("window", {
      location: { search: "", pathname: "/board.html" },
      BOARD: {
        title: "Demo Board",
        roles: [{ id: "educator", label: "Educator", plural: "Educators", tone: 2 }],
      },
      PROGRAM: {
        Japan: {
          label: "Japan",
          region: "Asia",
          stories: [{ role: "educator", q: "Demo quote", by: "Ken", place: "Kyoto" }],
        },
      },
    });

    const loaded = await loadBoardData();
    expect(loaded.mode).toBe("demo");
    expect(loaded.board.title).toBe("Demo Board");
    expect(loaded.helpers.safeRoleId("unknown")).toBe("educator");
    expect(loaded.helpers.roleTone("educator")).toBe("tone-2");
  });

  it("throws descriptive error when neither slug nor demo globals are available", async () => {
    vi.stubGlobal("window", {
      location: { search: "", pathname: "/board.html" },
    });
    await expect(loadBoardData()).rejects.toThrow(/Demo board data/i);
  });
});

describe("src/lib/auth.js", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", createMemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("reports unconfigured gracefully and returns null OAuth URL", async () => {
    vi.stubEnv("VITE_NEON_AUTH_URL", "");
    vi.stubGlobal("window", { location: { origin: "https://app.test", hash: "" } });
    expect(isConfigured()).toBe(false);
    expect(getOAuthUrl("google")).toBeNull();
    const res = await sendMagicLink("a@b.com");
    expect(res).toMatchObject({ configured: false, ok: false });
  });

  it("ignores #access_token= in URL hash, strips hash, and never persists untrusted tokens", () => {
    const replaceState = vi.fn();
    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    vi.stubGlobal("window", {
      location: {
        origin: "https://app.test",
        pathname: "/login.html",
        search: "?next=/create.html",
        hash: `#access_token=jwt.payload.sig&expires_at=${futureExp}`,
      },
      history: { replaceState },
    });

    const parsed = parseSessionFromHash();
    expect(parsed).toBeNull();
    expect(replaceState).toHaveBeenCalledWith(null, "", "/login.html?next=/create.html");
    expect(getSession()).toBeNull();
    expect(getAccessToken()).toBeNull();
  });

  it("supports configured Neon Auth magic-link, OAuth URL, refreshSession, and signOut", async () => {
    vi.stubGlobal("window", {
      CORKFOLK_CONFIG: { neonAuthUrl: "https://auth.example.test/neondb/auth/" },
      location: { origin: "https://corkfolk.test", hash: "" },
    });

    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/sign-in/magic-link")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.endsWith("/get-session")) {
        return new Response(
          JSON.stringify({
            user: { id: "u-1", email: "host@corkfolk.test" },
            session: { token: "cookie-tok", expiresAt: "2099-01-01T00:00:00Z" },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/token")) {
        return new Response(JSON.stringify({ token: "h.better-auth-jwt.s" }), {
          status: 200,
        });
      }
      if (url.endsWith("/sign-out")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response("", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    expect(isConfigured()).toBe(true);
    expect(getOAuthUrl("google", "https://corkfolk.test/create.html")).toBe(
      "https://auth.example.test/neondb/auth/sign-in/social?provider=google&callbackURL=https%3A%2F%2Fcorkfolk.test%2Fcreate.html"
    );

    const magic = await sendMagicLink("host@corkfolk.test", "https://corkfolk.test/create.html");
    expect(magic).toEqual({ configured: true, ok: true });

    const session = await refreshSession();
    expect(session?.access_token).toBe("h.better-auth-jwt.s");
    expect(getAccessToken()).toBe("h.better-auth-jwt.s");

    await signOut();
    expect(getSession()).toBeNull();
  });

  it("maps Neon Auth OTP errors to designed states without fixed numbers", async () => {
    expect(mapNeonAuthError(400, { code: "INVALID_OTP" })).toMatchObject({
      errorCode: "WRONG_CODE",
    });
    expect(mapNeonAuthError(400, { code: "OTP_EXPIRED", message: "Code expired" })).toMatchObject({
      errorCode: "CODE_EXPIRED",
    });
    const tooMany = mapNeonAuthError(
      429,
      { code: "TOO_MANY_ATTEMPTS" },
      new Headers({ "Retry-After": "45" })
    );
    expect(tooMany.errorCode).toBe("TOO_MANY_ATTEMPTS");
    expect(tooMany.retryAfterSeconds).toBe(45);
    expect(tooMany.error).not.toMatch(/\d/);
  });

  it("parses Retry-After headers and JSON cooldown fields", () => {
    expect(parseRetryAfterSeconds(new Headers({ "Retry-After": "30" }), null)).toBe(30);
    expect(parseRetryAfterSeconds(null, { retryAfter: 18 })).toBe(18);
    expect(parseRetryAfterSeconds(null, { cooldownSeconds: 25 })).toBe(25);
    expect(parseRetryAfterSeconds(null, {})).toBe(0);
  });

  it("handles sendSignInCode, verifySignInCode error mapping, fetchMe, and acceptTerms", async () => {
    vi.stubGlobal("window", {
      CORKFOLK_CONFIG: { neonAuthUrl: "https://auth.example.test/neondb/auth" },
      location: { origin: "https://corkfolk.test", hash: "" },
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith("/email-otp/send-verification-otp")) {
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { "Retry-After": "20" },
          });
        }
        if (url.endsWith("/sign-in/email-otp")) {
          return new Response(JSON.stringify({ code: "OTP_EXPIRED", message: "OTP expired" }), {
            status: 400,
          });
        }
        if (url === "/api/me") {
          expect((init?.headers as Record<string, string>)?.Authorization).toBe("Bearer jwt-123");
          return new Response(
            JSON.stringify({
              needsTermsAcceptance: true,
              currentTermsVersion: "2026-12-19",
              currentPrivacyVersion: "2026-12-19",
            }),
            { status: 200 }
          );
        }
        if (url === "/api/me/accept-terms") {
          const parsed = JSON.parse(String(init?.body || "{}"));
          expect(parsed).toEqual({
            termsVersion: "2026-12-19",
            privacyVersion: "2026-12-19",
          });
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response("", { status: 404 });
      })
    );

    const sendRes = await sendSignInCode("host@example.com");
    expect(sendRes.ok).toBe(true);
    expect(sendRes.retryAfterSeconds).toBe(20);

    const verifyRes = await verifySignInCode("host@example.com", "123456");
    expect(verifyRes.ok).toBe(false);
    expect(verifyRes.errorCode).toBe("CODE_EXPIRED");

    const me = await fetchMe("jwt-123");
    expect(me?.needsTermsAcceptance).toBe(true);

    const accepted = await acceptTerms("jwt-123", "2026-12-19", "2026-12-19");
    expect(accepted.ok).toBe(true);
  });
});
