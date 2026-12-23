import crypto from "node:crypto";
import type { Context } from "@netlify/functions";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setJwtVerifierForTests, type AccountRow } from "../netlify/functions/_lib/auth";
import { setDbPoolForTests, type DbClient, type DbPoolLike } from "../netlify/functions/_lib/db";
import { ApiError } from "../netlify/functions/_lib/http";
import {
  assertMediaQuota,
  checkAndRecord80PercentAlerts,
  PLAN_DEFAULTS,
  resolveEffectiveLimits,
} from "../netlify/functions/_lib/quotas";
import { setStorageAdapterForTests } from "../netlify/functions/_lib/storage";
import {
  resetRateLimitsForTests,
  setTurnstileVerifierForTests,
} from "../netlify/functions/_lib/turnstile";
import adminStoriesHandler from "../netlify/functions/admin-stories";
import boardsCreateHandler from "../netlify/functions/boards-create";
import mediaUploadUrlHandler from "../netlify/functions/media-upload-url";
import membersHandler from "../netlify/functions/members";
import storiesSubmitHandler from "../netlify/functions/stories-submit";
import superadminOverviewHandler from "../netlify/functions/superadmin-overview";

const ctx = {} as Context;

interface QuotaMockState {
  accounts: AccountRow[];
  boards: any[];
  board_roles: any[];
  board_members: any[];
  story_media: any[];
  stories: any[];
  consent_records: any[];
  audit_log: any[];
  platform_alerts: any[];
  platform_audit_log: any[];
  dbSizeBytes: number;
}

function createQuotaState(): QuotaMockState {
  const now = new Date().toISOString();
  return {
    accounts: [
      {
        user_id: "free-user",
        email: "free@corkfolk.test",
        display_name: "Free User",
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
      },
      {
        user_id: "pro-user",
        email: "pro@corkfolk.test",
        display_name: "Pro User",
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
      },
      {
        user_id: "custom-user",
        email: "custom@corkfolk.test",
        display_name: "Custom User",
        company_name: "Enterprise",
        plan_tier: "custom",
        status: "active",
        billing_ref: "ent-1",
        max_boards: 3,
        max_stories_per_board: 5,
        max_media_per_board: 4,
        max_storage_bytes: 10000,
        max_editors_per_board: 1,
        last_active_at: now,
        created_at: now,
        updated_at: now,
      },
      {
        user_id: "ed-1",
        email: "ed1@corkfolk.test",
        display_name: "Editor 1",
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
      },
      {
        user_id: "ed-2",
        email: "ed2@corkfolk.test",
        display_name: "Editor 2",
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
      },
      {
        user_id: "ed-3",
        email: "ed3@corkfolk.test",
        display_name: "Editor 3",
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
      },
      {
        user_id: "ceo-1",
        email: "ceo@corkfolk.test",
        display_name: "CEO",
        company_name: "Corkfolk",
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
      },
    ],
    boards: [],
    board_roles: [],
    board_members: [],
    story_media: [],
    stories: [],
    consent_records: [],
    audit_log: [],
    platform_alerts: [],
    platform_audit_log: [],
    dbSizeBytes: 1024 * 1024,
  };
}

