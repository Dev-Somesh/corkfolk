import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  ApiClientError,
  apiFetch,
  extractErrorInfo,
  renderForbiddenState,
  renderServerErrorState,
} from "../src/lib/api.js";
import {
  clearStoryDraft,
  getDraftKey,
  restoreStoryDraft,
  saveStoryDraft,
} from "../src/pages/submit.js";

function makeMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

describe("B7: Errors and system states", () => {
  it("includes 404.html with shared chrome, noindex, and vite input entry", () => {
    const html = fs.readFileSync(path.join(process.cwd(), "404.html"), "utf8");
    expect(html).toContain('name="robots" content="noindex, nofollow"');
    expect(html).toContain("cf-chrome-header");
    expect(html).toContain("cf-chrome-footer");
    expect(html).toContain("<h1");
    expect(html).toContain("/src/pages/404.js");

    const viteCfg = fs.readFileSync(path.join(process.cwd(), "vite.config.js"), "utf8");
    expect(viteCfg).toContain("404.html");
  });

  it("extracts requestId from API error JSON or X-Request-Id header", () => {
    const resFromHeader = new Response(
      JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "Internal server error." } }),
      { status: 500, headers: { "X-Request-Id": "req-header-123" } }
    );
    const info1 = extractErrorInfo(resFromHeader, {
      error: { code: "INTERNAL_ERROR", message: "Internal server error." },
    });
    expect(info1.requestId).toBe("req-header-123");

    const info2 = extractErrorInfo(new Response(null, { status: 500 }), {
      error: { code: "INTERNAL_ERROR", message: "Boom", requestId: "req-body-456" },
    });
    expect(info2.requestId).toBe("req-body-456");
  });

  it("apiFetch throws ApiClientError with requestId on 500 and invokes onBeforeSessionExpired on 401", async () => {
    const origFetch = globalThis.fetch;
    try {
      globalThis.fetch = vi.fn(async () =>
        new Response(
          JSON.stringify({
            error: { code: "INTERNAL_ERROR", message: "Internal server error.", requestId: "err-999" },
          }),
          { status: 500, headers: { "Content-Type": "application/json", "X-Request-Id": "err-999" } }
        )
      ) as unknown as typeof fetch;

      await expect(apiFetch("/api/test", { auth: false })).rejects.toMatchObject({
        name: "ApiClientError",
        status: 500,
        code: "INTERNAL_ERROR",
        requestId: "err-999",
      });

      const onBefore = vi.fn();
      globalThis.fetch = vi.fn(async () =>
        new Response(
          JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Sign in required" } }),
          { status: 401, headers: { "Content-Type": "application/json" } }
        )
      ) as unknown as typeof fetch;

      await expect(
        apiFetch("/api/test", {
          auth: false,
          handleSessionExpired: true,
          onBeforeSessionExpired: onBefore,
        })
      ).rejects.toBeInstanceOf(ApiClientError);
      expect(onBefore).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("renders 403 state with role and who to ask, and 500 state with Error ID, Try again, and Contact", () => {
    const elements: Array<{ tag: string; children: unknown[]; textContent: string; innerHTML: string; attrs: Record<string, string>; className: string; style: Record<string, string>; href?: string; type?: string; listeners: Record<string, () => void>; setAttribute: (k: string, v: string) => void; append: (...n: unknown[]) => void; appendChild: (n: unknown) => void; addEventListener: (ev: string, fn: () => void) => void }> = [];
    const makeEl = (tag: string) => {
      const el = {
        tag,
        children: [] as unknown[],
        textContent: "",
        innerHTML: "",
        attrs: {} as Record<string, string>,
        className: "",
        style: {} as Record<string, string>,
        listeners: {} as Record<string, () => void>,
        hidden: false,
        setAttribute(k: string, v: string) {
          this.attrs[k] = v;
        },
        append(...nodes: unknown[]) {
          this.children.push(...nodes);
        },
        appendChild(node: unknown) {
          this.children.push(node);
          return node;
        },
        addEventListener(ev: string, fn: () => void) {
          this.listeners[ev] = fn;
        },
      };
      elements.push(el);
      return el;
    };

    const origDoc = globalThis.document;
    globalThis.document = {
      createElement: (tag: string) => makeEl(tag),
    } as unknown as Document;

    try {
      const container403 = makeEl("div");
      renderForbiddenState(container403, {
        role: "contributor",
        owners: [{ name: "Maya", email: "maya@example.com" }],
        admins: [{ name: "Sam", email: "sam@example.com" }],
      });
      const text403 = JSON.stringify(container403);
      expect(text403).toContain("403");
      expect(text403).toContain("Contributor");
      expect(text403).toContain("Maya (maya@example.com)");
      expect(text403).toContain("Sam (sam@example.com)");

      const container500 = makeEl("div");
      const retry = vi.fn();
      renderServerErrorState(container500, {
        requestId: "req-abc-123",
        onRetry: retry,
      });
      const text500 = JSON.stringify(container500);
      expect(text500).toContain("500");
      expect(text500).toContain("req-abc-123");
      expect(text500).toContain("Try again");
      expect(text500).toContain("Contact");
      expect(text500).toContain("mailto:corkfolk@someshbhardwaj.dev");
    } finally {
      globalThis.document = origDoc;
    }
  });

  it("preserves story draft fields across session expiry without saving or restoring consent, guardian, or contactEmail", () => {
    const storage = makeMemoryStorage();
    const values: Record<string, { value?: string; checked?: boolean }> = {
      "#roleSlug": { value: "volunteer" },
      "#quote": { value: "A half-written story quote" },
      "#byline": { value: "Maya" },
      "#placeName": { value: "Portland" },
      "#contactEmail": { value: "private@example.com" },
      "#shareStory": { checked: true },
      "#isMinor": { checked: true },
      "#guardianConfirmed": { checked: true },
    };
    const fakeForm = {
      querySelector(sel: string) {
        if (sel.startsWith('input[name="cardShape"]')) return { value: "shape-polaroid", checked: true };
        return values[sel] || null;
      },
    };

    expect(saveStoryDraft("harborview", fakeForm, storage)).toBe(true);
    const rawSaved = storage.getItem(getDraftKey("harborview")) || "";
    expect(rawSaved).toContain("A half-written story quote");
    expect(rawSaved).not.toContain("private@example.com");
    expect(rawSaved).not.toContain("shareStory");
    expect(rawSaved).not.toContain("isMinor");
    expect(rawSaved).not.toContain("guardianConfirmed");

    // Even if a legacy/tampered draft contains contactEmail or checks, restoreStoryDraft ignores them.
    storage.setItem(
      getDraftKey("harborview"),
      JSON.stringify({
        fields: { quote: "A half-written story quote", byline: "Maya", contactEmail: "tamper@example.com" },
        checks: { shareStory: true, isMinor: true, guardianConfirmed: true },
        cardShape: "shape-polaroid",
      })
    );

    const restoredValues: Record<string, { value?: string; checked?: boolean }> = {
      "#roleSlug": { value: "" },
      "#quote": { value: "" },
      "#byline": { value: "" },
      "#placeName": { value: "" },
      "#contactEmail": { value: "" },
      "#shareStory": { checked: false },
      "#isMinor": { checked: false },
      "#guardianConfirmed": { checked: false },
    };
    const restoredForm = {
      querySelector(sel: string) {
        if (sel.startsWith('input[name="cardShape"]')) return { checked: false };
        return restoredValues[sel] || null;
      },
    };

    expect(restoreStoryDraft("harborview", restoredForm, storage)).toBe(true);
    expect(restoredValues["#quote"].value).toBe("A half-written story quote");
    expect(restoredValues["#byline"].value).toBe("Maya");
    expect(restoredValues["#contactEmail"].value).toBe("");
    expect(restoredValues["#shareStory"].checked).toBe(false);
    expect(restoredValues["#isMinor"].checked).toBe(false);
    expect(restoredValues["#guardianConfirmed"].checked).toBe(false);

    clearStoryDraft("harborview", storage);
    expect(storage.getItem(getDraftKey("harborview"))).toBeNull();

    const submitHtml = fs.readFileSync(path.join(process.cwd(), "submit.html"), "utf8");
    expect(submitHtml).toContain("contributor's private contact");
  });
});
