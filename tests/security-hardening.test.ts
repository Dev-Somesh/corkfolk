import type { Context } from "@netlify/functions";
import { describe, expect, it } from "vitest";
import { withErrorHandling } from "../netlify/functions/_lib/http";
import boardsCreateHandler from "../netlify/functions/boards-create";
import boardsGetHandler from "../netlify/functions/boards-get";
import boardsPatchHandler from "../netlify/functions/boards-patch";
import invitesHandler from "../netlify/functions/invites";
import mediaFinalizeHandler from "../netlify/functions/media-finalize";
import mediaUploadUrlHandler from "../netlify/functions/media-upload-url";
import membersHandler from "../netlify/functions/members";
import storiesReviewHandler from "../netlify/functions/stories-review";
import storiesSubmitHandler from "../netlify/functions/stories-submit";
import workspacesHandler from "../netlify/functions/workspaces";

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

describe("S2: Authentication runs before schema validation", () => {
  const emptyJsonPost = (url: string, method = "POST") =>
    new Request(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

  it("returns 401 (never 400 schema error) on unauthenticated mutation endpoints", async () => {
    const cases: Array<[string, () => Promise<Response>, number, string]> = [
      ["POST /api/boards", () => boardsCreateHandler(emptyJsonPost("https://corkfolk.test/api/boards"), ctx), 401, "UNAUTHORIZED"],
      ["PATCH /api/boards/demo", () => boardsPatchHandler(emptyJsonPost("https://corkfolk.test/api/boards/demo", "PATCH"), ctx), 401, "UNAUTHORIZED"],
      ["POST /api/boards/demo/invites", () => invitesHandler(emptyJsonPost("https://corkfolk.test/api/boards/demo/invites"), ctx), 401, "UNAUTHORIZED"],
      ["POST /api/boards/demo/members", () => membersHandler(emptyJsonPost("https://corkfolk.test/api/boards/demo/members"), ctx), 401, "UNAUTHORIZED"],
      ["POST /api/stories/id/review", () => storiesReviewHandler(emptyJsonPost("https://corkfolk.test/api/stories/10000000-0000-4000-8000-000000000001/review"), ctx), 401, "UNAUTHORIZED"],
      ["POST /api/workspaces", () => workspacesHandler(emptyJsonPost("https://corkfolk.test/api/workspaces"), ctx), 401, "UNAUTHORIZED"],
      ["POST /api/media/upload-url", () => mediaUploadUrlHandler(emptyJsonPost("https://corkfolk.test/api/media/upload-url"), ctx), 401, "UNAUTHORIZED"],
      ["POST /api/media/finalize", () => mediaFinalizeHandler(emptyJsonPost("https://corkfolk.test/api/media/finalize"), ctx), 403, "FORBIDDEN"],
      ["POST /api/boards/demo/stories", () => storiesSubmitHandler(emptyJsonPost("https://corkfolk.test/api/boards/demo/stories"), ctx), 401, "UNAUTHORIZED"],
    ];

    for (const [label, run, expectedStatus, expectedCode] of cases) {
      const res = await run();
      expect(res.status, label).toBe(expectedStatus);
      const body = (await res.json()) as { error?: { code?: string; details?: unknown } };
      expect(body.error?.code, label).toBe(expectedCode);
      expect(body.error?.details, label).toBeUndefined();
    }
  });
});
