import crypto from "node:crypto";
import type { Context } from "@netlify/functions";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setJwtVerifierForTests } from "../netlify/functions/_lib/auth";
import {
  setDbPoolForTests,
  type DbClient,
  type DbPoolLike,
} from "../netlify/functions/_lib/db";
import { FREE_TIER_LIMITS } from "../netlify/functions/_lib/entitlements";
import { signMediaFinalizeToken } from "../netlify/functions/_lib/http";
import { setStorageAdapterForTests } from "../netlify/functions/_lib/storage";
import {
  resetRateLimitsForTests,
  setRateLimiterForTests,
  setTurnstileVerifierForTests,
} from "../netlify/functions/_lib/turnstile";
import adminStoriesHandler from "../netlify/functions/admin-stories";
import earlyAccessHandler from "../netlify/functions/early-access";
import mediaFinalizeHandler from "../netlify/functions/media-finalize";
import workspacesHandler from "../netlify/functions/workspaces";

const ctx = {} as Context;

interface MockState {
  accounts: any[];
  workspaces: any[];
  workspace_members: any[];
  plan_entitlements: Array<{ plan_key: string; metric: string; limit_value: number }>;
  usage_counters: Array<{ workspace_id: string; metric: string; value: number }>;
  boards: any[];
  board_roles: any[];
  board_members: any[];
  stories: any[];
  invite_links: any[];
  story_media: any[];
  platform_alerts: any[];
  early_access_signups: any[];
  transferCalls: Array<{ workspaceId: string; newOwnerId: string }>;
}

function makeInitialState(): MockState {
  const now = new Date().toISOString();
  const wsId = "40000000-0000-4000-8000-000000000001";
  const boardId = "10000000-0000-4000-8000-000000000001";
  const mediaId = "20000000-0000-4000-8000-000000000001";
  const mediaGuestId = "20000000-0000-4000-8000-000000000002";

  return {
    accounts: [
      {
        user_id: "owner-1",
        email: "owner@corkfolk.test",
        display_name: "Owner One",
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
        user_id: "admin-1",
        email: "admin@corkfolk.test",
        display_name: "Admin One",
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
        user_id: "editor-1",
        email: "editor@corkfolk.test",
        display_name: "Editor One",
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
        user_id: "contrib-1",
        email: "contrib@corkfolk.test",
        display_name: "Contrib One",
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
        user_id: "invitee-1",
        email: "invitee@corkfolk.test",
        display_name: "Invitee One",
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
        user_id: "invitee-2",
        email: "invitee2@corkfolk.test",
        display_name: "Invitee Two",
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
        user_id: "banned-1",
        email: "banned@corkfolk.test",
        display_name: "Banned",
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
      },
    ],
    workspaces: [
      {
        id: wsId,
        name: "Owner Personal",
        slug: "owner-personal",
        owner_user_id: "owner-1",
        plan_key: "free",
        status: "active",
        is_personal: true,
        grace_until: null,
        created_at: now,
      },
    ],
    workspace_members: [
      {
        workspace_id: wsId,
        user_id: "owner-1",
        role: "owner",
        invited_by: "owner-1",
        created_at: now,
      },
      {
        workspace_id: wsId,
        user_id: "admin-1",
        role: "admin",
        invited_by: "owner-1",
        created_at: now,
      },
      {
        workspace_id: wsId,
        user_id: "editor-1",
        role: "editor",
        invited_by: "owner-1",
        created_at: now,
      },
      {
        workspace_id: wsId,
        user_id: "contrib-1",
        role: "contributor",
        invited_by: "owner-1",
        created_at: now,
      },
    ],
    plan_entitlements: [
      { plan_key: "free", metric: "boards", limit_value: FREE_TIER_LIMITS.boards },
      { plan_key: "free", metric: "stories", limit_value: FREE_TIER_LIMITS.stories },
      { plan_key: "free", metric: "media", limit_value: FREE_TIER_LIMITS.media },
      { plan_key: "free", metric: "storage_bytes", limit_value: FREE_TIER_LIMITS.storage_bytes },
      { plan_key: "free", metric: "seats", limit_value: FREE_TIER_LIMITS.seats },
      { plan_key: "free", metric: "active_invite_links", limit_value: FREE_TIER_LIMITS.active_invite_links },
      { plan_key: "free", metric: "private_boards", limit_value: 0 },
      { plan_key: "free", metric: "per_board_grants", limit_value: 0 },
      { plan_key: "free", metric: "remove_badge", limit_value: 0 },
      { plan_key: "free", metric: "audit_log_days", limit_value: 7 },
    ],
    usage_counters: [
      { workspace_id: wsId, metric: "boards", value: 1 },
      { workspace_id: wsId, metric: "stories", value: 2 },
      { workspace_id: wsId, metric: "media", value: 1 },
      { workspace_id: wsId, metric: "storage_bytes", value: 1024 },
      { workspace_id: wsId, metric: "seats", value: 4 },
      { workspace_id: wsId, metric: "active_invite_links", value: 1 },
    ],
    boards: [
      {
        id: boardId,
        slug: "ws-board",
        title: "Workspace Board",
        tagline: "stories",
        story_noun: "story",
        template_key: "community",
        visibility: "unlisted",
        status: "active",
        allow_indexing: false,
        map_active_label: "Has stories",
        map_inactive_label: "No stories yet",
        contact_email: null,
        story_count: 2,
        media_count: 1,
        storage_bytes_used: 1024,
        egress_bytes_month: 0,
        created_by: "owner-1",
        workspace_id: wsId,
        created_at: now,
        updated_at: now,
      },
    ],
    board_roles: [
      {
        id: "r1",
        board_id: boardId,
        slug: "member",
        label: "Member",
        plural: "Members",
        form_label: null,
        icon: "✦",
        tone: 0,
        sort_order: 0,
      },
    ],
    board_members: [
      {
        board_id: boardId,
        user_id: "owner-1",
        role: "owner",
        invited_by: "owner-1",
        created_at: now,
      },
      {
        board_id: boardId,
        user_id: "editor-1",
        role: "editor",
        invited_by: "owner-1",
        created_at: now,
      },
    ],
    stories: [],
    invite_links: [],
    story_media: [
      {
        id: mediaId,
        board_id: boardId,
        raw_key: `raw/${boardId}/${mediaId}`,
        display_key: null,
        thumb_key: null,
        display_url: null,
        thumb_url: null,
        mime_type: "image/jpeg",
        byte_size: 2000,
        processed_bytes: null,
        width: null,
        height: null,
        status: "pending",
        uploaded_by: "editor-1",
        created_at: now,
      },
      {
        id: mediaGuestId,
        board_id: boardId,
        raw_key: `raw/${boardId}/${mediaGuestId}`,
        display_key: null,
        thumb_key: null,
        display_url: null,
        thumb_url: null,
        mime_type: "image/jpeg",
        byte_size: 2000,
        processed_bytes: null,
        width: null,
        height: null,
        status: "pending",
        uploaded_by: null,
        created_at: now,
      },
    ],
    platform_alerts: [
      {
        id: "60000000-0000-4000-8000-000000000001",
        scope: "board",
        board_id: boardId,
        alert_key: "board_stories_80",
        severity: "warning",
        message: "80% warning",
        metric_value: 20,
        metric_limit: 25,
        acknowledged_at: null,
        acknowledged_by: null,
        created_at: now,
      },
    ],
    early_access_signups: [],
    transferCalls: [],
  };
}

