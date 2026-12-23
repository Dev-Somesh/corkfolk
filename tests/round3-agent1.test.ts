import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Context } from "@netlify/functions";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setJwtVerifierForTests } from "../netlify/functions/_lib/auth";
import { setDbPoolForTests, type DbPoolLike } from "../netlify/functions/_lib/db";
import {
  resetRateLimitsForTests,
  setRateLimiterForTests,
  setTurnstileVerifierForTests,
} from "../netlify/functions/_lib/turnstile";
import boardsCreateHandler from "../netlify/functions/boards-create";
import boardsPatchHandler from "../netlify/functions/boards-patch";

const ctx = {} as Context;
const BOARD_ID = "10000000-0000-4000-8000-000000000001";
const WS_ID = "20000000-0000-4000-8000-000000000002";

const USERS: Record<string, string> = {
  "owner-token": "owner-1",
  "admin-token": "admin-1",
};

function accountRow(userId: string) {
  const now = new Date().toISOString();
  return {
    user_id: userId,
    email: `${userId}@example.com`,
    display_name: userId,
    company_name: null,
    plan_tier: "free",
    status: "active",
    billing_ref: null,
    max_boards: null,
    max_stories_per_board: null,
    max_media_per_board: null,
    max_storage_bytes: null,
    max_editors_per_board: null,
    last_active_at: now,
    created_at: now,
    updated_at: now,
  };
}

type Handler = (sql: string, params: unknown[]) => { rows: unknown[] } | null;

function mockPool(queries: string[], handler: Handler): DbPoolLike {
  return {
    async connect() {
      return {
        async query<T extends Record<string, unknown> = Record<string, unknown>>(
          text: string,
          params: unknown[] = []
        ) {
          const sql = text.replace(/\s+/g, " ").trim();
          queries.push(sql);
          if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(sql) || sql.includes("set_config") || sql.startsWith("SET ")) {
            return { rows: [] as T[], rowCount: 0 };
          }
          if (sql.includes("INSERT INTO public.accounts")) {
            const uid = String(params[0] ?? "owner-1");
            return { rows: [accountRow(uid) as unknown as T], rowCount: 1 };
          }
          const out = handler(sql, params);
          const rows = (out?.rows ?? []) as T[];
          return { rows, rowCount: rows.length };
        },
        release() {},
      };
    },
  };
}

beforeEach(() => {
  setJwtVerifierForTests(async (token) => {
    const sub = USERS[token];
    if (!sub) return null;
    return { sub, email: `${sub}@example.com`, email_verified: true, name: sub };
  });
});

afterEach(() => {
  setDbPoolForTests(null);
  setJwtVerifierForTests(null);
  setRateLimiterForTests(null);
  setTurnstileVerifierForTests(null);
  resetRateLimitsForTests();
});

/** A suspended board inside a workspace where admin-1 is a workspace Admin (not a board member). */
function suspendedBoardHandler(memberRole: string | null): Handler {
  return (sql) => {
    if (sql.includes("FROM public.boards b") && sql.includes("board_members")) {
      return {
        rows: [
          {
            id: BOARD_ID,
            slug: "susp-board",
            title: "Suspended",
            status: "suspended",
            visibility: "public",
            created_by: "owner-1",
            member_role: memberRole,
            owner_status: "active",
          },
        ],
      };
    }
    if (sql.includes("SELECT id, status, workspace_id FROM public.boards WHERE slug")) {
      return { rows: [{ id: BOARD_ID, status: "suspended", workspace_id: WS_ID }] };
    }
    if (sql.includes("SELECT id, slug FROM public.boards WHERE slug")) {
      return { rows: [{ id: BOARD_ID, slug: "susp-board" }] };
    }
    if (sql.includes("FROM public.boards b LEFT JOIN public.accounts")) {
      return { rows: [{ status: "suspended", owner_status: "active" }] };
    }
    if (sql.includes("FROM public.workspaces WHERE id")) {
      return { rows: [{ status: "active" }] };
    }
    if (sql.includes("FROM public.workspace_members wm")) {
      return { rows: [{ role: "admin", workspace_status: "active" }] };
    }
    if (sql.includes("SELECT workspace_id FROM public.boards")) {
      return { rows: [{ workspace_id: WS_ID }] };
    }
    if (sql.includes("workspace_members")) {
      return { rows: [{ role: "admin" }] };
    }
    return null;
  };
}

