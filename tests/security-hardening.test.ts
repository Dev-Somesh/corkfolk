import type { Context } from "@netlify/functions";
import { describe, expect, it } from "vitest";
import { withErrorHandling } from "../netlify/functions/_lib/http";
import boardsGetHandler from "../netlify/functions/boards-get";

const ctx = {} as Context;

describe("S1: Top-level error envelope & malformed GET handling", () => {
  it("returns standard 400 JSON envelope when GET /api/boards/:slug carries Content-Length > 0", async () => {
    const req = new Request("https://corkfolk.test/api/boards/demo", {
      method: "GET",
      headers: { "Content-Length": "18" },
    });
    const res = await boardsGetHandler(req, ctx);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: { code?: string; message?: string } };
    expect(body.error?.code).toBe("BAD_REQUEST");
    expect(body.error?.message).toMatch(/must not include a request body/i);
  });

  it("returns standard 400 JSON envelope when GET /api/boards/:slug carries Transfer-Encoding", async () => {
    const req = new Request("https://corkfolk.test/api/boards/demo", {
      method: "GET",
      headers: { "Transfer-Encoding": "chunked" },
    });
    const res = await boardsGetHandler(req, ctx);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: { code?: string; message?: string } };
    expect(body.error?.code).toBe("BAD_REQUEST");
  });

  it("catches unexpected thrown errors in withErrorHandling without leaking stack traces", async () => {
    const wrapped = withErrorHandling(async () => {
      throw new Error("secret internal stack detail");
    });
    const res = await wrapped(new Request("https://corkfolk.test/api/test"));
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain("secret internal stack detail");
    const body = JSON.parse(text) as { error?: { code?: string; message?: string } };
    expect(body.error?.code).toBe("INTERNAL_ERROR");
  });
});