/**
 * Simulates RLS under corkfolk_app:
 * - `accounts_self_select`: under corkfolk_app, user can ONLY read their own `accounts` row.
 * - `platform_alerts`: under corkfolk_app, 0 rows (default-deny).
 * - `story_media` / `boards`: anonymous (`currentUser === ""`) cannot read pending media or unlisted boards.
 * - Under service context (`isAppRole === false`), full table-owner access is allowed.
 */
function createRlsAwareMockPool(state: MockState): DbPoolLike {
  return {
    async connect(): Promise<DbClient & { release(): void }> {
      let isAppRole = false;
      let currentUser = "";

      return {
        release() {},
        async query<T extends Record<string, unknown>>(
          text: string,
          params: unknown[] = []
        ): Promise<{ rows: T[]; rowCount: number | null }> {
          const sql = text.replace(/\s+/g, " ").trim();

          if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") {
            if (sql === "COMMIT" || sql === "ROLLBACK") {
              isAppRole = false;
              currentUser = "";
            }
            return { rows: [], rowCount: 0 };
          }
          if (sql.startsWith("SET LOCAL ROLE corkfolk_app")) {
            isAppRole = true;
            return { rows: [], rowCount: 0 };
          }
          if (sql.startsWith("SELECT set_config('app.current_user_id'")) {
            currentUser = String(params[0] ?? "");
            return { rows: [], rowCount: 0 };
          }

          if (sql.startsWith("INSERT INTO public.rate_limits")) {
            return {
              rows: [{ hits: 1, retry_after: 60 }] as T[],
              rowCount: 1,
            };
          }

          if (sql.startsWith("INSERT INTO public.early_access_signups")) {
            if (isAppRole) throw new Error("RLS denied early_access_signups");
            const row = {
              id: crypto.randomUUID(),
              email: params[0],
              name: params[1],
              audience: params[2],
              roles: params[3],
              size: params[4],
              timing: params[5],
              idea: params[6],
              ip_hash: params[7],
              user_agent: params[8],
              created_at: new Date().toISOString(),
            };
            state.early_access_signups.push(row);
            return { rows: [row] as T[], rowCount: 1 };
          }

          if (sql.startsWith("INSERT INTO public.accounts")) {
            const acc = state.accounts.find((a) => a.user_id === params[0]);
            return { rows: acc ? ([{ ...acc }] as T[]) : [], rowCount: acc ? 1 : 0 };
          }

          if (sql.startsWith("SELECT * FROM public.accounts WHERE user_id = $1")) {
            const acc = state.accounts.find((a) => a.user_id === params[0]);
            if (isAppRole && acc && acc.user_id !== currentUser) {
              // Simulate accounts_self_select RLS blocking non-self account reads!
              return { rows: [], rowCount: 0 };
            }
            return { rows: acc ? ([{ ...acc }] as T[]) : [], rowCount: acc ? 1 : 0 };
          }

          if (sql.includes("FROM public.accounts WHERE lower(email) = lower($1)")) {
            if (isAppRole) return { rows: [], rowCount: 0 };
            const email = String(params[0] ?? "").toLowerCase();
            const acc = state.accounts.find((a) => a.email.toLowerCase() === email);
            return { rows: acc ? ([{ ...acc }] as T[]) : [], rowCount: acc ? 1 : 0 };
          }

          if (sql.includes("FROM public.workspaces w JOIN public.workspace_members wm")) {
            if (sql.includes("WHERE w.id =") || sql.includes("WHERE w.slug =")) {
              const key = String(params[0]);
              const uid = String(params[1]);
              const byUuid = sql.includes("w.id =");
              const ws = state.workspaces.find((w) => (byUuid ? w.id === key : w.slug === key));
              if (!ws) return { rows: [], rowCount: 0 };
              const m = state.workspace_members.find(
                (row) => row.workspace_id === ws.id && row.user_id === uid
              );
              if (!m) return { rows: [], rowCount: 0 };
              return { rows: [{ ...ws, my_role: m.role }] as T[], rowCount: 1 };
            }
            const uid = String(params[0]);
            const rows = state.workspace_members
              .filter((m) => m.user_id === uid)
              .map((m) => {
                const ws = state.workspaces.find((w) => w.id === m.workspace_id)!;
                return { ...ws, my_role: m.role };
              });
            return { rows: rows as T[], rowCount: rows.length };
          }

          if (sql.startsWith("INSERT INTO public.workspaces")) {
            const ws = {
              id: crypto.randomUUID(),
              name: String(params[0]),
              slug: String(params[1]),
              owner_user_id: String(params[2]),
              plan_key: "free",
              status: "active",
              is_personal: false,
              grace_until: null,
              created_at: new Date().toISOString(),
            };
            state.workspaces.push(ws);
            for (const m of ["boards", "stories", "media", "storage_bytes", "seats", "active_invite_links"]) {
              state.usage_counters.push({ workspace_id: ws.id, metric: m, value: 0 });
            }
            return { rows: [ws] as T[], rowCount: 1 };
          }

          if (sql.startsWith("SELECT status FROM public.workspaces WHERE id = $1")) {
            const ws = state.workspaces.find((w) => w.id === params[0]);
            return { rows: ws ? ([{ status: ws.status }] as T[]) : [], rowCount: ws ? 1 : 0 };
          }

          if (sql.startsWith("SELECT id, name, slug, owner_user_id, plan_key, status")) {
            const ws = state.workspaces.find((w) => w.id === params[0]);
            return { rows: ws ? ([{ ...ws }] as T[]) : [], rowCount: ws ? 1 : 0 };
          }

          if (sql.includes("FROM public.workspace_members wm JOIN public.workspaces w")) {
            const m = state.workspace_members.find(
              (row) => row.workspace_id === params[0] && row.user_id === params[1]
            );
            const ws = state.workspaces.find((w) => w.id === params[0]);
            if (!m || !ws) return { rows: [], rowCount: 0 };
            return { rows: [{ role: m.role, workspace_status: ws.status }] as T[], rowCount: 1 };
          }

          if (sql.includes("FROM public.workspace_members wm JOIN public.accounts a")) {
            const rows = state.workspace_members
              .filter((m) => m.workspace_id === params[0])
              .map((m) => {
                const a = state.accounts.find((acc) => acc.user_id === m.user_id);
                if (isAppRole && a && a.user_id !== currentUser) return null;
                return {
                  user_id: m.user_id,
                  role: m.role,
                  invited_by: m.invited_by,
                  created_at: m.created_at,
                  email: a?.email ?? "",
                  display_name: a?.display_name ?? null,
                  status: a?.status ?? "active",
                };
              })
              .filter(Boolean);
            return { rows: rows as T[], rowCount: rows.length };
          }

          if (sql.startsWith("SELECT role FROM public.workspace_members WHERE workspace_id = $1::uuid AND user_id = $2")) {
            const m = state.workspace_members.find(
              (row) => row.workspace_id === params[0] && row.user_id === params[1]
            );
            return { rows: m ? ([{ role: m.role }] as T[]) : [], rowCount: m ? 1 : 0 };
          }

          if (sql.startsWith("SELECT user_id FROM public.workspace_members WHERE workspace_id = $1::uuid AND user_id = $2")) {
            const m = state.workspace_members.find(
              (row) => row.workspace_id === params[0] && row.user_id === params[1]
            );
            return { rows: m ? ([{ user_id: m.user_id }] as T[]) : [], rowCount: m ? 1 : 0 };
          }

          if (sql.startsWith("INSERT INTO public.workspace_members")) {
            const row = {
              workspace_id: String(params[0]),
              user_id: String(params[1]),
              role: String(params[2]),
              invited_by: String(params[3] ?? params[1]),
              created_at: new Date().toISOString(),
            };
            state.workspace_members.push(row);
            const seatCounter = state.usage_counters.find(
              (c) => c.workspace_id === row.workspace_id && c.metric === "seats"
            );
            if (seatCounter) {
              seatCounter.value = state.workspace_members.filter(
                (m) => m.workspace_id === row.workspace_id
              ).length;
            }
            return { rows: [row] as T[], rowCount: 1 };
          }

          if (sql.startsWith("UPDATE public.workspace_members SET role =")) {
            const m = state.workspace_members.find(
              (row) => row.workspace_id === params[0] && row.user_id === params[1]
            );
            if (!m) return { rows: [], rowCount: 0 };
            m.role = String(params[2]);
            return {
              rows: [{ user_id: m.user_id, role: m.role, updated_at: new Date().toISOString() }] as T[],
              rowCount: 1,
            };
          }

          if (sql.startsWith("DELETE FROM public.workspace_members")) {
            const idx = state.workspace_members.findIndex(
              (row) => row.workspace_id === params[0] && row.user_id === params[1]
            );
            if (idx >= 0) {
              state.workspace_members.splice(idx, 1);
              const seatCounter = state.usage_counters.find(
                (c) => c.workspace_id === params[0] && c.metric === "seats"
              );
              if (seatCounter) {
                seatCounter.value = state.workspace_members.filter(
                  (m) => m.workspace_id === params[0]
                ).length;
              }
            }
            return { rows: [], rowCount: idx >= 0 ? 1 : 0 };
          }

          if (sql.includes("public.transfer_workspace_ownership")) {
            const wsId = String(params[0]);
            const newOwnerId = String(params[1]);
            state.transferCalls.push({ workspaceId: wsId, newOwnerId });
            for (const m of state.workspace_members) {
              if (m.workspace_id === wsId && m.role === "owner") m.role = "admin";
              if (m.workspace_id === wsId && m.user_id === newOwnerId) m.role = "owner";
            }
            const ws = state.workspaces.find((w) => w.id === wsId);
            if (ws) ws.owner_user_id = newOwnerId;
            return { rows: [{ transfer_workspace_ownership: "" }] as T[], rowCount: 1 };
          }

          if (sql.includes("FROM public.plan_entitlements")) {
            if (sql.includes("metric = $2")) {
              const row = state.plan_entitlements.find(
                (e) => e.plan_key === params[0] && e.metric === params[1]
              );
              return { rows: row ? ([row] as T[]) : [], rowCount: row ? 1 : 0 };
            }
            const rows = state.plan_entitlements.filter((e) => e.plan_key === params[0]);
            return { rows: rows as T[], rowCount: rows.length };
          }

          if (sql.includes("FROM public.usage_counters")) {
            if (sql.includes("metric = $2")) {
              const row = state.usage_counters.find(
                (u) => u.workspace_id === params[0] && u.metric === params[1]
              );
              return { rows: row ? ([row] as T[]) : [], rowCount: row ? 1 : 0 };
            }
            const rows = state.usage_counters.filter((u) => u.workspace_id === params[0]);
            return { rows: rows as T[], rowCount: rows.length };
          }

          if (sql.includes("record_workspace_quota_alert")) {
            return { rows: [{ id: crypto.randomUUID() }] as T[], rowCount: 1 };
          }

          if (sql.includes("FROM public.boards b LEFT JOIN public.board_members bm")) {
            const [key, userId] = params as [string, string];
            const bySlug = sql.includes("WHERE b.slug = $1");
            const b = state.boards.find((row) => (bySlug ? row.slug === key : row.id === key));
            if (!b) return { rows: [], rowCount: 0 };
            const bm = state.board_members.find((m) => m.board_id === b.id && m.user_id === userId);
            const acc = state.accounts.find((a) => a.user_id === b.created_by);
            return {
              rows: [{ ...b, member_role: bm?.role ?? null, owner_status: acc?.status ?? "active" }] as T[],
              rowCount: 1,
            };
          }

          if (sql.includes("FROM public.boards WHERE id = $1")) {
            const b = state.boards.find((row) => row.id === params[0]);
            return { rows: b ? ([{ ...b }] as T[]) : [], rowCount: b ? 1 : 0 };
          }

          if (sql.includes("FROM public.board_roles")) {
            const rows = state.board_roles.filter((r) => r.board_id === params[0]);
            return { rows: rows as T[], rowCount: rows.length };
          }

          if (sql.includes("FROM public.board_members bm JOIN public.accounts a")) {
            const rows = state.board_members
              .filter((m) => m.board_id === params[0])
              .map((m) => {
                const a = state.accounts.find((acc) => acc.user_id === m.user_id);
                if (isAppRole && a && a.user_id !== currentUser) return null;
                return {
                  user_id: m.user_id,
                  role: m.role,
                  invited_by: m.invited_by,
                  created_at: m.created_at,
                  email: a?.email ?? "",
                  display_name: a?.display_name ?? null,
                  status: a?.status ?? "active",
                };
              })
              .filter(Boolean);
            return { rows: rows as T[], rowCount: rows.length };
          }

          if (sql.includes("FROM public.stories s")) {
            return { rows: [], rowCount: 0 };
          }

          if (sql.includes("FROM public.invite_links WHERE board_id = $1")) {
            return { rows: [], rowCount: 0 };
          }

          if (sql.includes("FROM public.platform_alerts")) {
            if (isAppRole) return { rows: [], rowCount: 0 };
            if (sql.includes("board_id = $1")) {
              const rows = state.platform_alerts.filter(
                (a) => a.board_id === params[0] && a.acknowledged_at === null
              );
              return { rows: rows as T[], rowCount: rows.length };
            }
            return { rows: [], rowCount: 0 };
          }

          if (sql.includes("FROM public.story_media m JOIN public.boards b")) {
            if (isAppRole && !currentUser) {
              // Simulate RLS blocking anonymous reads on pending media / unlisted board
              return { rows: [], rowCount: 0 };
            }
            const m = state.story_media.find((row) => row.id === params[0]);
            if (!m) return { rows: [], rowCount: 0 };
            const b = state.boards.find((br) => br.id === m.board_id)!;
            const a = state.accounts.find((acc) => acc.user_id === b.created_by)!;
            return {
              rows: [{ ...m, board_status: b.status, owner_status: a.status }] as T[],
              rowCount: 1,
            };
          }

          if (sql.startsWith("SELECT status FROM public.story_media WHERE id = $1 FOR UPDATE")) {
            const m = state.story_media.find((row) => row.id === params[0]);
            return { rows: m ? ([{ status: m.status }] as T[]) : [], rowCount: m ? 1 : 0 };
          }

          if (sql.includes("FROM public.story_media WHERE board_id = $1 AND status = 'pending'")) {
            return { rows: [{ pending_count: 0, pending_bytes: 0 }] as T[], rowCount: 1 };
          }

          if (sql.startsWith("UPDATE public.story_media SET status = 'ready'")) {
            const m = state.story_media.find((row) => row.id === params[0]);
            if (!m) return { rows: [], rowCount: 0 };
            m.status = "ready";
            m.processed_bytes = params[1];
            m.display_url = params[6];
            m.thumb_url = params[7];
            return { rows: [{ id: m.id }] as T[], rowCount: 1 };
          }

          if (sql.startsWith("UPDATE public.boards SET media_count = media_count + 1")) {
            const b = state.boards.find((row) => row.id === params[0]);
            if (b) {
              b.media_count += 1;
              b.storage_bytes_used += Number(params[1]);
            }
            return { rows: [], rowCount: 1 };
          }

          if (sql.includes("SELECT COUNT(*)::int AS count FROM public.board_members")) {
            return { rows: [{ count: 1 }] as T[], rowCount: 1 };
          }

          if (sql.includes("SUM(storage_bytes_used)")) {
            return { rows: [{ total_storage: 0, total_egress: 0 }] as T[], rowCount: 1 };
          }

          if (sql.includes("pg_database_size")) {
            return { rows: [{ db_bytes: 1024 }] as T[], rowCount: 1 };
          }

          if (sql.startsWith("INSERT INTO public.platform_alerts")) {
            if (isAppRole) throw new Error("RLS denied platform_alerts insert");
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
            return { rows: [row] as T[], rowCount: 1 };
          }

          return { rows: [], rowCount: 0 };
        },
      };
    },
  };
}

