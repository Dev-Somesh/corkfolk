import type { Context } from "@netlify/functions";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setJwtVerifierForTests } from "../netlify/functions/_lib/auth";
import {
  setDbPoolForTests,
  type DbPoolLike,
} from "../netlify/functions/_lib/db";
import { ApiError, errorResponse } from "../netlify/functions/_lib/http";
import boardsPatchHandler from "../netlify/functions/boards-patch";
import { runCleanupMedia } from "../netlify/functions/cleanup-media";
import superadminBoardsHandler from "../netlify/functions/superadmin-boards";
import superadminUsersHandler from "../netlify/functions/superadmin-users";

const ctx = {} as Context;
const BOARD_ID = "10000000-0000-4000-8000-000000000001";

function setupAuthAndEnv() {
  process.env.SUPERADMIN_USER_IDS = "super-1";
  setJwtVerifierForTests(async (token) => {
    if (token === "super-token") {
      return {
        sub: "super-1",
        email: "ceo@corkfolk.test",
        email_verified: true,
        name: "CEO",
      };
    }
    if (token === "owner-token") {
      return {
        sub: "owner-1",
        email: "owner@corkfolk.test",
        email_verified: true,
        name: "Owner",
      };
    }
    return null;
  });
}

afterEach(() => {
  setDbPoolForTests(null);
  setJwtVerifierForTests(null);
  delete process.env.SUPERADMIN_USER_IDS;
  vi.restoreAllMocks();
});

