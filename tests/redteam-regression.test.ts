import crypto from "node:crypto";
import path from "node:path";
import type { Context } from "@netlify/functions";
import sharp from "sharp";
import { createServer as createViteServer, type ViteDevServer } from "vite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setJwtVerifierForTests } from "../netlify/functions/_lib/auth";
import { setDbPoolForTests, type DbClient, type DbPoolLike } from "../netlify/functions/_lib/db";
import {
  sha256Hex,
  signMediaFinalizeToken,
  verifyMediaFinalizeToken,
} from "../netlify/functions/_lib/http";
import { setStorageAdapterForTests, type StorageAdapter } from "../netlify/functions/_lib/storage";
import {
  resetRateLimitsForTests,
  setTurnstileVerifierForTests,
} from "../netlify/functions/_lib/turnstile";
import adminStoriesHandler from "../netlify/functions/admin-stories";
import boardsGetHandler from "../netlify/functions/boards-get";
import boardsPatchHandler from "../netlify/functions/boards-patch";
import invitesHandler from "../netlify/functions/invites";
import mediaFinalizeHandler from "../netlify/functions/media-finalize";
import mediaUploadUrlHandler from "../netlify/functions/media-upload-url";
import membersHandler from "../netlify/functions/members";
import storiesDeleteHandler from "../netlify/functions/stories-delete";
import storiesReviewHandler from "../netlify/functions/stories-review";
import storiesSubmitHandler from "../netlify/functions/stories-submit";
import superadminAlertsHandler from "../netlify/functions/superadmin-alerts";
import superadminBoardsHandler from "../netlify/functions/superadmin-boards";
import superadminOverviewHandler from "../netlify/functions/superadmin-overview";
import superadminStoryDeleteHandler from "../netlify/functions/superadmin-story-delete";
import superadminUsersHandler from "../netlify/functions/superadmin-users";

const ctx = {} as Context;
const ROOT_DIR = path.resolve(__dirname, "..");

async function loadPlaywright() {
  return await import("playwright");
}

interface RedTeamState {
  accounts: any[];
  boards: any[];
  board_roles: any[];
  board_members: any[];
  invite_links: any[];
  story_media: any[];
  stories: any[];
  consent_records: any[];
  audit_log: any[];
  platform_alerts: any[];
  platform_audit_log: any[];
  boardQueriesCount: number;
}

const BOARD_A_ID = "10000000-0000-4000-8000-0000000000a1";
const BOARD_B_ID = "10000000-0000-4000-8000-0000000000b1";
const BOARD_PRIVATE_ID = "10000000-0000-4000-8000-0000000000c1";
const BOARD_SUSPENDED_ID = "10000000-0000-4000-8000-0000000000d1";
const BOARD_BANNED_OWNER_ACTIVE_ID = "10000000-0000-4000-8000-0000000000e1";

const INVITE_A_ID = "90000000-0000-4000-8000-0000000000a1";
const MEDIA_A_READY_ID = "20000000-0000-4000-8000-0000000000a1";
const MEDIA_A_USED_ID = "20000000-0000-4000-8000-0000000000a2";
const STORY_A_ID = "30000000-0000-4000-8000-0000000000a1";
const STORY_B_ID = "30000000-0000-4000-8000-0000000000b1";
const ALERT_1_ID = "60000000-0000-4000-8000-000000000001";