describe("Early-access, Workspaces API, and Non-owner RLS lookups", () => {
  const origEnv = { ...process.env };
  let state: MockState;

  beforeEach(() => {
    process.env.IP_HASH_SALT = "test-salt-with-at-least-thirty-two-characters-1234";
    process.env.MEDIA_TOKEN_SECRET = "test-media-secret-with-at-least-thirty-two-chars";
    state = makeInitialState();
    setDbPoolForTests(createRlsAwareMockPool(state));
    resetRateLimitsForTests();
    setRateLimiterForTests(null);
    setTurnstileVerifierForTests(async () => true);
    setJwtVerifierForTests(async (token) => {
      const [sub, email] = token.split("|");
      if (!sub || !email) throw new Error("Invalid token");
      return { sub, email, email_verified: true, name: sub };
    });
  });

  afterEach(() => {
    setJwtVerifierForTests(null);
    setTurnstileVerifierForTests(null);
    setRateLimiterForTests(null);
    setDbPoolForTests(null);
    setStorageAdapterForTests(null);
    process.env = { ...origEnv };
  });

  describe("POST /api/early-access", () => {
    it("stores valid signups with hashed IP, rejects invalid input, honors honeypot, and enforces Turnstile & rate limit", async () => {
      const okRes = await earlyAccessHandler(
        new Request("https://corkfolk.test/api/early-access", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-nf-client-connection-ip": "203.0.113.10",
            "User-Agent": "Vitest/1.0",
          },
          body: JSON.stringify({
            email: "Family@Example.com",
            name: "Maya",
            audience: "Family or friends",
            idea: "Grandparents 80th birthday stories",
            turnstileToken: "ok",
          }),
        }),
        ctx
      );
      expect(okRes.status).toBe(201);
      const okJson = await okRes.json();
      expect(okJson.ok).toBe(true);
      expect(okJson.id).toBeTruthy();
      expect(state.early_access_signups).toHaveLength(1);
      expect(state.early_access_signups[0].email).toBe("family@example.com");
      expect(state.early_access_signups[0].ip_hash).toHaveLength(64);

      // Honeypot triggers silent 201 without storing
      const hpRes = await earlyAccessHandler(
        new Request("https://corkfolk.test/api/early-access", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: "bot@example.com",
            audience: "A team or company",
            company: "Spam LLC",
          }),
        }),
        ctx
      );
      expect(hpRes.status).toBe(201);
      expect(state.early_access_signups).toHaveLength(1);

      // Invalid email -> 400
      const badRes = await earlyAccessHandler(
        new Request("https://corkfolk.test/api/early-access", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: "not-an-email",
            audience: "A team or company",
          }),
        }),
        ctx
      );
      expect(badRes.status).toBe(400);

      // Turnstile failure -> 403
      setTurnstileVerifierForTests(async () => false);
      const botRes = await earlyAccessHandler(
        new Request("https://corkfolk.test/api/early-access", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: "real@example.com",
            audience: "A team or company",
          }),
        }),
        ctx
      );
      expect(botRes.status).toBe(403);

      // Rate limit exceeded -> 429
      setTurnstileVerifierForTests(async () => true);
      setRateLimiterForTests(async () => {
        const { ApiError } = await import("../netlify/functions/_lib/http");
        throw new ApiError(429, "RATE_LIMITED", "Too many requests.");
      });
      const rlRes = await earlyAccessHandler(
        new Request("https://corkfolk.test/api/early-access", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: "real2@example.com",
            audience: "A team or company",
          }),
        }),
        ctx
      );
      expect(rlRes.status).toBe(429);
    });
  });

  describe("/api/workspaces RBAC and Free-Tier seat limits", () => {
    const wsId = "40000000-0000-4000-8000-000000000001";

    it("lists, creates, and inspects workspace details with directory members", async () => {
      const listRes = await workspacesHandler(
        new Request("https://corkfolk.test/api/workspaces", {
          headers: { Authorization: "Bearer editor-1|editor@corkfolk.test" },
        }),
        ctx
      );
      expect(listRes.status).toBe(200);
      const listJson = await listRes.json();
      expect(listJson.workspaces).toHaveLength(1);
      expect(listJson.workspaces[0].my_role).toBe("editor");

      const detailRes = await workspacesHandler(
        new Request(`https://corkfolk.test/api/workspaces/${wsId}`, {
          headers: { Authorization: "Bearer editor-1|editor@corkfolk.test" },
        }),
        ctx
      );
      expect(detailRes.status).toBe(200);
      const detailJson = await detailRes.json();
      expect(detailJson.members).toHaveLength(4);
      expect(detailJson.members.map((m: any) => m.email)).toContain("owner@corkfolk.test");

      const createRes = await workspacesHandler(
        new Request("https://corkfolk.test/api/workspaces", {
          method: "POST",
          headers: {
            Authorization: "Bearer editor-1|editor@corkfolk.test",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ name: "Reunion Committee" }),
        }),
        ctx
      );
      expect(createRes.status).toBe(201);
      const createJson = await createRes.json();
      expect(createJson.workspace.my_role).toBe("owner");
      expect(createJson.workspace.plan_key).toBe("free");
    });

    it("enforces member invite, role change, anti-enumeration, and free-tier 5-seat cap", async () => {
      // Editor cannot invite
      const edInvite = await workspacesHandler(
        new Request(`https://corkfolk.test/api/workspaces/${wsId}/members`, {
          method: "POST",
          headers: {
            Authorization: "Bearer editor-1|editor@corkfolk.test",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ email: "invitee@corkfolk.test", role: "viewer" }),
        }),
        ctx
      );
      expect(edInvite.status).toBe(403);

      // Admin cannot invite another admin
      const adminInviteAdmin = await workspacesHandler(
        new Request(`https://corkfolk.test/api/workspaces/${wsId}/members`, {
          method: "POST",
          headers: {
            Authorization: "Bearer admin-1|admin@corkfolk.test",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ email: "invitee@corkfolk.test", role: "admin" }),
        }),
        ctx
      );
      expect(adminInviteAdmin.status).toBe(403);

      // Anti-enumeration: missing vs banned return identical 400
      const missingRes = await workspacesHandler(
        new Request(`https://corkfolk.test/api/workspaces/${wsId}/members`, {
          method: "POST",
          headers: {
            Authorization: "Bearer admin-1|admin@corkfolk.test",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ email: "nobody@corkfolk.test", role: "viewer" }),
        }),
        ctx
      );
      const bannedRes = await workspacesHandler(
        new Request(`https://corkfolk.test/api/workspaces/${wsId}/members`, {
          method: "POST",
          headers: {
            Authorization: "Bearer admin-1|admin@corkfolk.test",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ email: "banned@corkfolk.test", role: "viewer" }),
        }),
        ctx
      );
      expect(missingRes.status).toBe(400);
      expect(bannedRes.status).toBe(400);
      expect(await missingRes.json()).toEqual(await bannedRes.json());

      // Admin adds 5th seat (4 -> 5 of 5) -> 201
      const add5 = await workspacesHandler(
        new Request(`https://corkfolk.test/api/workspaces/${wsId}/members`, {
          method: "POST",
          headers: {
            Authorization: "Bearer admin-1|admin@corkfolk.test",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ email: "invitee@corkfolk.test", role: "viewer" }),
        }),
        ctx
      );
      expect(add5.status).toBe(201);

      // 6th seat blocked with 403 QUOTA_EXCEEDED
      const add6 = await workspacesHandler(
        new Request(`https://corkfolk.test/api/workspaces/${wsId}/members`, {
          method: "POST",
          headers: {
            Authorization: "Bearer owner-1|owner@corkfolk.test",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ email: "invitee2@corkfolk.test", role: "viewer" }),
        }),
        ctx
      );
      expect(add6.status).toBe(403);
      const add6Json = await add6.json();
      expect(add6Json.error.code).toBe("QUOTA_EXCEEDED");

      // Admin can promote contributor to editor, but NOT to admin
      const promoteOk = await workspacesHandler(
        new Request(`https://corkfolk.test/api/workspaces/${wsId}/members/contrib-1`, {
          method: "PATCH",
          headers: {
            Authorization: "Bearer admin-1|admin@corkfolk.test",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ role: "editor" }),
        }),
        ctx
      );
      expect(promoteOk.status).toBe(200);

      const promoteForbidden = await workspacesHandler(
        new Request(`https://corkfolk.test/api/workspaces/${wsId}/members/contrib-1`, {
          method: "PATCH",
          headers: {
            Authorization: "Bearer admin-1|admin@corkfolk.test",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ role: "admin" }),
        }),
        ctx
      );
      expect(promoteForbidden.status).toBe(403);

      // Owner transfers ownership to admin-1; non-owner cannot transfer
      const nonOwnerTransfer = await workspacesHandler(
        new Request(`https://corkfolk.test/api/workspaces/${wsId}/transfer`, {
          method: "POST",
          headers: {
            Authorization: "Bearer admin-1|admin@corkfolk.test",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ targetUserId: "editor-1" }),
        }),
        ctx
      );
      expect(nonOwnerTransfer.status).toBe(403);

      const ownerTransfer = await workspacesHandler(
        new Request(`https://corkfolk.test/api/workspaces/${wsId}/transfer`, {
          method: "POST",
          headers: {
            Authorization: "Bearer owner-1|owner@corkfolk.test",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ targetUserId: "admin-1" }),
        }),
        ctx
      );
      expect(ownerTransfer.status).toBe(200);
      expect(state.transferCalls).toEqual([
        { workspaceId: wsId, newOwnerId: "admin-1" },
      ]);
    });
  });

  describe("Non-owner editor/guest RLS lookups in admin-stories.ts and media-finalize.ts", () => {
    it("allows a non-owner editor to load admin-stories (owner plan quota + members + alerts)", async () => {
      const res = await adminStoriesHandler(
        new Request("https://corkfolk.test/api/boards/ws-board/admin/stories", {
          headers: { Authorization: "Bearer editor-1|editor@corkfolk.test" },
        }),
        ctx
      );
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.board.currentUserRole).toBe("editor");
      expect(json.quota.stories.limit).toBe(25);
      expect(json.members.map((m: any) => m.email)).toContain("owner@corkfolk.test");
      expect(json.alerts).toHaveLength(1);
    });

    it("allows both a non-owner editor and an invite-link guest to finalize media under strict RLS", async () => {
      const jpegBuf = await sharp({
        create: {
          width: 100,
          height: 80,
          channels: 3,
          background: { r: 42, g: 167, b: 176 },
        },
      })
        .jpeg()
        .toBuffer();

      const boardId = "10000000-0000-4000-8000-000000000001";
      const editorMediaId = "20000000-0000-4000-8000-000000000001";
      const guestMediaId = "20000000-0000-4000-8000-000000000002";

      const objects = new Map<string, Buffer>([
        [`raw/${boardId}/${editorMediaId}`, jpegBuf],
        [`raw/${boardId}/${guestMediaId}`, jpegBuf],
      ]);

      setStorageAdapterForTests({
        async createSignedUploadUrl() {
          return { url: "https://s3.test/put", expiresAt: new Date().toISOString() };
        },
        async getObjectBuffer(key) {
          const buf = objects.get(key);
          if (!buf) throw new Error(`Missing object ${key}`);
          return buf;
        },
        async putPublicObject(key, buf) {
          objects.set(key, buf);
          return `https://cdn.test/${key}`;
        },
        async deleteObjects(keys) {
          for (const k of keys) objects.delete(k);
        },
      });

      const edFin = await mediaFinalizeHandler(
        new Request("https://corkfolk.test/api/media/finalize", {
          method: "POST",
          headers: {
            Authorization: "Bearer editor-1|editor@corkfolk.test",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ mediaId: editorMediaId }),
        }),
        ctx
      );
      expect(edFin.status).toBe(200);

      const guestToken = signMediaFinalizeToken({
        mediaId: guestMediaId,
        boardId,
        inviteId: null,
        exp: Math.floor(Date.now() / 1000) + 300,
      });
      const guestFin = await mediaFinalizeHandler(
        new Request("https://corkfolk.test/api/media/finalize", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mediaId: guestMediaId,
            finalizeToken: guestToken,
          }),
        }),
        ctx
      );
      expect(guestFin.status).toBe(200);
    });
  });
});