function patchReq(token: string, body: unknown, method = "PATCH") {
  return new Request("https://corkfolk.test/api/boards/susp-board", {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("Round 3 agent1 #1: suspended boards refuse every change unless Super Admin", () => {
  it("workspace Admin: archived then active on a suspended board both fail", async () => {
    const queries: string[] = [];
    setDbPoolForTests(mockPool(queries, suspendedBoardHandler(null)));

    for (const status of ["archived", "active"]) {
      const res = await boardsPatchHandler(patchReq("admin-token", { status }), ctx);
      expect(res.status, status).toBe(403);
      const body = (await res.json()) as { error: { code: string; message: string } };
      expect(body.error.code).toBe("FORBIDDEN");
      expect(body.error.message).toMatch(/suspended/i);
    }
    expect(queries.some((q) => q.startsWith("UPDATE public.boards"))).toBe(false);
  });

  it("workspace Admin cannot change settings on a suspended board", async () => {
    const queries: string[] = [];
    setDbPoolForTests(mockPool(queries, suspendedBoardHandler(null)));
    const res = await boardsPatchHandler(patchReq("admin-token", { title: "New title" }), ctx);
    expect(res.status).toBe(403);
    expect(queries.some((q) => q.startsWith("UPDATE public.boards"))).toBe(false);
  });

  it("board owner gets BOARD_SUSPENDED and never falls back to the workspace path", async () => {
    const queries: string[] = [];
    setDbPoolForTests(mockPool(queries, suspendedBoardHandler("owner")));
    for (const status of ["archived", "active"]) {
      const res = await boardsPatchHandler(patchReq("owner-token", { status }), ctx);
      expect(res.status, status).toBe(403);
    }
    expect(queries.some((q) => q.includes("SELECT id, status, workspace_id FROM public.boards"))).toBe(false);
    expect(queries.some((q) => q.startsWith("UPDATE public.boards"))).toBe(false);
  });

  it("delete of a suspended board is refused for owner and workspace Admin", async () => {
    for (const [token, role] of [["owner-token", "owner"], ["admin-token", null]] as const) {
      const queries: string[] = [];
      setDbPoolForTests(mockPool(queries, suspendedBoardHandler(role)));
      const res = await boardsPatchHandler(
        patchReq(token, { confirmSlug: "susp-board" }, "DELETE"),
        ctx
      );
      expect(res.status, token).toBe(403);
      expect(queries.some((q) => q.startsWith("DELETE FROM public.boards")), token).toBe(false);
    }
  });
});

describe("Round 3 agent1 #2: boards-create sets workspace_id from the personal workspace", () => {
  it("inserts the board with the personal workspace id", async () => {
    setRateLimiterForTests(async () => {});
    setTurnstileVerifierForTests(async () => true);
    const queries: string[] = [];
    let boardInsertParams: unknown[] | null = null;
    setDbPoolForTests(
      mockPool(queries, (sql, params) => {
        if (sql.includes("FROM public.workspaces WHERE owner_user_id") && sql.includes("is_personal")) {
          return { rows: [{ id: WS_ID }] };
        }
        if (sql.includes("plan_key, status, is_personal")) {
          return {
            rows: [
              { id: WS_ID, name: "Personal", slug: "personal", owner_user_id: "owner-1", plan_key: "free", status: "active", is_personal: true, grace_until: null },
            ],
          };
        }
        if (sql.includes("FROM public.workspaces WHERE id")) {
          return { rows: [{ status: "active" }] };
        }
        if (sql.includes("FROM public.workspace_members wm")) {
          return { rows: [{ role: "owner", workspace_status: "active" }] };
        }
        if (sql.startsWith("INSERT INTO public.boards")) {
          boardInsertParams = params;
          return {
            rows: [
              {
                id: BOARD_ID,
                slug: params[0],
                title: params[1],
                tagline: params[2],
                story_noun: params[3],
                template_key: params[4],
                visibility: params[5],
                status: "active",
                allow_indexing: params[6],
                map_active_label: params[7],
                map_inactive_label: params[8],
                contact_email: params[9],
                created_at: new Date().toISOString(),
              },
            ],
          };
        }
        if (/count/i.test(sql)) return { rows: [{ count: 0, used: 0, total: 0 }] };
        return null;
      })
    );

    const res = await boardsCreateHandler(
      new Request("https://corkfolk.test/api/boards", {
        method: "POST",
        headers: { authorization: "Bearer owner-token", "content-type": "application/json" },
        body: JSON.stringify({ slug: "new-board", title: "New board", turnstileToken: "ok" }),
      }),
      ctx
    );
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    const insertSql = queries.find((q) => q.startsWith("INSERT INTO public.boards")) ?? "";
    expect(insertSql).toContain("workspace_id");
    expect(boardInsertParams).not.toBeNull();
    expect(boardInsertParams!).toContain(WS_ID);
  });

  it("no longer swallows mock SQL errors in the handler", () => {
    const src = readFileSync(resolve("netlify/functions/boards-create.ts"), "utf8");
    expect(src).not.toMatch(/mock SQL/);
  });
});

describe("Round 3 agent1 #3 and #4: workspace page", () => {
  const src = readFileSync(resolve("src/pages/workspace.js"), "utf8");

  it("does not swallow invite load failures into an empty list", () => {
    expect(src).not.toMatch(/\/invites`\)\.catch\(\(\) => null\)/);
    expect(src).toMatch(/Could not load pending invites/);
  });

  it("demo workspaces can't show to a signed-in user", async () => {
    const mod = (await import("../src/pages/workspace.js")) as {
      canEnterDemoMode: (session: unknown) => boolean;
    };
    expect(mod.canEnterDemoMode({ user: { id: "u1" } })).toBe(false);
    expect(mod.canEnterDemoMode(null)).toBe(true);
    // enterDemoMode must check the session before loading demo data.
    const fn = src.slice(src.indexOf("function enterDemoMode"));
    const guardAt = fn.indexOf("canEnterDemoMode(getSession())");
    const demoAt = fn.indexOf("DEMO_WORKSPACES");
    expect(guardAt).toBeGreaterThan(-1);
    expect(guardAt).toBeLessThan(demoAt);
  });
});