function createRedTeamState(): RedTeamState {
  const now = new Date().toISOString();
  return {
    accounts: [
      {
        user_id: "owner-a",
        email: "ownera@corkfolk.test",
        display_name: "Owner A",
        company_name: "Alpha Co",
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
        user_id: "owner-b",
        email: "ownerb@corkfolk.test",
        display_name: "Owner B",
        company_name: "Beta Co",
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
        user_id: "editor-suspended",
        email: "suspended-ed@corkfolk.test",
        display_name: "Suspended Ed",
        company_name: null,
        plan_tier: "free",
        status: "suspended",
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
        user_id: "banned-owner",
        email: "banned-owner@corkfolk.test",
        display_name: "Banned Owner",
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
      {
        user_id: "editor-active-on-banned-board",
        email: "ed-banned-board@corkfolk.test",
        display_name: "Active Editor",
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
        company_name: "Corkfolk HQ",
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
      {
        user_id: "banned-ceo",
        email: "banned-ceo@corkfolk.test",
        display_name: "Banned CEO",
        company_name: null,
        plan_tier: "custom",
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
    boards: [
      {
        id: BOARD_A_ID,
        slug: "board-alpha",
        title: "Board Alpha",
        tagline: "alpha tagline",
        story_noun: "story",
        template_key: "community",
        visibility: "public",
        status: "active",
        allow_indexing: false,
        map_active_label: "Has stories",
        map_inactive_label: "No stories yet",
        contact_email: "alpha-secret@corkfolk.test",
        story_count: 2,
        media_count: 2,
        storage_bytes_used: 24000,
        egress_bytes_month: 0,
        created_by: "owner-a",
        created_at: now,
        updated_at: now,
      },
      {
        id: BOARD_B_ID,
        slug: "board-beta",
        title: "Board Beta",
        tagline: "beta tagline",
        story_noun: "story",
        template_key: "community",
        visibility: "public",
        status: "active",
        allow_indexing: false,
        map_active_label: "Has stories",
        map_inactive_label: "No stories yet",
        contact_email: "beta-secret@corkfolk.test",
        story_count: 1,
        media_count: 0,
        storage_bytes_used: 0,
        egress_bytes_month: 0,
        created_by: "owner-b",
        created_at: now,
        updated_at: now,
      },
      {
        id: BOARD_PRIVATE_ID,
        slug: "secret-private-board",
        title: "Secret Private",
        tagline: "private",
        story_noun: "story",
        template_key: "team",
        visibility: "private",
        status: "active",
        allow_indexing: false,
        map_active_label: "Has stories",
        map_inactive_label: "No stories yet",
        contact_email: null,
        story_count: 0,
        media_count: 0,
        storage_bytes_used: 0,
        egress_bytes_month: 0,
        created_by: "owner-a",
        created_at: now,
        updated_at: now,
      },
      {
        id: BOARD_SUSPENDED_ID,
        slug: "suspended-board",
        title: "Suspended Board",
        tagline: "suspended",
        story_noun: "story",
        template_key: "community",
        visibility: "unlisted",
        status: "suspended",
        allow_indexing: false,
        map_active_label: "Has stories",
        map_inactive_label: "No stories yet",
        contact_email: null,
        story_count: 0,
        media_count: 0,
        storage_bytes_used: 0,
        egress_bytes_month: 0,
        created_by: "owner-a",
        created_at: now,
        updated_at: now,
      },
      {
        id: BOARD_BANNED_OWNER_ACTIVE_ID,
        slug: "banned-owner-active-board",
        title: "Banned Owner Active Board",
        tagline: "banned owner",
        story_noun: "story",
        template_key: "community",
        visibility: "public",
        status: "active",
        allow_indexing: false,
        map_active_label: "Has stories",
        map_inactive_label: "No stories yet",
        contact_email: null,
        story_count: 0,
        media_count: 0,
        storage_bytes_used: 0,
        egress_bytes_month: 0,
        created_by: "banned-owner",
        created_at: now,
        updated_at: now,
      },
    ],
    board_roles: [
      { id: "ra1", board_id: BOARD_A_ID, slug: "member", label: "Member", plural: "Members", form_label: null, icon: "🙂", tone: 0, sort_order: 0 },
      { id: "rb1", board_id: BOARD_B_ID, slug: "member", label: "Member", plural: "Members", form_label: null, icon: "🙂", tone: 0, sort_order: 0 },
      { id: "rc1", board_id: BOARD_PRIVATE_ID, slug: "member", label: "Member", plural: "Members", form_label: null, icon: "🙂", tone: 0, sort_order: 0 },
      { id: "re1", board_id: BOARD_BANNED_OWNER_ACTIVE_ID, slug: "member", label: "Member", plural: "Members", form_label: null, icon: "🙂", tone: 0, sort_order: 0 },
    ],
    board_members: [
      { board_id: BOARD_A_ID, user_id: "owner-a", role: "owner", invited_by: "owner-a", created_at: now },
      { board_id: BOARD_A_ID, user_id: "editor-suspended", role: "editor", invited_by: "owner-a", created_at: now },
      { board_id: BOARD_B_ID, user_id: "owner-b", role: "owner", invited_by: "owner-b", created_at: now },
      { board_id: BOARD_PRIVATE_ID, user_id: "owner-a", role: "owner", invited_by: "owner-a", created_at: now },
      { board_id: BOARD_BANNED_OWNER_ACTIVE_ID, user_id: "banned-owner", role: "owner", invited_by: "banned-owner", created_at: now },
      { board_id: BOARD_BANNED_OWNER_ACTIVE_ID, user_id: "editor-active-on-banned-board", role: "editor", invited_by: "banned-owner", created_at: now },
    ],
    invite_links: [
      {
        id: INVITE_A_ID,
        board_id: BOARD_A_ID,
        label: "Alpha Invite",
        token_hash: sha256Hex("alpha-invite-secret"),
        is_active: true,
        max_submissions: 10,
        submission_count: 0,
        expires_at: null,
        created_by: "owner-a",
        created_at: now,
      },
    ],
    story_media: [
      {
        id: MEDIA_A_READY_ID,
        board_id: BOARD_A_ID,
        raw_key: `raw/${BOARD_A_ID}/${MEDIA_A_READY_ID}`,
        display_key: `public/${BOARD_A_ID}/${MEDIA_A_READY_ID}/display.webp`,
        thumb_key: `public/${BOARD_A_ID}/${MEDIA_A_READY_ID}/thumb.webp`,
        display_url: "https://cdn.corkfolk.test/alpha-ready-display.webp",
        thumb_url: "https://cdn.corkfolk.test/alpha-ready-thumb.webp",
        mime_type: "image/webp",
        byte_size: 20000,
        processed_bytes: 12000,
        width: 800,
        height: 600,
        status: "ready",
        uploaded_by: "owner-a",
        created_at: now,
      },
      {
        id: MEDIA_A_USED_ID,
        board_id: BOARD_A_ID,
        raw_key: `raw/${BOARD_A_ID}/${MEDIA_A_USED_ID}`,
        display_key: `public/${BOARD_A_ID}/${MEDIA_A_USED_ID}/display.webp`,
        thumb_key: `public/${BOARD_A_ID}/${MEDIA_A_USED_ID}/thumb.webp`,
        display_url: "https://cdn.corkfolk.test/alpha-used-display.webp",
        thumb_url: "https://cdn.corkfolk.test/alpha-used-thumb.webp",
        mime_type: "image/webp",
        byte_size: 20000,
        processed_bytes: 12000,
        width: 800,
        height: 600,
        status: "ready",
        uploaded_by: "owner-a",
        created_at: now,
      },
    ],
    stories: [
      {
        id: STORY_A_ID,
        board_id: BOARD_A_ID,
        role_slug: "member",
        status: "published",
        quote: "Alpha published story",
        teaser: "Alpha teaser",
        full_story: "Alpha full story",
        byline: "Ada",
        place_name: "Lisbon",
        country_name: "Portugal",
        country_iso: "PT",
        region: "Europe",
        lat: 38.72,
        lng: -9.13,
        media_id: MEDIA_A_USED_ID,
        external_img: null,
        photo_caption: null,
        youtube_id: null,
        card_shape: "shape-notebook",
        card_tape: "t0",
        card_width: 240,
        invite_link_id: null,
        created_by: "owner-a",
        reviewed_by: "owner-a",
        reviewed_at: now,
        published_at: now,
        created_at: now,
        updated_at: now,
      },
      {
        id: STORY_B_ID,
        board_id: BOARD_B_ID,
        role_slug: "member",
        status: "pending_review",
        quote: "Beta pending story",
        teaser: null,
        full_story: null,
        byline: "Ben",
        place_name: "Tokyo",
        country_name: "Japan",
        country_iso: "JP",
        region: "Asia",
        lat: 35.68,
        lng: 139.69,
        media_id: null,
        external_img: null,
        photo_caption: null,
        youtube_id: null,
        card_shape: "shape-notebook",
        card_tape: "t0",
        card_width: 240,
        invite_link_id: null,
        created_by: "owner-b",
        reviewed_by: null,
        reviewed_at: null,
        published_at: null,
        created_at: now,
        updated_at: now,
      },
    ],
    consent_records: [
      {
        id: "40000000-0000-4000-8000-0000000000a1",
        story_id: STORY_A_ID,
        board_id: BOARD_A_ID,
        subject_name: "Ada Secret",
        contact_email: "ada-secret@corkfolk.test",
        is_minor: false,
        guardian_confirmed: false,
        checklist: { shareStory: true, shareName: true, shareMedia: true, reviewedWording: true, noPrivateDetails: true },
        consent_version: "v1",
        ip_hash: "secret_ip_hash_alpha",
        recorded_by: "owner-a",
        recorded_at: now,
      },
    ],
    audit_log: [],
    platform_alerts: [
      {
        id: ALERT_1_ID,
        scope: "platform",
        board_id: null,
        alert_key: "platform_storage_80",
        severity: "warning",
        message: "Storage at 80%",
        metric_value: 800,
        metric_limit: 1000,
        acknowledged_at: null,
        acknowledged_by: null,
        created_at: now,
      },
    ],
    platform_audit_log: [],
    boardQueriesCount: 0,
  };
}

function createRedTeamMockDb(state: RedTeamState): DbPoolLike {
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
        const now = new Date().toISOString();
        if (!acc) {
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
        return { rows: [{ ...acc }] as T[], rowCount: 1 };
      }

      if (sql.startsWith("SELECT * FROM public.accounts WHERE user_id = $1")) {
        const acc = state.accounts.find((a) => a.user_id === params[0]);
        return { rows: acc ? ([{ ...acc }] as T[]) : [], rowCount: acc ? 1 : 0 };
      }

      if (sql.startsWith("SELECT user_id, email, status FROM public.accounts WHERE user_id = $1")) {
        const acc = state.accounts.find((a) => a.user_id === params[0]);
        return {
          rows: acc ? ([{ user_id: acc.user_id, email: acc.email, status: acc.status }] as T[]) : [],
          rowCount: acc ? 1 : 0,
        };
      }

      if (sql.startsWith("SELECT status FROM public.accounts WHERE user_id = $1")) {
        const acc = state.accounts.find((a) => a.user_id === params[0]);
        return { rows: acc ? ([{ status: acc.status }] as T[]) : [], rowCount: acc ? 1 : 0 };
      }

      if (sql.startsWith("SELECT COUNT(*)::int AS count FROM public.accounts")) {
        return { rows: [{ count: state.accounts.length }] as unknown as T[], rowCount: 1 };
      }

      if (sql.includes("FROM public.accounts a LEFT JOIN (")) {
        return { rows: state.accounts.map((a) => ({ ...a, board_count: 0, story_count: 0, storage_bytes_used: 0 })) as T[], rowCount: state.accounts.length };
      }

      if (sql.includes("FROM public.boards b LEFT JOIN public.board_members bm")) {
        state.boardQueriesCount++;
        const [key, userId] = params as [string, string];
        const bySlug = sql.includes("WHERE b.slug = $1");
        const board = state.boards.find((b) => (bySlug ? b.slug === key : b.id === key));
        if (!board) return { rows: [], rowCount: 0 };
        const member = state.board_members.find(
          (m) => m.board_id === board.id && m.user_id === userId
        );
        const owner = state.accounts.find((a) => a.user_id === board.created_by);
        return {
          rows: [{ ...board, owner_status: owner?.status ?? "active", member_role: member ? member.role : null }] as T[],
          rowCount: 1,
        };
      }

      if (sql.includes("FROM public.boards b JOIN public.accounts a ON a.user_id = b.created_by WHERE b.slug = $1")) {
        state.boardQueriesCount++;
        const board = state.boards.find((b) => b.slug === params[0]);
        if (!board) return { rows: [], rowCount: 0 };
        const owner = state.accounts.find((a) => a.user_id === board.created_by);
        return { rows: [{ ...board, owner_status: owner?.status ?? "active" }] as T[], rowCount: 1 };
      }

      if (sql.includes("FROM public.boards b JOIN public.accounts a ON a.user_id = b.created_by")) {
        return { rows: [] as T[], rowCount: 0 };
      }

      if (sql.includes("FROM public.boards WHERE id = $1")) {
        const board = state.boards.find((b) => b.id === params[0]);
        return { rows: board ? ([{ ...board }] as T[]) : [], rowCount: board ? 1 : 0 };
      }

      if (sql.startsWith("SELECT COUNT(*)::int AS count FROM public.boards WHERE created_by = $1")) {
        const count = state.boards.filter((b) => b.created_by === params[0]).length;
        return { rows: [{ count }] as unknown as T[], rowCount: 1 };
      }

      if (sql.startsWith("SELECT COUNT(*)::int AS boards")) {
        return { rows: [{ boards: state.boards.length, total_storage: 0, total_egress: 0 }] as unknown as T[], rowCount: 1 };
      }

      if (sql.startsWith("SELECT COALESCE(SUM(storage_bytes_used), 0)::bigint AS total_storage")) {
        return { rows: [{ total_storage: 0, total_egress: 0 }] as unknown as T[], rowCount: 1 };
      }

      if (sql.includes("pg_database_size")) {
        return { rows: [{ db_bytes: 1024 }] as unknown as T[], rowCount: 1 };
      }

      if (sql.includes("FROM public.board_roles WHERE board_id = $1 AND slug = $2")) {
        const r = state.board_roles.find((row) => row.board_id === params[0] && row.slug === params[1]);
        return { rows: r ? ([{ slug: r.slug }] as T[]) : [], rowCount: r ? 1 : 0 };
      }

      if (sql.includes("FROM public.board_roles WHERE board_id = $1")) {
        const rows = state.board_roles.filter((r) => r.board_id === params[0]);
        return { rows: rows as T[], rowCount: rows.length };
      }

      if (sql.startsWith("SELECT role FROM public.board_members WHERE board_id = $1 AND user_id = $2")) {
        const m = state.board_members.find((row) => row.board_id === params[0] && row.user_id === params[1]);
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

      if (sql.startsWith("INSERT INTO public.board_members")) {
        const [boardId, userId, role, invitedBy] = params as [string, string, string, string];
        const existing = state.board_members.find((m) => m.board_id === boardId && m.user_id === userId);
        if (existing) {
          existing.role = role || "owner";
        } else {
          state.board_members.push({
            board_id: boardId,
            user_id: userId,
            role: role || "owner",
            invited_by: invitedBy || userId,
            created_at: new Date().toISOString(),
          });
        }
        return { rows: [{ board_id: boardId, user_id: userId, role: role || "owner" }] as T[], rowCount: 1 };
      }

      if (sql.startsWith("UPDATE public.board_members SET role = 'editor'")) {
        const [boardId, newOwnerId] = params as [string, string];
        const ownerCount = state.board_members.filter((m) => m.board_id === boardId && m.role === "owner").length;
        if (ownerCount === 0) {
          throw new Error("trg_board_members_require_owner: 0 owners before demotion");
        }
        for (const m of state.board_members) {
          if (m.board_id === boardId && m.role === "owner" && m.user_id !== newOwnerId) {
            m.role = "editor";
          }
        }
        return { rows: [], rowCount: 1 };
      }

      if (sql.startsWith("UPDATE public.boards SET ") && sql.includes("WHERE id = $1 RETURNING *")) {
        const b = state.boards.find((row) => row.id === params[0]);
        if (!b) return { rows: [], rowCount: 0 };
        const setClause = sql.slice(sql.indexOf("SET ") + 4, sql.indexOf(" WHERE "));
        for (const part of setClause.split(",")) {
          const [col, paramRef] = part.trim().split("=").map((s) => s.trim());
          const idx = Number(paramRef.replace("$", "")) - 1;
          b[col] = params[idx];
        }
        return { rows: [{ ...b }] as T[], rowCount: 1 };
      }

      if (sql.startsWith("UPDATE public.invite_links SET is_active = false WHERE id = $1 AND board_id = $2")) {
        const inv = state.invite_links.find((i) => i.id === params[0] && i.board_id === params[1]);
        if (!inv) return { rows: [], rowCount: 0 };
        inv.is_active = false;
        return { rows: [{ id: inv.id }] as T[], rowCount: 1 };
      }

      if (sql.startsWith("UPDATE public.invite_links SET submission_count = submission_count + 1")) {
        const inv = state.invite_links.find(
          (i) =>
            i.board_id === params[0] &&
            i.token_hash === params[1] &&
            i.is_active &&
            (!i.expires_at || new Date(i.expires_at).getTime() > Date.now()) &&
            (i.max_submissions === null || i.submission_count < i.max_submissions)
        );
        if (!inv) return { rows: [], rowCount: 0 };
        inv.submission_count += 1;
        return { rows: [{ id: inv.id }] as T[], rowCount: 1 };
      }

      if (sql.includes("FROM public.invite_links WHERE board_id = $1 AND token_hash = $2")) {
        const inv = state.invite_links.find((i) => i.board_id === params[0] && i.token_hash === params[1]);
        return { rows: inv ? ([{ ...inv }] as T[]) : [], rowCount: inv ? 1 : 0 };
      }

      if (sql.includes("FROM public.invite_links WHERE id = $1 AND board_id = $2")) {
        const inv = state.invite_links.find((i) => i.id === params[0] && i.board_id === params[1]);
        return { rows: inv ? ([{ ...inv }] as T[]) : [], rowCount: inv ? 1 : 0 };
      }

      if (sql.includes("FROM public.invite_links WHERE board_id = $1")) {
        const rows = state.invite_links.filter((i) => i.board_id === params[0]);
        return { rows: rows as T[], rowCount: rows.length };
      }

      if (sql.includes("FROM public.story_media WHERE board_id = $1 AND status = 'pending'")) {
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
          rows: [{ pending_count: pending.length, pending_bytes: pending.reduce((s, m) => s + Number(m.byte_size || 0), 0) }] as unknown as T[],
          rowCount: 1,
        };
      }

      if (sql.startsWith("INSERT INTO public.story_media")) {
        const m = {
          id: params[0],
          board_id: params[1],
          raw_key: params[2],
          display_key: null,
          thumb_key: null,
          display_url: null,
          thumb_url: null,
          mime_type: params[3],
          byte_size: params[4],
          processed_bytes: null,
          width: null,
          height: null,
          status: "pending",
          uploaded_by: params[5],
          created_at: new Date().toISOString(),
        };
        state.story_media.push(m);
        return { rows: [{ ...m }] as T[], rowCount: 1 };
      }

      if (sql.includes("FROM public.story_media m JOIN public.boards b")) {
        const m = state.story_media.find((row) => row.id === params[0]);
        if (!m) return { rows: [], rowCount: 0 };
        const b = state.boards.find((br) => br.id === m.board_id)!;
        const a = state.accounts.find((acc) => acc.user_id === b.created_by)!;
        return { rows: [{ ...m, board_status: b.status, owner_status: a.status }] as T[], rowCount: 1 };
      }

      if (sql.startsWith("SELECT status FROM public.story_media WHERE id = $1 FOR UPDATE")) {
        const m = state.story_media.find((row) => row.id === params[0]);
        return { rows: m ? ([{ status: m.status }] as T[]) : [], rowCount: m ? 1 : 0 };
      }

      if (sql.startsWith("SELECT id FROM public.story_media WHERE id = $1 AND board_id = $2 AND status = 'ready'")) {
        const m = state.story_media.find((row) => row.id === params[0] && row.board_id === params[1] && row.status === "ready");
        return { rows: m ? ([{ id: m.id }] as T[]) : [], rowCount: m ? 1 : 0 };
      }

      if (sql.includes("FROM public.stories s LEFT JOIN public.story_media sm ON sm.id = s.media_id AND sm.status = 'ready' WHERE s.board_id = $1 AND s.status = 'published'")) {
        const rows = state.stories
          .filter((s) => s.board_id === params[0] && s.status === "published")
          .map((s) => ({ ...s, display_url: null, thumb_url: null }));
        return { rows: rows as T[], rowCount: rows.length };
      }

      if (sql.includes("FROM public.stories s LEFT JOIN public.story_media sm")) {
        const rows = state.stories
          .filter((s) => s.board_id === params[0])
          .map((s) => {
            const cr = state.consent_records.find((c) => c.story_id === s.id);
            return {
              ...s,
              display_url: null,
              thumb_url: null,
              processed_bytes: null,
              consent_id: cr?.id ?? null,
              subject_name: cr?.subject_name ?? null,
              consent_contact_email: cr?.contact_email ?? null,
              is_minor: cr?.is_minor ?? null,
              guardian_confirmed: cr?.guardian_confirmed ?? null,
              checklist: cr?.checklist ?? null,
              consent_version: cr?.consent_version ?? null,
              recorded_by: cr?.recorded_by ?? null,
              recorded_at: cr?.recorded_at ?? null,
            };
          });
        return { rows: rows as T[], rowCount: rows.length };
      }

      if (sql.startsWith("SELECT id FROM public.stories WHERE media_id = $1")) {
        const s = state.stories.find((row) => row.media_id === params[0]);
        return { rows: s ? ([{ id: s.id }] as T[]) : [], rowCount: s ? 1 : 0 };
      }

      if (sql.includes("FROM public.stories WHERE id = $1")) {
        const s = state.stories.find((row) => row.id === params[0]);
        return { rows: s ? ([{ ...s }] as T[]) : [], rowCount: s ? 1 : 0 };
      }

      if (sql.startsWith("SELECT COUNT(*)::int AS stories")) {
        return { rows: [{ stories: state.stories.length, pending_stories: 0 }] as unknown as T[], rowCount: 1 };
      }

      if (sql.startsWith("UPDATE public.platform_alerts SET acknowledged_at = now()")) {
        const al = state.platform_alerts.find((a) => a.id === params[0]);
        if (!al) return { rows: [], rowCount: 0 };
        al.acknowledged_at = new Date().toISOString();
        al.acknowledged_by = params[1];
        return { rows: [{ ...al }] as T[], rowCount: 1 };
      }

      if (sql.includes("FROM public.platform_alerts WHERE board_id = $1 AND acknowledged_at IS NULL")) {
        return { rows: [] as T[], rowCount: 0 };
      }

      if (sql.includes("FROM public.platform_alerts WHERE scope = $1")) {
        return { rows: [] as T[], rowCount: 0 };
      }

      if (sql.includes("FROM public.platform_alerts a LEFT JOIN public.boards b")) {
        return { rows: state.platform_alerts as T[], rowCount: state.platform_alerts.length };
      }

      if (sql.includes("FROM public.platform_audit_log")) {
        return { rows: state.platform_audit_log as T[], rowCount: state.platform_audit_log.length };
      }

      if (sql.startsWith("INSERT INTO public.platform_audit_log")) {
        state.platform_audit_log.push({
          id: crypto.randomUUID(),
          actor_user_id: params[0],
          actor_email: params[1],
          action: params[2],
          target_type: params[3],
          target_id: params[4],
          meta: JSON.parse(String(params[5] ?? "{}")),
          created_at: new Date().toISOString(),
        });
        return { rows: [], rowCount: 1 };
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

      throw new Error(`Unhandled redteam mock SQL: ${sql}`);
    },
  };

  return {
    async connect() {
      return client;
    },
  };
}

let state: RedTeamState;
let objects: Map<string, Buffer>;
let deletedKeys: string[];
let origNodeEnv: string | undefined;
let origContext: string | undefined;
let origIpSalt: string | undefined;
let origMediaSecret: string | undefined;
let origSuperadminUserIds: string | undefined;

beforeEach(() => {
  origNodeEnv = process.env.NODE_ENV;
  origContext = process.env.CONTEXT;
  origIpSalt = process.env.IP_HASH_SALT;
  origMediaSecret = process.env.MEDIA_TOKEN_SECRET;
  origSuperadminUserIds = process.env.SUPERADMIN_USER_IDS;

  process.env.SUPERADMIN_USER_IDS = "ceo,ceo-1";
  process.env.IP_HASH_SALT = "test-salt-value-at-least-32-chars-long";
  process.env.MEDIA_TOKEN_SECRET = "media-secret-value-at-least-32-chars";

  state = createRedTeamState();
  objects = new Map<string, Buffer>();
  deletedKeys = [];

  resetRateLimitsForTests();
  setDbPoolForTests(createRedTeamMockDb(state));
  setTurnstileVerifierForTests(async () => true);
  setStorageAdapterForTests({
    async createSignedUploadUrl(key) {
      return { url: `https://storage.test/${key}`, expiresAt: new Date(Date.now() + 300_000).toISOString() };
    },
    async getObjectBuffer(key) {
      const buf = objects.get(key);
      if (!buf) throw new Error(`Missing object ${key}`);
      return buf;
    },
    async putPublicObject(key, body) {
      objects.set(key, body);
      return `https://cdn.test/${key}`;
    },
    async deleteObjects(keys) {
      for (const k of keys) {
        deletedKeys.push(k);
        objects.delete(k);
      }
    },
  });
  setJwtVerifierForTests(async (token) => {
    const [sub, email] = token.split("|");
    return { sub, email, name: sub };
  });
});

afterEach(() => {
  process.env.NODE_ENV = origNodeEnv;
  process.env.CONTEXT = origContext;
  process.env.IP_HASH_SALT = origIpSalt;
  process.env.MEDIA_TOKEN_SECRET = origMediaSecret;
  process.env.SUPERADMIN_USER_IDS = origSuperadminUserIds;

  setJwtVerifierForTests(null);
  setDbPoolForTests(null);
  setStorageAdapterForTests(null);
  setTurnstileVerifierForTests(null);
});

describe("Red-Team Security Probes: Cross-Board IDOR, Super Admin, & Media", () => {
  it("blocks cross-board IDORs on stories-review, stories-delete, invites, and stories-submit mediaId", async () => {
    // Owner B tries to review Story A (belongs to Board A)
    const rev = await storiesReviewHandler(
      new Request(`https://corkfolk.test/api/stories/${STORY_A_ID}/review`, {
        method: "POST",
        headers: {
          Authorization: "Bearer owner-b|ownerb@corkfolk.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ action: "reject" }),
      }),
      ctx
    );
    expect(rev.status).toBe(403);

    // Owner B tries to delete Story A
    const del = await storiesDeleteHandler(
      new Request(`https://corkfolk.test/api/stories/${STORY_A_ID}`, {
        method: "DELETE",
        headers: { Authorization: "Bearer owner-b|ownerb@corkfolk.test" },
      }),
      ctx
    );
    expect(del.status).toBe(403);

    // Owner B tries to deactivate Invite A via Board B slug
    const invDel = await invitesHandler(
      new Request(`https://corkfolk.test/api/boards/board-beta/invites/${INVITE_A_ID}`, {
        method: "DELETE",
        headers: { Authorization: "Bearer owner-b|ownerb@corkfolk.test" },
      }),
      ctx
    );
    expect(invDel.status).toBe(404);
    expect(state.invite_links[0].is_active).toBe(true);

    // Owner B tries to attach Board A's ready mediaId to a story on Board B
    const subCrossMedia = await storiesSubmitHandler(
      new Request("https://corkfolk.test/api/boards/board-beta/stories", {
        method: "POST",
        headers: {
          Authorization: "Bearer owner-b|ownerb@corkfolk.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          roleSlug: "member",
          quote: "Cross-board media hijack attempt",
          byline: "Owner B",
          placeName: "Tokyo",
          region: "Asia",
          mediaId: MEDIA_A_READY_ID,
          consent: {
            shareStory: true,
            shareName: true,
            shareMedia: true,
            reviewedWording: true,
            noPrivateDetails: true, personConsentStatus: "yes",
          },
        }),
      }),
      ctx
    );
    expect(subCrossMedia.status).toBe(400);

    // Owner A tries to reuse MEDIA_A_USED_ID already attached to STORY_A_ID
    const subReuse = await storiesSubmitHandler(
      new Request("https://corkfolk.test/api/boards/board-alpha/stories", {
        method: "POST",
        headers: {
          Authorization: "Bearer owner-a|ownera@corkfolk.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          roleSlug: "member",
          quote: "Reuse mediaId attempt",
          byline: "Owner A",
          placeName: "Lisbon",
          region: "Europe",
          mediaId: MEDIA_A_USED_ID,
          consent: {
            shareStory: true,
            shareName: true,
            shareMedia: true,
            reviewedWording: true,
            noPrivateDetails: true, personConsentStatus: "yes",
          },
        }),
      }),
      ctx
    );
    expect(subReuse.status).toBe(409);
  });

  it("blocks suspended board editors across admin, review, delete, invites, and upload endpoints", async () => {
    const auth = { Authorization: "Bearer editor-suspended|suspended-ed@corkfolk.test" };

    const adminRes = await adminStoriesHandler(
      new Request("https://corkfolk.test/api/boards/board-alpha/admin/stories", { headers: auth }),
      ctx
    );
    expect(adminRes.status).toBe(403);

    const revRes = await storiesReviewHandler(
      new Request(`https://corkfolk.test/api/stories/${STORY_A_ID}/review`, {
        method: "POST",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "archive" }),
      }),
      ctx
    );
    expect(revRes.status).toBe(403);

    const upRes = await mediaUploadUrlHandler(
      new Request("https://corkfolk.test/api/media/upload-url", {
        method: "POST",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({ boardSlug: "board-alpha", mimeType: "image/jpeg", byteSize: 1024 }),
      }),
      ctx
    );
    expect(upRes.status).toBe(403);

    const patchRes = await boardsPatchHandler(
      new Request("https://corkfolk.test/api/boards/board-alpha", {
        method: "PATCH",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Hijacked" }),
      }),
      ctx
    );
    expect(patchRes.status).toBe(403);

    const memRes = await membersHandler(
      new Request("https://corkfolk.test/api/boards/board-alpha/members", { headers: auth }),
      ctx
    );
    expect(memRes.status).toBe(403);
  });

  it("enforces exact SUPERADMIN_USER_IDS matching (no email fallback or prefix spoofing), blocks banned superadmins, and logs all superadmin mutations", async () => {
    process.env.SUPERADMIN_USER_IDS = "ceo-1, second";
    process.env.SUPERADMIN_EMAILS = "attacker@corkfolk.test";

    // Email-only allowlist or substring/prefix spoofing attempts must be rejected
    for (const [spoofedSub, spoofedEmail] of [
      ["attacker", "attacker@corkfolk.test"],
      ["ceo-1-evil", "ceo@corkfolk.test"],
      ["evil-ceo-1", "ceo@corkfolk.test"],
      ["ceo", "ceo@corkfolk.test"],
    ]) {
      const res = await superadminOverviewHandler(
        new Request("https://corkfolk.test/api/superadmin/overview", {
          headers: { Authorization: `Bearer ${spoofedSub}|${spoofedEmail}` },
        }),
        ctx
      );
      expect([401, 403]).toContain(res.status);
    }

    // Banned superadmin must be blocked even if in SUPERADMIN_USER_IDS
    process.env.SUPERADMIN_USER_IDS = "ceo-1, banned-ceo";
    const bannedRes = await superadminOverviewHandler(
      new Request("https://corkfolk.test/api/superadmin/overview", {
        headers: { Authorization: "Bearer banned-ceo|banned-ceo@corkfolk.test" },
      }),
      ctx
    );
    expect(bannedRes.status).toBe(403);

    // Exact sub match succeeds
    const okRes = await superadminOverviewHandler(
      new Request("https://corkfolk.test/api/superadmin/overview", {
        headers: { Authorization: "Bearer ceo-1|CEO@CORKFOLK.TEST" },
      }),
      ctx
    );
    expect(okRes.status).toBe(200);

    // Superadmin board owner transfer preserves trg_board_members_require_owner order and writes audit log
    const transferRes = await superadminBoardsHandler(
      new Request(`https://corkfolk.test/api/superadmin/boards/${BOARD_A_ID}`, {
        method: "PATCH",
        headers: {
          Authorization: "Bearer ceo-1|ceo@corkfolk.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ownerUserId: "owner-b", confirm: true, reason: "Redteam ownership transfer" }),
      }),
      ctx
    );
    expect(transferRes.status).toBe(200);
    expect(state.platform_audit_log.some((l) => l.action === "board.transfer_owner")).toBe(true);

    // Superadmin alert ack writes platform_audit_log
    const ackRes = await superadminAlertsHandler(
      new Request(`https://corkfolk.test/api/superadmin/alerts/${ALERT_1_ID}/ack`, {
        method: "POST",
        headers: { Authorization: "Bearer ceo-1|ceo@corkfolk.test" },
      }),
      ctx
    );
    expect(ackRes.status).toBe(200);
    expect(state.platform_audit_log.some((l) => l.action === "alert.acknowledge")).toBe(true);

    // SQLi payload in ?q= is safely parameterized (no crash)
    const sqliUsers = await superadminUsersHandler(
      new Request("https://corkfolk.test/api/superadmin/users?q=' OR 1=1 --", {
        headers: { Authorization: "Bearer ceo-1|ceo@corkfolk.test" },
      }),
      ctx
    );
    expect(sqliUsers.status).toBe(200);
  });

  it("blocks JPEG+HTML polyglot buffers and cross-media finalizeToken replay", async () => {
    const up = await mediaUploadUrlHandler(
      new Request("https://corkfolk.test/api/media/upload-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          boardSlug: "board-alpha",
          mimeType: "image/jpeg",
          byteSize: 512,
          inviteToken: "alpha-invite-secret",
          turnstileToken: "pass",
        }),
      }),
      ctx
    );
    expect(up.status).toBe(201);
    const { mediaId, finalizeToken } = await up.json();
    const rawKey = `raw/${BOARD_A_ID}/${mediaId}`;

    // Polyglot: valid JPEG magic bytes followed by HTML/script payload
    const polyglot = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      Buffer.from("<script>alert(1)</script>"),
    ]);
    objects.set(rawKey, polyglot);

    const finPoly = await mediaFinalizeHandler(
      new Request("https://corkfolk.test/api/media/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mediaId, finalizeToken }),
      }),
      ctx
    );
    expect(finPoly.status).toBe(400);
    expect(objects.has(rawKey)).toBe(false);
    expect(deletedKeys).toContain(rawKey);

    // Replay finalizeToken issued for mediaId against a different pending media item
    const up2 = await mediaUploadUrlHandler(
      new Request("https://corkfolk.test/api/media/upload-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          boardSlug: "board-alpha",
          mimeType: "image/png",
          byteSize: 512,
          inviteToken: "alpha-invite-secret",
          turnstileToken: "pass",
        }),
      }),
      ctx
    );
    const { mediaId: mediaId2 } = await up2.json();
    const pngBuf = await sharp({
      create: { width: 50, height: 50, channels: 3, background: { r: 10, g: 20, b: 30 } },
    })
      .png()
      .toBuffer();
    objects.set(`raw/${BOARD_A_ID}/${mediaId2}`, pngBuf);

    const replayRes = await mediaFinalizeHandler(
      new Request("https://corkfolk.test/api/media/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mediaId: mediaId2, finalizeToken }),
      }),
      ctx
    );
    expect(replayRes.status).toBe(403);
  });
});

