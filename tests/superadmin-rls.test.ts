import type { Context } from "@netlify/functions";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setJwtVerifierForTests } from "../netlify/functions/_lib/auth";
import {
  setDbPoolForTests,
  type DbPoolLike,
} from "../netlify/functions/_lib/db";
import { setStorageAdapterForTests } from "../netlify/functions/_lib/storage";
import superadminAlertsHandler from "../netlify/functions/superadmin-alerts";
import superadminBoardsHandler from "../netlify/functions/superadmin-boards";
import superadminOverviewHandler from "../netlify/functions/superadmin-overview";
import superadminStoryDeleteHandler from "../netlify/functions/superadmin-story-delete";
import superadminUsersHandler from "../netlify/functions/superadmin-users";

const ctx = {} as Context;
const STORY_ID = "30000000-0000-4000-8000-000000000001";
const BOARD_ID = "10000000-0000-4000-8000-000000000001";
const ALERT_ID = "60000000-0000-4000-8000-000000000001";

interface RecordedDb {
  connectCount: number;
  queries: Array<{ sql: string; params?: unknown[] }>;
  auditInserts: Array<{ sql: string; params?: unknown[] }>;
}

function createTrackingPool(options?: {
  actorStatus?: "active" | "suspended" | "banned";
}): { pool: DbPoolLike; recorded: RecordedDb } {
  const actorStatus = options?.actorStatus ?? "active";
  const now = new Date().toISOString();
  const recorded: RecordedDb = {
    connectCount: 0,
    queries: [],
    auditInserts: [],
  };

  const pool: DbPoolLike = {
    async connect() {
      recorded.connectCount += 1;
      return {
        async query<T extends Record<string, unknown> = Record<string, unknown>>(
          text: string,
          params?: unknown[]
        ): Promise<{ rows: T[]; rowCount: number | null }> {
          const sql = text.replace(/\s+/g, " ").trim();
          recorded.queries.push({ sql, params });

          if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(sql)) {
            return { rows: [], rowCount: 0 };
          }
          if (sql.includes("set_config('app.current_user_id'")) {
            return { rows: [], rowCount: 1 };
          }
          if (sql.includes("INSERT INTO public.accounts")) {
            return {
              rows: [
                {
                  user_id: String(params?.[0] ?? "super-1"),
                  email: String(params?.[1] ?? "ceo@corkfolk.test"),
                  display_name: "CEO",
                  company_name: null,
                  plan_tier: "custom",
                  status: actorStatus,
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
          if (sql.includes("INSERT INTO public.platform_audit_log")) {
            recorded.auditInserts.push({ sql, params });
            return { rows: [], rowCount: 1 };
          }
          if (sql.includes("SELECT COUNT(*)::int AS count FROM public.accounts")) {
            return { rows: [{ count: 3 } as unknown as T], rowCount: 1 };
          }
          if (sql.includes("FROM public.boards") && sql.includes("SUM(storage_bytes_used)")) {
            return {
              rows: [
                {
                  boards: 2,
                  board_count: 2,
                  story_count: 4,
                  total_storage: 1024,
                  storage_bytes_used: 1024,
                  total_egress: 512,
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          if (sql.includes("FROM public.stories") && sql.includes("pending_stories")) {
            return {
              rows: [{ stories: 4, pending_stories: 1 } as unknown as T],
              rowCount: 1,
            };
          }
          if (sql.includes("pg_database_size")) {
            return { rows: [{ db_bytes: 2048 } as unknown as T], rowCount: 1 };
          }
          if (sql.includes("FROM public.platform_alerts")) {
            return { rows: [], rowCount: 0 };
          }
          if (sql.includes("FROM public.platform_audit_log")) {
            return { rows: [], rowCount: 0 };
          }
          if (sql.includes("FROM public.accounts a")) {
            return { rows: [], rowCount: 0 };
          }
          if (sql.includes("FROM public.boards b")) {
            return { rows: [], rowCount: 0 };
          }
          if (sql.includes("SELECT * FROM public.accounts WHERE user_id = $1 FOR UPDATE")) {
            return {
              rows: [
                {
                  user_id: String(params?.[0] ?? "user-1"),
                  email: "user@corkfolk.test",
                  display_name: "User",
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
          if (sql.startsWith("UPDATE public.accounts SET")) {
            return {
              rows: [
                {
                  user_id: String(params?.[0] ?? "user-1"),
                  email: "user@corkfolk.test",
                  display_name: "User",
                  company_name: null,
                  plan_tier: "pro",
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
                  tagline: "Tagline",
                  story_noun: "story",
                  template_key: "community",
                  visibility: "private",
                  status: "active",
                  allow_indexing: false,
                  map_active_label: "Active",
                  map_inactive_label: "Inactive",
                  contact_email: null,
                  story_count: 1,
                  media_count: 0,
                  storage_bytes_used: 0,
                  egress_bytes_month: 0,
                  created_by: "owner-1",
                  created_at: now,
                  updated_at: now,
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          if (sql.startsWith("UPDATE public.boards SET")) {
            return {
              rows: [
                {
                  id: BOARD_ID,
                  slug: "demo-board",
                  title: "Demo Board",
                  tagline: "Tagline",
                  story_noun: "story",
                  template_key: "community",
                  visibility: "private",
                  status: "suspended",
                  allow_indexing: false,
                  map_active_label: "Active",
                  map_inactive_label: "Inactive",
                  contact_email: null,
                  story_count: 1,
                  media_count: 0,
                  storage_bytes_used: 0,
                  egress_bytes_month: 0,
                  created_by: "owner-1",
                  created_at: now,
                  updated_at: now,
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          if (sql.includes("FROM public.stories WHERE id = $1 FOR UPDATE")) {
            return {
              rows: [
                {
                  id: STORY_ID,
                  board_id: BOARD_ID,
                  byline: "Reporter",
                  quote: "Quote",
                  status: "published",
                  media_id: null,
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          if (sql.includes("SELECT id FROM public.boards WHERE id = $1 FOR UPDATE")) {
            return { rows: [{ id: BOARD_ID } as unknown as T], rowCount: 1 };
          }
          if (sql.startsWith("DELETE FROM public.stories WHERE id = $1")) {
            return { rows: [], rowCount: 1 };
          }
          if (sql.startsWith("UPDATE public.platform_alerts")) {
            return {
              rows: [
                {
                  id: ALERT_ID,
                  scope: "platform",
                  board_id: null,
                  alert_key: "storage_80pct",
                  severity: "warning",
                  metric_value: 80,
                  metric_limit: 100,
                  acknowledged_at: now,
                  acknowledged_by: "super-1",
                  created_at: now,
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {},
      };
    },
  };

  return { pool, recorded };
}

describe("Superadmin RLS & service-context ordering", () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    process.env.SUPERADMIN_USER_IDS = "super-1";
    setJwtVerifierForTests(async (token) => {
      if (token === "super-token") {
        return { sub: "super-1", email: "ceo@corkfolk.test", email_verified: true };
      }
      if (token === "non-super-token") {
        return { sub: "regular-1", email: "user@corkfolk.test", email_verified: true };
      }
      throw new Error("bad token");
    });
    setStorageAdapterForTests({
      presignRawUpload: async () => ({ url: "https://s3.test/up", headers: {} }),
      getObjectBytes: async () => Buffer.from(""),
      putObject: async () => {},
      deleteObjects: async () => {},
      getPublicUrl: (k) => `https://cdn.test/${k}`,
    });
  });

  afterEach(() => {
    setJwtVerifierForTests(null);
    setDbPoolForTests(null);
    setStorageAdapterForTests(null);
    process.env = { ...origEnv };
  });

  it("never opens withServiceContext (pool.connect) before isSuperAdminUser() passes", async () => {
    const { pool, recorded } = createTrackingPool();
    setDbPoolForTests(pool);

    const calls: Array<() => Promise<Response>> = [
      () =>
        superadminOverviewHandler(
          new Request("https://corkfolk.test/api/superadmin/overview", {
            headers: { Authorization: "Bearer non-super-token" },
          }),
          ctx
        ),
      () =>
        superadminUsersHandler(
          new Request("https://corkfolk.test/api/superadmin/users", {
            headers: { Authorization: "Bearer non-super-token" },
          }),
          ctx
        ),
      () =>
        superadminUsersHandler(
          new Request("https://corkfolk.test/api/superadmin/users/user-1", {
            method: "PATCH",
            headers: {
              Authorization: "Bearer non-super-token",
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ plan_tier: "pro" }),
          }),
          ctx
        ),
      () =>
        superadminBoardsHandler(
          new Request("https://corkfolk.test/api/superadmin/boards", {
            headers: { Authorization: "Bearer non-super-token" },
          }),
          ctx
        ),
      () =>
        superadminBoardsHandler(
          new Request(`https://corkfolk.test/api/superadmin/boards/${BOARD_ID}`, {
            method: "PATCH",
            headers: {
              Authorization: "Bearer non-super-token",
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ status: "suspended" }),
          }),
          ctx
        ),
      () =>
        superadminStoryDeleteHandler(
          new Request(`https://corkfolk.test/api/superadmin/stories/${STORY_ID}`, {
            method: "DELETE",
            headers: { Authorization: "Bearer non-super-token" },
          }),
          ctx
        ),
      () =>
        superadminAlertsHandler(
          new Request(`https://corkfolk.test/api/superadmin/alerts/${ALERT_ID}/ack`, {
            method: "POST",
            headers: { Authorization: "Bearer non-super-token" },
          }),
          ctx
        ),
    ];

    for (const run of calls) {
      const res = await run();
      expect(res.status).toBe(403);
    }

    expect(recorded.connectCount).toBe(0);
    expect(recorded.queries).toHaveLength(0);
  });

  it("runs allowlisted superadmin endpoints under withServiceContext (no corkfolk_app role) and logs every mutation to platform_audit_log", async () => {
    const { pool, recorded } = createTrackingPool();
    setDbPoolForTests(pool);

    const overviewRes = await superadminOverviewHandler(
      new Request("https://corkfolk.test/api/superadmin/overview", {
        headers: { Authorization: "Bearer super-token" },
      }),
      ctx
    );
    expect(overviewRes.status).toBe(200);

    const usersGetRes = await superadminUsersHandler(
      new Request("https://corkfolk.test/api/superadmin/users", {
        headers: { Authorization: "Bearer super-token" },
      }),
      ctx
    );
    expect(usersGetRes.status).toBe(200);

    const usersPatchRes = await superadminUsersHandler(
      new Request("https://corkfolk.test/api/superadmin/users/user-1", {
        method: "PATCH",
        headers: {
          Authorization: "Bearer super-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ plan_tier: "pro" }),
      }),
      ctx
    );
    expect(usersPatchRes.status).toBe(200);

    const boardsGetRes = await superadminBoardsHandler(
      new Request("https://corkfolk.test/api/superadmin/boards", {
        headers: { Authorization: "Bearer super-token" },
      }),
      ctx
    );
    expect(boardsGetRes.status).toBe(200);

    const boardsPatchRes = await superadminBoardsHandler(
      new Request(`https://corkfolk.test/api/superadmin/boards/${BOARD_ID}`, {
        method: "PATCH",
        headers: {
          Authorization: "Bearer super-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ status: "suspended" }),
      }),
      ctx
    );
    expect(boardsPatchRes.status).toBe(200);

    const deleteRes = await superadminStoryDeleteHandler(
      new Request(`https://corkfolk.test/api/superadmin/stories/${STORY_ID}`, {
        method: "DELETE",
        headers: {
          Authorization: "Bearer super-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ confirm: true, reason: "Policy violation" }),
      }),
      ctx
    );
    expect(deleteRes.status).toBe(200);

    const ackRes = await superadminAlertsHandler(
      new Request(`https://corkfolk.test/api/superadmin/alerts/${ALERT_ID}/ack`, {
        method: "POST",
        headers: { Authorization: "Bearer super-token" },
      }),
      ctx
    );
    expect(ackRes.status).toBe(200);

    // Service context must never downgrade to corkfolk_app
    const roleDrops = recorded.queries.filter((q) =>
      q.sql.includes("SET LOCAL ROLE corkfolk_app")
    );
    expect(roleDrops).toHaveLength(0);

    // Every mutating endpoint (PATCH users, PATCH boards, DELETE story, POST alert ack) writes platform_audit_log
    expect(recorded.auditInserts).toHaveLength(4);
    const actions = recorded.auditInserts.map((a) => a.params?.[2]);
    expect(actions).toEqual([
      "user.update",
      "board.suspend",
      "story.emergency_delete",
      "alert.acknowledge",
    ]);
  });

  it("G16: rejects irreversible ban, ownership transfer, or hard delete without confirm: true and reason", async () => {
    setJwtVerifierForTests(async () => ({
      sub: "super-1",
      email: "ceo@corkfolk.test",
      email_verified: true,
      name: "CEO",
    }));
    const { pool } = createTrackingPool({ actorStatus: "active" });
    setDbPoolForTests(pool);

    const badBan = await superadminUsersHandler(
      new Request("https://corkfolk.test/api/superadmin/users/user-1", {
        method: "PATCH",
        headers: { Authorization: "Bearer super-token", "Content-Type": "application/json" },
        body: JSON.stringify({ status: "banned" }),
      }),
      ctx
    );
    expect(badBan.status).toBe(400);

    const badTransfer = await superadminBoardsHandler(
      new Request(`https://corkfolk.test/api/superadmin/boards/${BOARD_ID}`, {
        method: "PATCH",
        headers: { Authorization: "Bearer super-token", "Content-Type": "application/json" },
        body: JSON.stringify({ ownerUserId: "user-1" }),
      }),
      ctx
    );
    expect(badTransfer.status).toBe(400);

    const badDelete = await superadminStoryDeleteHandler(
      new Request(`https://corkfolk.test/api/superadmin/stories/${STORY_ID}`, {
        method: "DELETE",
        headers: { Authorization: "Bearer super-token", "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "Missing confirm" }),
      }),
      ctx
    );
    expect(badDelete.status).toBe(400);
  });

  it("blocks banned or suspended superadmin accounts with 403", async () => {
    for (const actorStatus of ["suspended", "banned"] as const) {
      const { pool } = createTrackingPool({ actorStatus });
      setDbPoolForTests(pool);

      const res = await superadminOverviewHandler(
        new Request("https://corkfolk.test/api/superadmin/overview", {
          headers: { Authorization: "Bearer super-token" },
        }),
        ctx
      );
      expect(res.status).toBe(403);
    }
  });
});