function createQuotaMockDb(state: QuotaMockState): { pool: DbPoolLike; client: DbClient } {
  const client: DbClient & { release(): void } = {
    release() {},
    async query<T extends Record<string, unknown>>(
      text: string,
      params: unknown[] = []
    ): Promise<{ rows: T[]; rowCount: number | null }> {
      const sql = text.replace(/\s+/g, " ").trim();

      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK" || sql.startsWith("SET LOCAL ROLE ") || sql.startsWith("SELECT set_config")) {
        return { rows: [], rowCount: 0 };
      }

      if (sql.startsWith("INSERT INTO public.accounts")) {
        const [userId, email, displayName] = params as [string, string, string | null];
        let acc = state.accounts.find((a) => a.user_id === userId);
        if (!acc) {
          const now = new Date().toISOString();
          acc = {
            user_id: userId,
            email,
            display_name: displayName,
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
          state.accounts.push(acc);
        }
        return { rows: [{ ...acc }] as unknown as T[], rowCount: 1 };
      }

      if (sql.startsWith("SELECT * FROM public.accounts WHERE user_id = $1")) {
        const acc = state.accounts.find((a) => a.user_id === params[0]);
        return { rows: acc ? ([{ ...acc }] as unknown as T[]) : [], rowCount: acc ? 1 : 0 };
      }

      if (sql.startsWith("SELECT user_id, email, display_name, status FROM public.accounts WHERE lower(email) = lower($1)")) {
        const acc = state.accounts.find(
          (a) => a.email.toLowerCase() === String(params[0]).toLowerCase()
        );
        return { rows: acc ? ([{ ...acc }] as unknown as T[]) : [], rowCount: acc ? 1 : 0 };
      }

      if (sql.startsWith("SELECT status FROM public.accounts WHERE user_id = $1")) {
        const acc = state.accounts.find((a) => a.user_id === params[0]);
        return { rows: acc ? ([{ status: acc.status }] as unknown as T[]) : [], rowCount: acc ? 1 : 0 };
      }

      if (sql.startsWith("SELECT COUNT(*)::int AS count FROM public.accounts")) {
        return { rows: [{ count: state.accounts.length }] as unknown as T[], rowCount: 1 };
      }

      if (sql.startsWith("SELECT COUNT(*)::int AS count FROM public.boards WHERE created_by = $1")) {
        const count = state.boards.filter((b) => b.created_by === params[0]).length;
        return { rows: [{ count }] as unknown as T[], rowCount: 1 };
      }

      if (sql.includes("FROM public.boards b LEFT JOIN public.board_members bm")) {
        const [key, userId] = params as [string, string];
        const bySlug = sql.includes("WHERE b.slug = $1");
        const board = state.boards.find((b) => (bySlug ? b.slug === key : b.id === key));
        if (!board) return { rows: [], rowCount: 0 };
        const member = state.board_members.find(
          (m) => m.board_id === board.id && m.user_id === userId
        );
        return { rows: [{ ...board, member_role: member ? member.role : null }] as T[], rowCount: 1 };
      }

      if (sql.includes("FROM public.boards b JOIN public.accounts a ON a.user_id = b.created_by WHERE b.slug = $1")) {
        const board = state.boards.find((b) => b.slug === params[0]);
        if (!board) return { rows: [], rowCount: 0 };
        const owner = state.accounts.find((a) => a.user_id === board.created_by);
        return { rows: [{ ...board, owner_status: owner?.status ?? "active" }] as T[], rowCount: 1 };
      }

      if (sql.includes("FROM public.boards WHERE id = $1")) {
        const board = state.boards.find((b) => b.id === params[0]);
        return { rows: board ? ([{ ...board }] as T[]) : [], rowCount: board ? 1 : 0 };
      }

      if (sql.startsWith("INSERT INTO public.boards")) {
        const now = new Date().toISOString();
        const b = {
          id: crypto.randomUUID(),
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
          story_count: 0,
          media_count: 0,
          storage_bytes_used: 0,
          egress_bytes_month: 0,
          created_by: params[10],
          created_at: now,
          updated_at: now,
        };
        state.boards.push(b);
        return { rows: [{ ...b }] as T[], rowCount: 1 };
      }

      if (sql.startsWith("UPDATE public.boards SET story_count = story_count + 1")) {
        const b = state.boards.find((row) => row.id === params[0]);
        if (b) b.story_count = Number(b.story_count) + 1;
        return { rows: [], rowCount: b ? 1 : 0 };
      }

      if (sql.startsWith("SELECT COUNT(*)::int AS boards")) {
        return {
          rows: [
            {
              boards: state.boards.length,
              total_storage: state.boards.reduce((s, b) => s + Number(b.storage_bytes_used || 0), 0),
              total_egress: state.boards.reduce((s, b) => s + Number(b.egress_bytes_month || 0), 0),
            },
          ] as unknown as T[],
          rowCount: 1,
        };
      }

      if (sql.startsWith("SELECT COALESCE(SUM(storage_bytes_used), 0)::bigint AS total_storage")) {
        return {
          rows: [
            {
              total_storage: state.boards.reduce((s, b) => s + Number(b.storage_bytes_used || 0), 0),
              total_egress: state.boards.reduce((s, b) => s + Number(b.egress_bytes_month || 0), 0),
            },
          ] as unknown as T[],
          rowCount: 1,
        };
      }

      if (sql.includes("pg_database_size")) {
        return { rows: [{ db_bytes: state.dbSizeBytes }] as unknown as T[], rowCount: 1 };
      }

      if (sql.startsWith("INSERT INTO public.board_roles")) {
        const role = {
          id: crypto.randomUUID(),
          board_id: params[0],
          slug: params[1],
          label: params[2],
          plural: params[3],
          form_label: params[4],
          icon: params[5],
          tone: params[6],
          sort_order: params[7],
        };
        state.board_roles.push(role);
        return { rows: [{ ...role }] as T[], rowCount: 1 };
      }

      if (sql.includes("FROM public.board_roles WHERE board_id = $1 AND slug = $2")) {
        const r = state.board_roles.find(
          (row) => row.board_id === params[0] && row.slug === params[1]
        );
        return { rows: r ? ([{ slug: r.slug }] as T[]) : [], rowCount: r ? 1 : 0 };
      }

      if (sql.includes("FROM public.board_roles WHERE board_id = $1")) {
        const rows = state.board_roles.filter((r) => r.board_id === params[0]);
        return { rows: rows as T[], rowCount: rows.length };
      }

      if (sql.startsWith("INSERT INTO public.board_members")) {
        const row = {
          board_id: params[0],
          user_id: params[1],
          role: params.length === 4 ? params[2] : "owner",
          invited_by: params.length === 4 ? params[3] : params[2],
          created_at: new Date().toISOString(),
        };
        state.board_members.push(row);
        return { rows: [{ ...row }] as T[], rowCount: 1 };
      }

      if (sql.startsWith("SELECT role FROM public.board_members WHERE board_id = $1 AND user_id = $2")) {
        const m = state.board_members.find(
          (row) => row.board_id === params[0] && row.user_id === params[1]
        );
        return { rows: m ? ([{ role: m.role }] as T[]) : [], rowCount: m ? 1 : 0 };
      }

      if (sql.includes("FROM public.board_members bm JOIN public.accounts a")) {
        const rows = state.board_members
          .filter((m) => m.board_id === params[0])
          .map((m) => {
            const a = state.accounts.find((acc) => acc.user_id === m.user_id)!;
            return { ...m, email: a.email, display_name: a.display_name, status: a.status };
          });
        return { rows: rows as T[], rowCount: rows.length };
      }

      if (sql.startsWith("SELECT COUNT(*)::int AS count FROM public.board_members WHERE board_id = $1 AND role = 'editor'")) {
        const count = state.board_members.filter(
          (m) => m.board_id === params[0] && m.role === "editor"
        ).length;
        return { rows: [{ count }] as unknown as T[], rowCount: 1 };
      }

      if (sql.includes("COALESCE(SUM(byte_size), 0)::bigint AS pending_bytes FROM public.story_media")) {
        const [boardId, excludeId] = params as [string, string | null];
        const cutoff = Date.now() - 30 * 60 * 1000;
        const pending = state.story_media.filter(
          (m) =>
            m.board_id === boardId &&
            m.status === "pending" &&
            new Date(m.created_at).getTime() >= cutoff &&
            (!excludeId || m.id !== excludeId)
        );
        return {
          rows: [
            {
              pending_count: pending.length,
              pending_bytes: pending.reduce((sum, m) => sum + Number(m.byte_size || 0), 0),
            },
          ] as unknown as T[],
          rowCount: 1,
        };
      }

      if (sql.startsWith("INSERT INTO public.story_media")) {
        const m = {
          id: params[0],
          board_id: params[1],
          raw_key: params[2],
          mime_type: params[3],
          byte_size: params[4],
          status: "pending",
          uploaded_by: params[5],
          created_at: new Date().toISOString(),
        };
        state.story_media.push(m);
        return { rows: [{ ...m }] as T[], rowCount: 1 };
      }

      if (sql.includes("FROM public.stories s LEFT JOIN public.story_media sm")) {
        const rows = state.stories.filter((s) => s.board_id === params[0]);
        return { rows: rows as T[], rowCount: rows.length };
      }

      if (sql.startsWith("SELECT COUNT(*)::int AS stories")) {
        return {
          rows: [
            {
              stories: state.stories.length,
              pending_stories: state.stories.filter((s) => s.status === "pending_review").length,
            },
          ] as unknown as T[],
          rowCount: 1,
        };
      }

      if (sql.startsWith("INSERT INTO public.stories")) {
        const story = {
          id: crypto.randomUUID(),
          board_id: params[0],
          role_slug: params[1],
          status: params[2],
          quote: params[3],
          teaser: params[4],
          full_story: params[5],
          byline: params[6],
          place_name: params[7],
          country_name: params[8],
          country_iso: params[9],
          region: params[10],
          lat: params[11],
          lng: params[12],
          media_id: params[13],
          external_img: params[14],
          photo_caption: params[15],
          youtube_id: params[16],
          card_shape: params[17],
          card_tape: params[18],
          card_width: params[19],
          invite_link_id: params[20],
          created_by: params[21],
          reviewed_by: params[22],
          reviewed_at: params[23],
          published_at: params[24],
          created_at: new Date().toISOString(),
        };
        state.stories.push(story);
        return { rows: [{ ...story }] as T[], rowCount: 1 };
      }

      if (sql.startsWith("INSERT INTO public.consent_records")) {
        return { rows: [], rowCount: 1 };
      }

      if (sql.includes("FROM public.invite_links WHERE board_id = $1")) {
        return { rows: [], rowCount: 0 };
      }

      if (sql.includes("FROM public.platform_alerts WHERE scope = $1")) {
        const [scope, alertKey, boardId] = params as [string, string, string | null];
        const found = state.platform_alerts.filter(
          (a) =>
            a.scope === scope &&
            a.alert_key === alertKey &&
            (a.board_id ?? null) === (boardId ?? null) &&
            a.acknowledged_at === null
        );
        return { rows: found.map((a) => ({ id: a.id })) as T[], rowCount: found.length };
      }

      if (sql.startsWith("INSERT INTO public.platform_alerts")) {
        const row = {
          id: crypto.randomUUID(),
          scope: params[0],
          board_id: params[1],
          alert_key: params[2],
          severity: params[3],
          message: params[4],
          metric_value: params[5],
          metric_limit: params[6],
          acknowledged_at: null,
          acknowledged_by: null,
          created_at: new Date().toISOString(),
        };
        state.platform_alerts.push(row);
        return { rows: [{ ...row }] as T[], rowCount: 1 };
      }

      if (sql.includes("FROM public.platform_alerts WHERE board_id = $1 AND acknowledged_at IS NULL")) {
        const rows = state.platform_alerts.filter(
          (a) => a.board_id === params[0] && a.acknowledged_at === null
        );
        return { rows: rows as T[], rowCount: rows.length };
      }

      if (sql.includes("FROM public.platform_alerts a LEFT JOIN public.boards b")) {
        return { rows: [...state.platform_alerts] as T[], rowCount: state.platform_alerts.length };
      }

      if (sql.includes("FROM public.platform_audit_log")) {
        return { rows: [...state.platform_audit_log] as T[], rowCount: state.platform_audit_log.length };
      }

      if (sql.startsWith("INSERT INTO public.audit_log")) {
        state.audit_log.push({
          board_id: params[0],
          actor_id: params[1],
          action: params[2],
          target_id: params[3],
        });
        return { rows: [], rowCount: 1 };
      }

      if (sql.includes("FROM public.workspaces WHERE owner_user_id") && sql.includes("is_personal")) {
        // No personal workspace in this mock: boards-create falls back to the legacy quota path.
        return { rows: [], rowCount: 0 };
      }

      throw new Error(`Unhandled quota mock SQL: ${sql}`);
    },
  };

  return {
    client,
    pool: {
      async connect() {
        return client;
      },
    },
  };
}