describe("B5 consistency fixes", () => {
  beforeEach(() => {
    setupAuthAndEnv();
  });

  describe("1. boards-patch: replacing roles does not orphan stories", () => {
    it("rejects with 400 BAD_REQUEST when a removed role is still used by existing stories", async () => {
      const queries: Array<{ sql: string; params?: unknown[] }> = [];
      const now = new Date().toISOString();

      const pool: DbPoolLike = {
        async connect() {
          return {
            async query<T extends Record<string, unknown> = Record<string, unknown>>(
              text: string,
              params?: unknown[]
            ) {
              const sql = text.replace(/\s+/g, " ").trim();
              queries.push({ sql, params });

              if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(sql) || sql.includes("set_config")) {
                return { rows: [], rowCount: 0 };
              }
              if (sql.includes("INSERT INTO public.accounts")) {
                return {
                  rows: [
                    {
                      user_id: "owner-1",
                      email: "owner@corkfolk.test",
                      display_name: "Owner",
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
                    } as unknown as T,
                  ],
                  rowCount: 1,
                };
              }
              if (sql.includes("FROM public.boards b") && sql.includes("JOIN public.board_members")) {
                return {
                  rows: [
                    {
                      id: BOARD_ID,
                      slug: "demo-board",
                      title: "Demo Board",
                      status: "active",
                      visibility: "public",
                      created_by: "owner-1",
                      member_role: "owner",
                    } as unknown as T,
                  ],
                  rowCount: 1,
                };
              }
              if (sql.includes("FROM public.boards") && sql.includes("WHERE id = $1")) {
                return {
                  rows: [
                    {
                      id: BOARD_ID,
                      slug: "demo-board",
                      title: "Demo Board",
                      tagline: "",
                      story_noun: "story",
                      template_key: "community",
                      visibility: "public",
                      status: "active",
                      allow_indexing: false,
                      map_active_label: "Active",
                      map_inactive_label: "Inactive",
                      contact_email: null,
                      created_at: now,
                      updated_at: now,
                    } as unknown as T,
                  ],
                  rowCount: 1,
                };
              }
              if (sql.includes("FROM public.stories") && sql.includes("role_slug")) {
                return {
                  rows: [{ role_slug: "student" } as unknown as T],
                  rowCount: 1,
                };
              }
              return { rows: [], rowCount: 0 };
            },
            release() {},
          };
        },
      };
      setDbPoolForTests(pool);

      const req = new Request("https://corkfolk.test/api/boards/demo-board", {
        method: "PATCH",
        headers: {
          authorization: "Bearer owner-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          roles: [{ slug: "mentor", label: "Mentor" }],
        }),
      });

      const res = await boardsPatchHandler(req, ctx);
      const body = (await res.json()) as {
        error: { code: string; message: string };
      };

      expect(res.status).toBe(400);
      expect(body.error.code).toBe("BAD_REQUEST");
      expect(body.error.message).toBe(
        "Cannot remove role 'student' because existing stories use it."
      );
      expect(queries.some((q) => q.sql.includes("DELETE FROM public.board_roles"))).toBe(false);
    });

    it("allows replacing roles when all story role_slugs remain present", async () => {
      const queries: Array<{ sql: string; params?: unknown[] }> = [];
      const now = new Date().toISOString();

      const pool: DbPoolLike = {
        async connect() {
          return {
            async query<T extends Record<string, unknown> = Record<string, unknown>>(
              text: string,
              params?: unknown[]
            ) {
              const sql = text.replace(/\s+/g, " ").trim();
              queries.push({ sql, params });

              if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(sql) || sql.includes("set_config")) {
                return { rows: [], rowCount: 0 };
              }
              if (sql.includes("INSERT INTO public.accounts")) {
                return {
                  rows: [
                    {
                      user_id: "owner-1",
                      email: "owner@corkfolk.test",
                      display_name: "Owner",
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
                    } as unknown as T,
                  ],
                  rowCount: 1,
                };
              }
              if (sql.includes("FROM public.boards b") && sql.includes("JOIN public.board_members")) {
                return {
                  rows: [
                    {
                      id: BOARD_ID,
                      slug: "demo-board",
                      title: "Demo Board",
                      status: "active",
                      visibility: "public",
                      created_by: "owner-1",
                      member_role: "owner",
                    } as unknown as T,
                  ],
                  rowCount: 1,
                };
              }
              if (sql.includes("FROM public.boards") && sql.includes("WHERE id = $1")) {
                return {
                  rows: [
                    {
                      id: BOARD_ID,
                      slug: "demo-board",
                      title: "Demo Board",
                      tagline: "",
                      story_noun: "story",
                      template_key: "community",
                      visibility: "public",
                      status: "active",
                      allow_indexing: false,
                      map_active_label: "Active",
                      map_inactive_label: "Inactive",
                      contact_email: null,
                      created_at: now,
                      updated_at: now,
                    } as unknown as T,
                  ],
                  rowCount: 1,
                };
              }
              if (sql.includes("FROM public.stories") && sql.includes("role_slug")) {
                return { rows: [], rowCount: 0 };
              }
              if (sql.includes("INSERT INTO public.board_roles")) {
                return {
                  rows: [
                    {
                      slug: String(params?.[1] ?? "student"),
                      label: String(params?.[2] ?? "Student"),
                      plural: String(params?.[3] ?? "Students"),
                      form_label: null,
                      icon: "✦",
                      tone: 0,
                      sort_order: 0,
                    } as unknown as T,
                  ],
                  rowCount: 1,
                };
              }
              return { rows: [], rowCount: 1 };
            },
            release() {},
          };
        },
      };
      setDbPoolForTests(pool);

      const req = new Request("https://corkfolk.test/api/boards/demo-board", {
        method: "PATCH",
        headers: {
          authorization: "Bearer owner-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          roles: [{ slug: "student", label: "Student" }],
        }),
      });

      const res = await boardsPatchHandler(req, ctx);
      expect(res.status).toBe(200);
      expect(queries.some((q) => q.sql.includes("DELETE FROM public.board_roles"))).toBe(true);
    });
  });

  describe("2. superadmin-boards: quota check on ownership transfer", () => {
    it("rejects transfer with 403 QUOTA_EXCEEDED when target owner is at board limit", async () => {
      const queries: Array<{ sql: string; params?: unknown[] }> = [];
      const now = new Date().toISOString();

      const pool: DbPoolLike = {
        async connect() {
          return {
            async query<T extends Record<string, unknown> = Record<string, unknown>>(
              text: string,
              params?: unknown[]
            ) {
              const sql = text.replace(/\s+/g, " ").trim();
              queries.push({ sql, params });

              if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(sql) || sql.includes("set_config")) {
                return { rows: [], rowCount: 0 };
              }
              if (sql.includes("INSERT INTO public.accounts")) {
                return {
                  rows: [
                    {
                      user_id: "super-1",
                      email: "ceo@corkfolk.test",
                      display_name: "CEO",
                      company_name: null,
                      plan_tier: "custom",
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
                    } as unknown as T,
                  ],
                  rowCount: 1,
                };
              }
              if (sql.includes("SELECT * FROM public.boards WHERE id = $1 FOR UPDATE")) {
                return {
                  rows: [
                    {
                      id: BOARD_ID,
                      slug: "demo-board",
                      title: "Demo Board",
                      created_by: "old-owner",
                      status: "active",
                      visibility: "public",
                      allow_indexing: false,
                      story_count: 0,
                      media_count: 0,
                      storage_bytes_used: 0,
                      egress_bytes_month: 0,
                      created_at: now,
                      updated_at: now,
                    } as unknown as T,
                  ],
                  rowCount: 1,
                };
              }
              if (sql.includes("FROM public.accounts") && sql.includes("WHERE user_id = $1")) {
                return {
                  rows: [
                    {
                      user_id: "target-owner",
                      email: "target@corkfolk.test",
                      display_name: "Target",
                      company_name: null,
                      plan_tier: "free",
                      status: "active",
                      billing_ref: null,
                      max_boards: 1,
                      max_stories_per_board: null,
                      max_media_per_board: null,
                      max_storage_bytes: null,
                      max_editors_per_board: null,
                      last_active_at: now,
                      created_at: now,
                      updated_at: now,
                    } as unknown as T,
                  ],
                  rowCount: 1,
                };
              }
              if (sql.includes("SELECT COUNT(*)::int AS count FROM public.boards WHERE created_by = $1")) {
                return { rows: [{ count: 1 } as unknown as T], rowCount: 1 };
              }
              return { rows: [], rowCount: 0 };
            },
            release() {},
          };
        },
      };
      setDbPoolForTests(pool);

      const req = new Request(`https://corkfolk.test/api/superadmin/boards/${BOARD_ID}`, {
        method: "PATCH",
        headers: {
          authorization: "Bearer super-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({ ownerUserId: "target-owner", confirm: true, reason: "Quota test transfer" }),
      });

      const res = await superadminBoardsHandler(req, ctx);
      const body = (await res.json()) as { error: { code: string } };

      expect(res.status).toBe(403);
      expect(body.error.code).toBe("QUOTA_EXCEEDED");
      expect(queries.some((q) => q.sql.includes("INSERT INTO public.board_members"))).toBe(false);
    });

    it("skips board creation quota check when target already owns the board", async () => {
      const queries: Array<{ sql: string; params?: unknown[] }> = [];
      const now = new Date().toISOString();

      const pool: DbPoolLike = {
        async connect() {
          return {
            async query<T extends Record<string, unknown> = Record<string, unknown>>(
              text: string,
              params?: unknown[]
            ) {
              const sql = text.replace(/\s+/g, " ").trim();
              queries.push({ sql, params });

              if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(sql) || sql.includes("set_config")) {
                return { rows: [], rowCount: 0 };
              }
              if (sql.includes("INSERT INTO public.accounts")) {
                return {
                  rows: [
                    {
                      user_id: "super-1",
                      email: "ceo@corkfolk.test",
                      display_name: "CEO",
                      company_name: null,
                      plan_tier: "custom",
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
                    } as unknown as T,
                  ],
                  rowCount: 1,
                };
              }
              if (sql.includes("SELECT * FROM public.boards WHERE id = $1 FOR UPDATE")) {
                return {
                  rows: [
                    {
                      id: BOARD_ID,
                      slug: "demo-board",
                      title: "Demo Board",
                      created_by: "same-owner",
                      status: "active",
                      visibility: "public",
                      allow_indexing: false,
                      story_count: 0,
                      media_count: 0,
                      storage_bytes_used: 0,
                      egress_bytes_month: 0,
                      created_at: now,
                      updated_at: now,
                    } as unknown as T,
                  ],
                  rowCount: 1,
                };
              }
              if (sql.includes("FROM public.accounts") && sql.includes("WHERE user_id = $1")) {
                return {
                  rows: [
                    {
                      user_id: "same-owner",
                      email: "same@corkfolk.test",
                      status: "active",
                    } as unknown as T,
                  ],
                  rowCount: 1,
                };
              }
              if (sql.includes("UPDATE public.boards")) {
                return {
                  rows: [
                    {
                      id: BOARD_ID,
                      slug: "demo-board",
                      title: "Demo Board",
                      created_by: "same-owner",
                      status: "active",
                      visibility: "public",
                      allow_indexing: false,
                      story_count: 0,
                      media_count: 0,
                      storage_bytes_used: 0,
                      egress_bytes_month: 0,
                      created_at: now,
                      updated_at: now,
                    } as unknown as T,
                  ],
                  rowCount: 1,
                };
              }
              return { rows: [], rowCount: 1 };
            },
            release() {},
          };
        },
      };
      setDbPoolForTests(pool);

      const req = new Request(`https://corkfolk.test/api/superadmin/boards/${BOARD_ID}`, {
        method: "PATCH",
        headers: {
          authorization: "Bearer super-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({ ownerUserId: "same-owner", confirm: true, reason: "Same owner test" }),
      });

      const res = await superadminBoardsHandler(req, ctx);
      expect(res.status).toBe(200);
      expect(
        queries.some((q) =>
          q.sql.includes("SELECT COUNT(*)::int AS count FROM public.boards WHERE created_by = $1")
        )
      ).toBe(false);
    });
  });

  describe("3. superadmin-users: reactivate suspended boards on unban", () => {
    it("reactivates suspended boards when user status transitions from banned to active", async () => {
      const queries: Array<{ sql: string; params?: unknown[] }> = [];
      const now = new Date().toISOString();

      const pool: DbPoolLike = {
        async connect() {
          return {
            async query<T extends Record<string, unknown> = Record<string, unknown>>(
              text: string,
              params?: unknown[]
            ) {
              const sql = text.replace(/\s+/g, " ").trim();
              queries.push({ sql, params });

              if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(sql) || sql.includes("set_config")) {
                return { rows: [], rowCount: 0 };
              }
              if (sql.includes("INSERT INTO public.accounts")) {
                return {
                  rows: [
                    {
                      user_id: "super-1",
                      email: "ceo@corkfolk.test",
                      display_name: "CEO",
                      company_name: null,
                      plan_tier: "custom",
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
                    } as unknown as T,
                  ],
                  rowCount: 1,
                };
              }
              if (sql.includes("SELECT * FROM public.accounts WHERE user_id = $1 FOR UPDATE")) {
                return {
                  rows: [
                    {
                      user_id: "user-2",
                      email: "user2@corkfolk.test",
                      display_name: "User 2",
                      company_name: null,
                      plan_tier: "free",
                      status: "banned",
                      billing_ref: null,
                      max_boards: null,
                      max_stories_per_board: null,
                      max_media_per_board: null,
                      max_storage_bytes: null,
                      max_editors_per_board: null,
                      last_active_at: now,
                      created_at: now,
                      updated_at: now,
                    } as unknown as T,
                  ],
                  rowCount: 1,
                };
              }
              if (sql.includes("UPDATE public.accounts")) {
                return {
                  rows: [
                    {
                      user_id: "user-2",
                      email: "user2@corkfolk.test",
                      display_name: "User 2",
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
                    } as unknown as T,
                  ],
                  rowCount: 1,
                };
              }
              if (sql.includes("UPDATE public.boards SET status = 'active'")) {
                return { rows: [{ id: BOARD_ID } as unknown as T], rowCount: 1 };
              }
              if (sql.includes("SELECT COUNT(*)::int AS board_count")) {
                return {
                  rows: [
                    { board_count: 1, story_count: 0, storage_bytes_used: 0 } as unknown as T,
                  ],
                  rowCount: 1,
                };
              }
              return { rows: [], rowCount: 1 };
            },
            release() {},
          };
        },
      };
      setDbPoolForTests(pool);

      const req = new Request("https://corkfolk.test/api/superadmin/users/user-2", {
        method: "PATCH",
        headers: {
          authorization: "Bearer super-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({ status: "active" }),
      });

      const res = await superadminUsersHandler(req, ctx);
      expect(res.status).toBe(200);

      const reactivateQuery = queries.find((q) =>
        q.sql.includes("UPDATE public.boards SET status = 'active'")
      );
      expect(reactivateQuery).toBeDefined();
      expect(reactivateQuery?.sql).toContain("WHERE created_by = $1 AND status = 'suspended'");
      expect(reactivateQuery?.params).toEqual(["user-2"]);

      const auditInsert = queries.find((q) =>
        q.sql.includes("INSERT INTO public.platform_audit_log")
      );
      expect(auditInsert).toBeDefined();
      expect(String(auditInsert?.params?.[5])).toContain('"reactivatedBoardsCount":1');
    });
  });

  describe("4. cleanup-media: 12-month ip_hash anonymisation", () => {
    it("anonymises consent_records.ip_hash older than 12 months even when no stale media exists", async () => {
      const executedSql: string[] = [];
      const mockDb = {
        async query<T extends Record<string, unknown> = Record<string, unknown>>(
          sql: string
        ) {
          executedSql.push(sql.replace(/\s+/g, " ").trim());
          return { rows: [] as T[], rowCount: 0 };
        },
      };

      const result = await runCleanupMedia(mockDb, {
        async createSignedUploadUrl() {
          return { url: "", expiresAt: "" };
        },
        async getObjectBuffer() {
          return Buffer.alloc(0);
        },
        async putPublicObject() {
          return "";
        },
        async deleteObjects() {},
      });

      expect(result).toEqual({ cleaned: 0 });
      expect(
        executedSql.some(
          (q) =>
            q.includes("UPDATE public.consent_records") &&
            q.includes("SET ip_hash = NULL") &&
            q.includes("interval '12 months'") &&
            q.includes("ip_hash IS NOT NULL")
        )
      ).toBe(true);
    });
  });

  describe("5. http.ts: log 500 server errors", () => {
    it("logs unexpected errors via console.error when returning 500 INTERNAL_ERROR", async () => {
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const boom = new Error("unexpected db failure");

      const res = errorResponse(boom);
      const body = (await res.json()) as { error: { code: string } };

      expect(res.status).toBe(500);
      expect(body.error.code).toBe("INTERNAL_ERROR");
      expect(errSpy).toHaveBeenCalledTimes(1);
      expect(String(errSpy.mock.calls[0][0])).toContain("unexpected db failure");
    });

    it("does not log expected ApiError responses as internal errors", async () => {
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      const res = errorResponse(new ApiError(400, "BAD_REQUEST", "Invalid input."));
      expect(res.status).toBe(400);
      expect(errSpy).not.toHaveBeenCalled();
    });
  });
});
