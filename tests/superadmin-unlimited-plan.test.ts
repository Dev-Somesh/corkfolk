import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AccountRow } from "../netlify/functions/_lib/auth";
import type { DbClient } from "../netlify/functions/_lib/db";
import {
  assertWithinLimit,
  getWorkspaceUsageSummary,
  hasFeature,
  withinLimit,
} from "../netlify/functions/_lib/entitlements";
import {
  assertBoardCreationQuota,
  assertEditorQuota,
  assertMediaQuota,
  assertStoryQuota,
  evaluateBoardQuotaStatus,
  PLAN_DEFAULTS,
  resolveEffectiveLimits,
  UNLIMITED,
} from "../netlify/functions/_lib/quotas";

const SA = "sa-owner";
const FREE = "free-owner";

function account(userId: string): AccountRow {
  return {
    user_id: userId,
    email: `${userId}@corkfolk.test`,
    display_name: null,
    company_name: null,
    plan_tier: "free",
    status: "active",
    billing_ref: null,
    max_boards: null,
    max_stories_per_board: null,
    max_media_per_board: null,
    max_storage_bytes: null,
    max_editors_per_board: null,
  } as unknown as AccountRow;
}

/** Tiny SQL-shaped fake: every board/workspace is far past the free caps. */
function fakeDb(): DbClient {
  const boards: Record<string, any> = {
    "b-sa": { id: "b-sa", slug: "sa", title: "SA", created_by: SA, story_count: 9999, media_count: 9999, storage_bytes_used: 9e12 },
    "b-free": { id: "b-free", slug: "fr", title: "Free", created_by: FREE, story_count: 9999, media_count: 9999, storage_bytes_used: 9e12 },
  };
  const workspaces: Record<string, any> = {
    "w-sa": { id: "w-sa", name: "SA", slug: "sa", owner_user_id: SA, plan_key: "free", status: "read_only", is_personal: true, grace_until: null },
    "w-free": { id: "w-free", name: "Free", slug: "fr", owner_user_id: FREE, plan_key: "free", status: "active", is_personal: true, grace_until: null },
  };
  const query = async (sql: string, params: unknown[] = []) => {
    const s = sql.replace(/\s+/g, " ");
    if (s.includes("FROM public.accounts")) return { rows: [account(String(params[0]))] };
    if (s.includes("FROM public.boards WHERE created_by")) return { rows: [{ count: 500 }] };
    if (s.includes("FROM public.boards WHERE id")) return { rows: [boards[String(params[0])]] };
    if (s.includes("FROM public.story_media")) return { rows: [{ pending_count: 0, pending_bytes: 0 }] };
    if (s.includes("FROM public.board_members")) return { rows: [{ count: 500 }] };
    if (s.includes("FROM public.workspaces")) return { rows: [workspaces[String(params[0])]] };
    if (s.includes("FROM public.plan_entitlements WHERE plan_key = $1 AND metric")) return { rows: [] };
    if (s.includes("FROM public.plan_entitlements")) return { rows: [] };
    if (s.includes("FROM public.usage_counters WHERE workspace_id = $1 AND metric")) return { rows: [{ value: 500 }] };
    if (s.includes("FROM public.usage_counters")) return { rows: [{ workspace_id: params[0], metric: "boards", value: 500 }] };
    if (s.includes("record_workspace_quota_alert")) return { rows: [{ id: null }] };
    throw new Error(`unexpected SQL in fake: ${s}`);
  };
  return { query } as unknown as DbClient;
}

describe("Super Admin unlimited plan", () => {
  const saved = process.env.SUPERADMIN_USER_IDS;
  beforeEach(() => {
    process.env.SUPERADMIN_USER_IDS = SA;
  });
  afterEach(() => {
    process.env.SUPERADMIN_USER_IDS = saved;
  });

  it("resolveEffectiveLimits gives a Super Admin unlimited caps and leaves others on their plan", () => {
    expect(resolveEffectiveLimits(account(SA))).toEqual({
      maxBoards: UNLIMITED,
      maxStoriesPerBoard: UNLIMITED,
      maxMediaPerBoard: UNLIMITED,
      maxStorageBytes: UNLIMITED,
      maxEditorsPerBoard: UNLIMITED,
    });
    expect(resolveEffectiveLimits(account(FREE))).toEqual(PLAN_DEFAULTS.free);
  });

  it("board, story, media, storage and member quotas don't apply to a Super Admin's boards", async () => {
    const db = fakeDb();
    await expect(assertBoardCreationQuota(db, SA)).resolves.toBeTruthy();
    await expect(assertStoryQuota(db, "b-sa")).resolves.toBeTruthy();
    await expect(assertMediaQuota(db, "b-sa", 5e9)).resolves.toBeTruthy();
    await expect(assertEditorQuota(db, "b-sa")).resolves.toBeTruthy();
  });

  it("the same quotas still stop a regular free account", async () => {
    const db = fakeDb();
    await expect(assertBoardCreationQuota(db, FREE)).rejects.toMatchObject({ code: "QUOTA_EXCEEDED" });
    await expect(assertStoryQuota(db, "b-free")).rejects.toMatchObject({ code: "QUOTA_EXCEEDED" });
    await expect(assertMediaQuota(db, "b-free", 10)).rejects.toMatchObject({ code: "QUOTA_EXCEEDED" });
    await expect(assertEditorQuota(db, "b-free")).rejects.toMatchObject({ code: "QUOTA_EXCEEDED" });
  });

  it("workspace entitlements (boards, seats, storage) are unlimited for a Super Admin's workspace", async () => {
    const db = fakeDb();
    for (const metric of ["boards", "stories", "media", "storage_bytes", "seats"] as const) {
      const r = await assertWithinLimit(db, "w-sa", metric, 1);
      expect(r.allowed).toBe(true);
      expect(r.limit).toBe(-1);
    }
    await expect(assertWithinLimit(db, "w-free", "boards", 1)).rejects.toMatchObject({ code: "QUOTA_EXCEEDED" });
    expect((await withinLimit(db, "w-free", "seats", 1)).allowed).toBe(false);
    expect(await hasFeature(db, "w-sa", "private_boards")).toBe(true);
  });

  it("usage summary marks the workspace unlimited so the UI can say so", async () => {
    const summary = await getWorkspaceUsageSummary(fakeDb(), "w-sa");
    expect(summary.unlimited).toBe(true);
    expect(summary.anyAtLimit).toBe(false);
    expect(summary.metrics.boards.limit).toBe(-1);
    const other = await getWorkspaceUsageSummary(fakeDb(), "w-free");
    expect(other.unlimited).toBe(false);
  });

  it("board quota status reports no warnings for unlimited limits", () => {
    const q = evaluateBoardQuotaStatus(
      { id: "b", slug: "b", title: "b", created_by: SA, story_count: 9999, media_count: 9999, storage_bytes_used: 9e12 },
      resolveEffectiveLimits(account(SA)),
      500
    );
    expect(q.warning80).toBe(false);
    expect(q.stories).toEqual({ used: 9999, limit: -1, pct: 0 });
  });
});