describe("Regression tests for discovered security & boundary bugs", () => {
  it("[BUG-1] stories-submit.ts must reject unauthenticated requests without inviteToken BEFORE querying boards (no private/unlisted/suspended slug enumeration)", async () => {
    const payload = {
      roleSlug: "member",
      quote: "Probe",
      byline: "Probe",
      placeName: "Probe",
      region: "Europe",
      consent: {
        shareStory: true,
        shareName: true,
        shareMedia: true,
        reviewedWording: true,
        noPrivateDetails: true, personConsentStatus: "yes",
      },
    };

    state.boardQueriesCount = 0;
    const nonexistent = await storiesSubmitHandler(
      new Request("https://corkfolk.test/api/boards/does-not-exist-xyz/stories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
      ctx
    );
    const suspended = await storiesSubmitHandler(
      new Request("https://corkfolk.test/api/boards/suspended-board/stories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
      ctx
    );
    const privateBoard = await storiesSubmitHandler(
      new Request("https://corkfolk.test/api/boards/secret-private-board/stories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
      ctx
    );

    // All three must return uniform 401 without querying public.boards
    expect(nonexistent.status).toBe(401);
    expect(suspended.status).toBe(401);
    expect(privateBoard.status).toBe(401);
    expect(state.boardQueriesCount).toBe(0);
  });

  it("[BUG-3] getMediaTokenSecret() in _lib/http.ts must fail closed in production when MEDIA_TOKEN_SECRET and IP_HASH_SALT are unset or set to the .env.example placeholder", () => {
    process.env.NODE_ENV = "production";
    delete process.env.CORKFOLK_DEV;
    delete process.env.MEDIA_TOKEN_SECRET;
    process.env.IP_HASH_SALT = "change-me-to-a-random-32-char-secret";

    expect(() =>
      signMediaFinalizeToken({
        mediaId: MEDIA_A_READY_ID,
        boardId: BOARD_A_ID,
        inviteId: null,
        exp: Math.floor(Date.now() / 1000) + 300,
      })
    ).toThrow();

    // Even if someone passes a token signed with the explicit dev-salt fallback, verifyMediaFinalizeToken must fail closed when CORKFOLK_DEV is off
    process.env.CORKFOLK_DEV = "1";
    const forgedWithPlaceholder = signMediaFinalizeToken({
      mediaId: MEDIA_A_READY_ID,
      boardId: BOARD_A_ID,
      inviteId: null,
      exp: Math.floor(Date.now() / 1000) + 300,
    });

    delete process.env.CORKFOLK_DEV;
    process.env.NODE_ENV = "production";
    expect(() => verifyMediaFinalizeToken(forgedWithPlaceholder)).toThrow();
  });

  it("[BUG-4] boards-get.ts must not crash with 500 when a published story uses Object.prototype keys like countryName='constructor' or 'toString'", async () => {
    state.stories.push({
      id: "30000000-0000-4000-8000-000000000099",
      board_id: BOARD_A_ID,
      role_slug: "member",
      status: "published",
      quote: "Prototype key test",
      teaser: null,
      full_story: null,
      byline: "Tester",
      place_name: "toString",
      country_name: "constructor",
      country_iso: null,
      region: "Europe",
      lat: null,
      lng: null,
      media_id: null,
      external_img: null,
      photo_caption: null,
      youtube_id: null,
      card_shape: "shape-notebook",
      card_tape: "t0",
      card_width: 240,
      invite_link_id: null,
      created_by: "owner-a",
      reviewed_by: "owner-a",
      reviewed_at: new Date().toISOString(),
      published_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    const res = await boardsGetHandler(
      new Request("https://corkfolk.test/api/boards/board-alpha"),
      ctx
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.program.constructor.stories).toHaveLength(1);
  });

  it("[BUG-5] requireBoardRole must block board editors when the board owner account is banned even if boards.status is still 'active'", async () => {
    const res = await adminStoriesHandler(
      new Request("https://corkfolk.test/api/boards/banned-owner-active-board/admin/stories", {
        headers: { Authorization: "Bearer editor-active-on-banned-board|ed-banned-board@corkfolk.test" },
      }),
      ctx
    );
    expect(res.status).toBe(403);
  });

  it("[BUG-6] media-upload-url.ts must allow authenticated non-members with a valid inviteToken (matching submit.js + stories-submit.ts)", async () => {
    const res = await mediaUploadUrlHandler(
      new Request("https://corkfolk.test/api/media/upload-url", {
        method: "POST",
        headers: {
          Authorization: "Bearer owner-b|ownerb@corkfolk.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          boardSlug: "board-alpha",
          mimeType: "image/jpeg",
          byteSize: 1024,
          inviteToken: "alpha-invite-secret",
          turnstileToken: "pass",
        }),
      }),
      ctx
    );
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.mediaId).toBeTruthy();
    expect(data.finalizeToken).toContain(".");
    const tokenPayload = verifyMediaFinalizeToken(data.finalizeToken);
    expect(tokenPayload.inviteId).toBe(INVITE_A_ID);
  });

  describe("Frontend XSS & Open-Redirect Red-Team (real Chromium via Vite src/)", () => {
    let vite: ViteDevServer;
    let baseUrl: string;
    let browser: any;

    beforeAll(async () => {
      vite = await createViteServer({
        root: ROOT_DIR,
        logLevel: "silent",
        server: { host: "127.0.0.1", port: 0, strictPort: false },
      });
      await vite.listen();
      const addr = vite.httpServer?.address();
      if (!addr || typeof addr === "string") throw new Error("Vite server failed to bind");
      baseUrl = `http://127.0.0.1:${addr.port}`;
      const { chromium } = await loadPlaywright();
      browser = await chromium.launch({ headless: true });
    });

    afterAll(async () => {
      if (browser) await browser.close();
      if (vite) await vite.close();
    });

    it("[BUG-2] admin.html / src/pages/admin.js must escape consent.consentVersion (blocks stored XSS via consentVersion)", async () => {
      const context = await browser.newContext();
      await context.addInitScript(() => {
        localStorage.setItem(
          "corkfolk.auth.session",
          JSON.stringify({
            access_token: "mock.jwt.token",
            expires_at: Math.floor(Date.now() / 1000) + 3600,
            user: { id: "owner-a", email: "ownera@corkfolk.test", name: "Owner A" },
          })
        );
      });

      const page = await context.newPage();
      await page.route("https://fonts.googleapis.com/**", (route: any) => route.abort());
      await page.route("https://fonts.gstatic.com/**", (route: any) => route.abort());
      await page.route("**/api/boards/board-alpha/admin/stories", async (route: any) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            board: {
              id: BOARD_A_ID,
              slug: "board-alpha",
              title: "Board Alpha",
              tagline: "alpha",
              storyNoun: "story",
              visibility: "public",
              status: "active",
              roles: [{ id: "member", slug: "member", label: "Member", plural: "Members", icon: "🙂", tone: 0 }],
            },
            roles: [{ id: "member", slug: "member", label: "Member", plural: "Members", icon: "🙂", tone: 0 }],
            members: [{ userId: "owner-a", email: "ownera@corkfolk.test", role: "owner" }],
            stories: [
              {
                id: STORY_A_ID,
                boardId: BOARD_A_ID,
                roleSlug: "member",
                status: "pending_review",
                quote: "Hello",
                byline: "Attacker",
                placeName: "Lisbon",
                region: "Europe",
                cardShape: "shape-notebook",
                cardTape: "t0",
                cardWidth: 240,
                consent: {
                  id: "c1",
                  consentVersion: '<img src=x onerror="window.__xss=1">',
                  subjectName: "Sub",
                  contactEmail: "a@b.test",
                  isMinor: false,
                  guardianConfirmed: false,
                  checklist: { shareStory: true },
                },
              },
            ],
            invites: [],
            quota: {
              stories: { used: 1, limit: 25, pct: 4 },
              media: { used: 0, limit: 25, pct: 0 },
              storageBytes: { used: 0, limit: 26214400, pct: 0 },
              editors: { used: 0, limit: 2, pct: 0 },
              warning80: false,
            },
            quotaWarning: false,
            alerts: [],
          }),
        });
      });

      await page.route("**/api/boards/board-alpha/members", async (route: any) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ members: [], editorCount: 0, maxEditors: 2 }),
        });
      });

      await page.goto(`${baseUrl}/admin.html?b=board-alpha`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#storiesList .cf-story-card");
      await page.waitForTimeout(150);

      const xssTriggered = await page.evaluate(() => (window as any).__xss === 1);
      const summaryText = await page.locator("#storyDetail [data-consent-version]").first().textContent();
      await context.close();

      expect(xssTriggered).toBe(false);
      expect(summaryText).toContain('<img src=x onerror="window.__xss=1">');
    }, 15000);

    it("login.html ?next= blocks open-redirect vectors including //evil.com, /\\evil.com, /%09/evil.com, and external URLs", async () => {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.route("https://fonts.googleapis.com/**", (route: any) => route.abort());
      await page.route("https://fonts.gstatic.com/**", (route: any) => route.abort());

      await page.addInitScript(() => {
        localStorage.setItem(
          "corkfolk.auth.session",
          JSON.stringify({
            access_token: "mock.jwt.token",
            expires_at: Math.floor(Date.now() / 1000) + 3600,
            user: { id: "u1", email: "u1@corkfolk.test", name: "U1" },
          })
        );
      });

      for (const badNext of [
        "//evil.com",
        "/\\evil.com",
        "/\t/evil.com",
        "https://evil.com/phish",
        "javascript:alert(1)",
      ]) {
        await page.goto(`${baseUrl}/login.html?next=${encodeURIComponent(badNext)}`, {
          waitUntil: "domcontentloaded",
        });
        await page.waitForSelector("#signedInPanel:not([hidden])");
        const href = await page.locator("#continueLink").getAttribute("href");
        expect(href).toBe("/create.html");
      }

      await context.close();
    }, 15000);
  });
});