let state: QuotaMockState;
let dbClient: DbClient;

beforeEach(() => {
  process.env.SUPERADMIN_USER_IDS = "ceo-1";
  process.env.IP_HASH_SALT = "test-salt-value-at-least-32-chars-long";
  state = createQuotaState();
  const mock = createQuotaMockDb(state);
  dbClient = mock.client;
  resetRateLimitsForTests();
  setDbPoolForTests(mock.pool);
  setTurnstileVerifierForTests(async () => true);
  setStorageAdapterForTests({
    async createSignedUploadUrl(key) {
      return { url: `https://storage.test/${key}`, expiresAt: new Date(Date.now() + 300_000).toISOString() };
    },
    async getObjectBuffer() {
      return Buffer.alloc(0);
    },
    async putPublicObject(key) {
      return `https://cdn.test/${key}`;
    },
    async deleteObjects() {},
  });
  setJwtVerifierForTests(async (token) => {
    const [sub, email] = token.split("|");
    return { sub, email, name: sub };
  });
});

afterEach(() => {
  setJwtVerifierForTests(null);
  setDbPoolForTests(null);
  setTurnstileVerifierForTests(null);
  setStorageAdapterForTests(null);
});

describe("Plan defaults, overrides & quota limits", () => {
  it("resolves free, pro, and custom overrides accurately", () => {
    expect(resolveEffectiveLimits(state.accounts[0])).toEqual(PLAN_DEFAULTS.free);
    expect(resolveEffectiveLimits(state.accounts[1])).toEqual(PLAN_DEFAULTS.pro);
    expect(resolveEffectiveLimits(state.accounts[2])).toEqual({
      maxBoards: 3,
      maxStoriesPerBoard: 5,
      maxMediaPerBoard: 4,
      maxStorageBytes: 10000,
      maxEditorsPerBoard: 1,
    });
  });

  it("enforces max_boards on boards-create (free=1, pro=10)", async () => {
    const create1 = await boardsCreateHandler(
      new Request("https://corkfolk.test/api/boards", {
        method: "POST",
        headers: {
          Authorization: "Bearer free-user|free@corkfolk.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ slug: "free-board-1", title: "Free Board 1" }),
      }),
      ctx
    );
    expect(create1.status).toBe(201);

    const create2 = await boardsCreateHandler(
      new Request("https://corkfolk.test/api/boards", {
        method: "POST",
        headers: {
          Authorization: "Bearer free-user|free@corkfolk.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ slug: "free-board-2", title: "Free Board 2" }),
      }),
      ctx
    );
    expect(create2.status).toBe(403);
    const err = await create2.json();
    expect(err.error.code).toBe("QUOTA_EXCEEDED");
    expect(err.error.details).toMatchObject({ metric: "boards", used: 1, limit: 1 });
  });

  it("enforces max_stories_per_board, sets admin-stories quotaWarning at >= 80%, and records deduplicated story alerts", async () => {
    // Create custom-user board (limit: 5 stories -> 80% = 4 stories)
    const createRes = await boardsCreateHandler(
      new Request("https://corkfolk.test/api/boards", {
        method: "POST",
        headers: {
          Authorization: "Bearer custom-user|custom@corkfolk.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ slug: "custom-board", title: "Custom Board" }),
      }),
      ctx
    );
    expect(createRes.status).toBe(201);

    const consent = {
      shareStory: true,
      shareName: true,
      shareMedia: true,
      reviewedWording: true,
      noPrivateDetails: true, personConsentStatus: "yes",
    };

    for (let i = 1; i <= 5; i++) {
      const subRes = await storiesSubmitHandler(
        new Request("https://corkfolk.test/api/boards/custom-board/stories", {
          method: "POST",
          headers: {
            Authorization: "Bearer custom-user|custom@corkfolk.test",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            roleSlug: "member",
            quote: `Story ${i}`,
            byline: `Author ${i}`,
            placeName: "Lisbon",
            region: "Europe",
            consent,
          }),
        }),
        ctx
      );
      expect(subRes.status).toBe(201);
    }

    // Check 80% warning on admin-stories and deduplicated alert
    const adminRes = await adminStoriesHandler(
      new Request("https://corkfolk.test/api/boards/custom-board/admin/stories", {
        headers: { Authorization: "Bearer custom-user|custom@corkfolk.test" },
      }),
      ctx
    );
    expect(adminRes.status).toBe(200);
    const adminBody = await adminRes.json();
    expect(adminBody.quotaWarning).toBe(true);
    expect(adminBody.quota.stories).toEqual({ used: 5, limit: 5, pct: 100 });

    const storyAlerts = state.platform_alerts.filter(
      (a) => a.alert_key === "board_stories_80"
    );
    // Story 4 (80%) inserted 1 unacknowledged alert; Story 5 (100%) deduplicated against it
    expect(storyAlerts).toHaveLength(1);
    expect(storyAlerts[0].severity).toBe("warning");

    // 6th story hits 403 QUOTA_EXCEEDED
    const blockedRes = await storiesSubmitHandler(
      new Request("https://corkfolk.test/api/boards/custom-board/stories", {
        method: "POST",
        headers: {
          Authorization: "Bearer custom-user|custom@corkfolk.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          roleSlug: "member",
          quote: "Story 6 over cap",
          byline: "Author 6",
          placeName: "Lisbon",
          region: "Europe",
          consent,
        }),
      }),
      ctx
    );
    expect(blockedRes.status).toBe(403);
    const blockedJson = await blockedRes.json();
    expect(blockedJson.error.code).toBe("QUOTA_EXCEEDED");
    expect(blockedJson.error.details).toMatchObject({ metric: "stories", used: 5, limit: 5 });
  });

  it("enforces max_media_per_board & max_storage_bytes including active 30-min pending reservations", async () => {
    const createRes = await boardsCreateHandler(
      new Request("https://corkfolk.test/api/boards", {
        method: "POST",
        headers: {
          Authorization: "Bearer custom-user|custom@corkfolk.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ slug: "media-cap-board", title: "Media Cap Board" }),
      }),
      ctx
    );
    const { board } = await createRes.json();

    // custom-user has maxMediaPerBoard=4, maxStorageBytes=10000
    // Add an expired (45 mins ago) pending media row -> should be ignored
    state.story_media.push({
      id: crypto.randomUUID(),
      board_id: board.id,
      raw_key: "raw/expired",
      mime_type: "image/jpeg",
      byte_size: 9000,
      status: "pending",
      uploaded_by: "custom-user",
      created_at: new Date(Date.now() - 45 * 60 * 1000).toISOString(),
    });

    // Reserve 4000 bytes twice via upload-url (8000 active pending bytes)
    for (let i = 0; i < 2; i++) {
      const up = await mediaUploadUrlHandler(
        new Request("https://corkfolk.test/api/media/upload-url", {
          method: "POST",
          headers: {
            Authorization: "Bearer custom-user|custom@corkfolk.test",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            boardSlug: "media-cap-board",
            mimeType: "image/jpeg",
            byteSize: 4000,
          }),
        }),
        ctx
      );
      expect(up.status).toBe(201);
    }

    // 3000 more bytes exceeds 10000 bytes (8000 pending + 3000 = 11000)
    const storageExceeded = await mediaUploadUrlHandler(
      new Request("https://corkfolk.test/api/media/upload-url", {
        method: "POST",
        headers: {
          Authorization: "Bearer custom-user|custom@corkfolk.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          boardSlug: "media-cap-board",
          mimeType: "image/jpeg",
          byteSize: 3000,
        }),
      }),
      ctx
    );
    expect(storageExceeded.status).toBe(403);
    const storageJson = await storageExceeded.json();
    expect(storageJson.error.code).toBe("QUOTA_EXCEEDED");
    expect(storageJson.error.details.metric).toBe("storage_bytes");

    // Reserve 2 more tiny uploads (100 bytes each) -> reaches 4 active pending media items
    for (let i = 0; i < 2; i++) {
      const up = await mediaUploadUrlHandler(
        new Request("https://corkfolk.test/api/media/upload-url", {
          method: "POST",
          headers: {
            Authorization: "Bearer custom-user|custom@corkfolk.test",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            boardSlug: "media-cap-board",
            mimeType: "image/png",
            byteSize: 100,
          }),
        }),
        ctx
      );
      expect(up.status).toBe(201);
    }

    // 5th media item hits maxMediaPerBoard=4
    const mediaExceeded = await mediaUploadUrlHandler(
      new Request("https://corkfolk.test/api/media/upload-url", {
        method: "POST",
        headers: {
          Authorization: "Bearer custom-user|custom@corkfolk.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          boardSlug: "media-cap-board",
          mimeType: "image/png",
          byteSize: 100,
        }),
      }),
      ctx
    );
    expect(mediaExceeded.status).toBe(403);
    const mediaJson = await mediaExceeded.json();
    expect(mediaJson.error.code).toBe("QUOTA_EXCEEDED");
    expect(mediaJson.error.details).toMatchObject({ metric: "media", used: 4, limit: 4 });

    // Direct assertMediaQuota excludeMediaId allows finalizing an existing pending item
    const onePendingId = state.story_media.find(
      (m) => m.board_id === board.id && m.byte_size === 4000
    )!.id;
    await expect(
      assertMediaQuota(dbClient, board.id, 3000, { excludeMediaId: onePendingId })
    ).resolves.toBeTruthy();
    await expect(
      assertMediaQuota(dbClient, board.id, 3000)
    ).rejects.toBeInstanceOf(ApiError);
  });

  it("enforces max_editors_per_board via members.ts and triggers board_editors_80 alert", async () => {
    // free-user has maxEditorsPerBoard = 2
    await boardsCreateHandler(
      new Request("https://corkfolk.test/api/boards", {
        method: "POST",
        headers: {
          Authorization: "Bearer free-user|free@corkfolk.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ slug: "editor-cap-board", title: "Editor Cap Board" }),
      }),
      ctx
    );

    const add1 = await membersHandler(
      new Request("https://corkfolk.test/api/boards/editor-cap-board/members", {
        method: "POST",
        headers: {
          Authorization: "Bearer free-user|free@corkfolk.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email: "ed1@corkfolk.test", role: "editor" }),
      }),
      ctx
    );
    expect(add1.status).toBe(201);

    const add2 = await membersHandler(
      new Request("https://corkfolk.test/api/boards/editor-cap-board/members", {
        method: "POST",
        headers: {
          Authorization: "Bearer free-user|free@corkfolk.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email: "ed2@corkfolk.test", role: "editor" }),
      }),
      ctx
    );
    expect(add2.status).toBe(201);
    expect(
      state.platform_alerts.some((a) => a.alert_key === "board_editors_80")
    ).toBe(true);

    // 3rd editor blocked with 403 QUOTA_EXCEEDED
    const add3 = await membersHandler(
      new Request("https://corkfolk.test/api/boards/editor-cap-board/members", {
        method: "POST",
        headers: {
          Authorization: "Bearer free-user|free@corkfolk.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email: "ed3@corkfolk.test", role: "editor" }),
      }),
      ctx
    );
    expect(add3.status).toBe(403);
    const err3 = await add3.json();
    expect(err3.error.code).toBe("QUOTA_EXCEEDED");
    expect(err3.error.details).toMatchObject({ metric: "editors", used: 2, limit: 2 });
  });

  it("records deduplicated platform_alerts at >= 80% for DB (800 MB), storage (4 GB), and egress (4 GB) caps", async () => {
    // 80% of 1 GB DB = 858,993,459 bytes (~800 MB+)
    // 80% of 5 GB Storage = 4,294,967,296 bytes (4 GB)
    // 96% of 5 GB Egress = 4.8 GB -> 'critical'
    state.dbSizeBytes = 860 * 1024 * 1024;
    state.boards.push({
      id: crypto.randomUUID(),
      slug: "heavy-board",
      title: "Heavy Board",
      created_by: "pro-user",
      story_count: 0,
      media_count: 0,
      storage_bytes_used: 4 * 1024 * 1024 * 1024,
      egress_bytes_month: Math.floor(4.8 * 1024 * 1024 * 1024),
    });

    const res1 = await superadminOverviewHandler(
      new Request("https://corkfolk.test/api/superadmin/overview", {
        headers: { Authorization: "Bearer ceo-1|ceo@corkfolk.test" },
      }),
      ctx
    );
    expect(res1.status).toBe(200);
    const ov1 = await res1.json();

    const keys = ov1.alerts.map((a: any) => a.alert_key);
    expect(keys).toEqual(
      expect.arrayContaining([
        "platform_db_80",
        "platform_storage_80",
        "platform_egress_80",
      ])
    );

    const storageAlert = ov1.alerts.find(
      (a: any) => a.alert_key === "platform_storage_80"
    );
    const egressAlert = ov1.alerts.find(
      (a: any) => a.alert_key === "platform_egress_80"
    );
    expect(storageAlert.severity).toBe("warning");
    expect(egressAlert.severity).toBe("critical");

    // Calling again without acknowledging does NOT duplicate alerts
    const secondRun = await checkAndRecord80PercentAlerts(dbClient);
    expect(secondRun).toHaveLength(0);
    expect(
      state.platform_alerts.filter((a) => a.alert_key === "platform_db_80")
    ).toHaveLength(1);

    // After acknowledging, a fresh alert is recorded if still >= 80%
    storageAlert.acknowledged_at = new Date().toISOString();
    state.platform_alerts.find(
      (a) => a.alert_key === "platform_storage_80"
    )!.acknowledged_at = storageAlert.acknowledged_at;
    const thirdRun = await checkAndRecord80PercentAlerts(dbClient);
    expect(thirdRun.map((a) => a.alert_key)).toEqual(["platform_storage_80"]);
  });
});
