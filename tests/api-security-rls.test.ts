import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Context } from "@netlify/functions";
import { generateKeyPair, jwtVerify, SignJWT } from "jose";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setJwtVerifierForTests } from "../netlify/functions/_lib/auth";
import { setDbPoolForTests, type DbClient, type DbPoolLike } from "../netlify/functions/_lib/db";
import { sha256Hex } from "../netlify/functions/_lib/http";
import { setStorageAdapterForTests, type StorageAdapter } from "../netlify/functions/_lib/storage";
import {
  resetRateLimitsForTests,
  setTurnstileVerifierForTests,
} from "../netlify/functions/_lib/turnstile";
import adminStoriesHandler from "../netlify/functions/admin-stories";
import boardsGetHandler from "../netlify/functions/boards-get";
import invitesHandler from "../netlify/functions/invites";
import storiesSubmitHandler from "../netlify/functions/stories-submit";
import superadminAlertsHandler from "../netlify/functions/superadmin-alerts";
import superadminBoardsHandler from "../netlify/functions/superadmin-boards";
import superadminOverviewHandler from "../netlify/functions/superadmin-overview";
import superadminStoryDeleteHandler from "../netlify/functions/superadmin-story-delete";
import superadminUsersHandler from "../netlify/functions/superadmin-users";

const ctx = {} as Context;

interface MockState {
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
  events: string[];
  queryLog: Array<{ sql: string; params?: unknown[] }>;
}

function createInitialState(): MockState {
  const now = new Date().toISOString();
  const boardPublicId = "10000000-0000-4000-8000-000000000001";
  const boardUnlistedId = "10000000-0000-4000-8000-000000000002";
  const boardPrivateId = "10000000-0000-4000-8000-000000000003";
  const boardSuspendedId = "10000000-0000-4000-8000-000000000004";
  const boardBannedOwnerId = "10000000-0000-4000-8000-000000000005";

  const mediaReadyId = "20000000-0000-4000-8000-000000000001";
  const mediaUsedId = "20000000-0000-4000-8000-000000000002";

  const storyPublishedId = "30000000-0000-4000-8000-000000000001";
  const storyPendingId = "30000000-0000-4000-8000-000000000002";
  const storyDraftId = "30000000-0000-4000-8000-000000000003";
  const storyRejectedId = "30000000-0000-4000-8000-000000000004";
  const storyArchivedId = "30000000-0000-4000-8000-000000000005";
  const storyUnlistedPubId = "30000000-0000-4000-8000-000000000006";

  return {
    accounts: [
      {
        user_id: "owner-1",
        email: "owner@corkfolk.test",
        display_name: "Owner One",
        company_name: "Corkfolk Org",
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
        user_id: "outsider-1",
        email: "outsider@corkfolk.test",
        display_name: "Outsider",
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
        display_name: "CEO Admin",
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
        user_id: "banned-owner",
        email: "banned@corkfolk.test",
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
        user_id: "suspended-admin",
        email: "suspended-ceo@corkfolk.test",
        display_name: "Suspended Admin",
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
    ],
    boards: [
      {
        id: boardPublicId,
        slug: "public-board",
        title: "Public Board",
        tagline: "voices pinned",
        story_noun: "story",
        template_key: "community",
        visibility: "public",
        status: "active",
        allow_indexing: true,
        map_active_label: "Has stories",
        map_inactive_label: "No stories yet",
        contact_email: "secret-board-contact@corkfolk.test",
        story_count: 5,
        media_count: 1,
        storage_bytes_used: 12000,
        egress_bytes_month: 0,
        created_by: "owner-1",
        created_at: now,
        updated_at: now,
      },
      {
        id: boardUnlistedId,
        slug: "unlisted-board",
        title: "Unlisted Board",
        tagline: "unlisted voices",
        story_noun: "story",
        template_key: "community",
        visibility: "unlisted",
        status: "active",
        allow_indexing: false,
        map_active_label: "Has stories",
        map_inactive_label: "No stories yet",
        contact_email: "unlisted-secret@corkfolk.test",
        story_count: 1,
        media_count: 0,
        storage_bytes_used: 0,
        egress_bytes_month: 0,
        created_by: "owner-1",
        created_at: now,
        updated_at: now,
      },
      {
        id: boardPrivateId,
        slug: "private-board",
        title: "Private Board",
        tagline: "members only",
        story_noun: "story",
        template_key: "team",
        visibility: "private",
        status: "active",
        allow_indexing: false,
        map_active_label: "Has stories",
        map_inactive_label: "No stories yet",
        contact_email: "private-secret@corkfolk.test",
        story_count: 0,
        media_count: 0,
        storage_bytes_used: 0,
        egress_bytes_month: 0,
        created_by: "owner-1",
        created_at: now,
        updated_at: now,
      },
      {
        id: boardSuspendedId,
        slug: "suspended-board",
        title: "Suspended Board",
        tagline: "suspended",
        story_noun: "story",
        template_key: "community",
        visibility: "public",
        status: "suspended",
        allow_indexing: false,
        map_active_label: "Has stories",
        map_inactive_label: "No stories yet",
        contact_email: null,
        story_count: 0,
        media_count: 0,
        storage_bytes_used: 0,
        egress_bytes_month: 0,
        created_by: "owner-1",
        created_at: now,
        updated_at: now,
      },
      {
        id: boardBannedOwnerId,
        slug: "banned-owner-board",
        title: "Banned Owner Board",
        tagline: "owner banned",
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
      {
        id: "r1",
        board_id: boardPublicId,
        slug: "member",
        label: "Member",
        plural: "Members",
        form_label: null,
        icon: "🙂",
        tone: 0,
        sort_order: 0,
      },
      {
        id: "r2",
        board_id: boardUnlistedId,
        slug: "member",
        label: "Member",
        plural: "Members",
        form_label: null,
        icon: "🙂",
        tone: 0,
        sort_order: 0,
      },
      {
        id: "r3",
        board_id: boardPrivateId,
        slug: "colleague",
        label: "Colleague",
        plural: "Colleagues",
        form_label: null,
        icon: "💼",
        tone: 0,
        sort_order: 0,
      },
    ],
    board_members: [
      { board_id: boardPublicId, user_id: "owner-1", role: "owner", invited_by: "owner-1", created_at: now },
      { board_id: boardPublicId, user_id: "editor-1", role: "editor", invited_by: "owner-1", created_at: now },
      { board_id: boardUnlistedId, user_id: "owner-1", role: "owner", invited_by: "owner-1", created_at: now },
      { board_id: boardPrivateId, user_id: "owner-1", role: "owner", invited_by: "owner-1", created_at: now },
      { board_id: boardSuspendedId, user_id: "owner-1", role: "owner", invited_by: "owner-1", created_at: now },
      { board_id: boardBannedOwnerId, user_id: "banned-owner", role: "owner", invited_by: "banned-owner", created_at: now },
    ],
    invite_links: [],
    story_media: [
      {
        id: mediaReadyId,
        board_id: boardPublicId,
        raw_key: `raw/${boardPublicId}/${mediaReadyId}`,
        display_key: `public/${boardPublicId}/${mediaReadyId}/display.webp`,
        thumb_key: `public/${boardPublicId}/${mediaReadyId}/thumb.webp`,
        display_url: "https://cdn.corkfolk.test/ready-display.webp",
        thumb_url: "https://cdn.corkfolk.test/ready-thumb.webp",
        mime_type: "image/webp",
        byte_size: 20000,
        processed_bytes: 12000,
        width: 800,
        height: 600,
        status: "ready",
        uploaded_by: "owner-1",
        created_at: now,
      },
      {
        id: mediaUsedId,
        board_id: boardPublicId,
        raw_key: `raw/${boardPublicId}/${mediaUsedId}`,
        display_key: `public/${boardPublicId}/${mediaUsedId}/display.webp`,
        thumb_key: `public/${boardPublicId}/${mediaUsedId}/thumb.webp`,
        display_url: "https://cdn.corkfolk.test/used-display.webp",
        thumb_url: "https://cdn.corkfolk.test/used-thumb.webp",
        mime_type: "image/webp",
        byte_size: 20000,
        processed_bytes: 12000,
        width: 800,
        height: 600,
        status: "ready",
        uploaded_by: "owner-1",
        created_at: now,
      },
    ],
    stories: [
      {
        id: storyPublishedId,
        board_id: boardPublicId,
        role_slug: "member",
        status: "published",
        quote: "Published story visible",
        teaser: "Visible teaser",
        full_story: "Visible full story",
        byline: "Ada",
        place_name: "Lisbon",
        country_name: "Portugal",
        country_iso: "PT",
        region: "Europe",
        lat: 38.72,
        lng: -9.13,
        media_id: mediaUsedId,
        external_img: null,
        photo_caption: null,
        youtube_id: "dQw4w9WgXcQ",
        card_shape: "shape-notebook",
        card_tape: "t0",
        card_width: 240,
        invite_link_id: null,
        created_by: "owner-1",
        reviewed_by: "owner-1",
        reviewed_at: now,
        published_at: now,
        created_at: now,
        updated_at: now,
      },
      {
        id: storyPendingId,
        board_id: boardPublicId,
        role_slug: "member",
        status: "pending_review",
        quote: "SECRET PENDING STORY",
        teaser: null,
        full_story: null,
        byline: "Pending Author",
        place_name: "Oslo",
        country_name: "Norway",
        country_iso: "NO",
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
        created_by: null,
        reviewed_by: null,
        reviewed_at: null,
        published_at: null,
        created_at: now,
        updated_at: now,
      },
      {
        id: storyDraftId,
        board_id: boardPublicId,
        role_slug: "member",
        status: "draft",
        quote: "SECRET DRAFT STORY",
        teaser: null,
        full_story: null,
        byline: "Draft Author",
        place_name: "Rome",
        country_name: "Italy",
        country_iso: "IT",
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
        created_by: "owner-1",
        reviewed_by: null,
        reviewed_at: null,
        published_at: null,
        created_at: now,
        updated_at: now,
      },
      {
        id: storyRejectedId,
        board_id: boardPublicId,
        role_slug: "member",
        status: "rejected",
        quote: "SECRET REJECTED STORY",
        teaser: null,
        full_story: null,
        byline: "Rejected Author",
        place_name: "Madrid",
        country_name: "Spain",
        country_iso: "ES",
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
        created_by: null,
        reviewed_by: "owner-1",
        reviewed_at: now,
        published_at: null,
        created_at: now,
        updated_at: now,
      },
      {
        id: storyArchivedId,
        board_id: boardPublicId,
        role_slug: "member",
        status: "archived",
        quote: "SECRET ARCHIVED STORY",
        teaser: null,
        full_story: null,
        byline: "Archived Author",
        place_name: "Paris",
        country_name: "France",
        country_iso: "FR",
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
        created_by: "owner-1",
        reviewed_by: "owner-1",
        reviewed_at: now,
        published_at: now,
        created_at: now,
        updated_at: now,
      },
      {
        id: storyUnlistedPubId,
        board_id: boardUnlistedId,
        role_slug: "member",
        status: "published",
        quote: "Unlisted published story",
        teaser: null,
        full_story: null,
        byline: "Sam",
        place_name: "Lima",
        country_name: "Peru",
        country_iso: "PE",
        region: "Americas",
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
        created_by: "owner-1",
        reviewed_by: "owner-1",
        reviewed_at: now,
        published_at: now,
        created_at: now,
        updated_at: now,
      },
    ],
    consent_records: [
      {
        id: "40000000-0000-4000-8000-000000000001",
        story_id: storyPublishedId,
        board_id: boardPublicId,
        subject_name: "Private Subject Full Name",
        contact_email: "private-subject@corkfolk.test",
        is_minor: false,
        guardian_confirmed: false,
        checklist: {
          shareStory: true,
          shareName: true,
          shareMedia: true,
          reviewedWording: true,
          noPrivateDetails: true,
        },
        consent_version: "v1",
        ip_hash: "deadbeef_secret_ip_hash_001",
        recorded_by: "owner-1",
        recorded_at: now,
      },
    ],
    audit_log: [
      {
        id: "50000000-0000-4000-8000-000000000001",
        board_id: boardPublicId,
        actor_id: "owner-1",
        action: "board.created",
        target_id: boardPublicId,
        meta: {},
        created_at: now,
      },
    ],
    platform_alerts: [
      {
        id: "60000000-0000-4000-8000-000000000001",
        scope: "board",
        board_id: boardPublicId,
        alert_key: "board_stories_80",
        severity: "warning",
        message: "Board alert secret",
        metric_value: 20,
        metric_limit: 25,
        acknowledged_at: null,
        acknowledged_by: null,
        created_at: now,
      },
    ],
    platform_audit_log: [],
    events: [],
    queryLog: [],
  };
}

function createMockDb(state: MockState): DbPoolLike {
  const client: DbClient & { release(): void } = {
    release() {},
    async query<T extends Record<string, unknown>>(
      text: string,
      params: unknown[] = []
    ): Promise<{ rows: T[]; rowCount: number | null }> {
      const sql = text.replace(/\s+/g, " ").trim();
      state.queryLog.push({ sql, params });

      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") {
        return { rows: [], rowCount: 0 };
      }

      if (sql.startsWith("SET LOCAL ROLE ")) {
        return { rows: [], rowCount: 0 };
      }

      if (sql.startsWith("SELECT set_config('app.current_user_id'")) {
        state.events.push(`db:set_config:${params[0] ?? ""}`);
        return { rows: [], rowCount: 1 };
      }

      // Accounts upsert (syncAndLoadAccount)
      if (sql.startsWith("INSERT INTO public.accounts")) {
        const [userId, email, displayName] = params as [string, string, string | null];
        let acc = state.accounts.find((a) => a.user_id === userId);
        const now = new Date().toISOString();
        if (acc) {
          acc.email = email;
          if (displayName) acc.display_name = displayName;
          acc.last_active_at = now;
        } else {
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
        return { rows: acc ? ([{ user_id: acc.user_id, email: acc.email, status: acc.status }] as T[]) : [], rowCount: acc ? 1 : 0 };
      }

      if (sql.startsWith("SELECT status FROM public.accounts WHERE user_id = $1")) {
        const acc = state.accounts.find((a) => a.user_id === params[0]);
        return { rows: acc ? ([{ status: acc.status }] as T[]) : [], rowCount: acc ? 1 : 0 };
      }

      if (sql.startsWith("SELECT COUNT(*)::int AS count FROM public.accounts")) {
        return { rows: [{ count: state.accounts.length }] as unknown as T[], rowCount: 1 };
      }

      if (sql.includes("FROM public.accounts a LEFT JOIN (")) {
        const rows = state.accounts.map((a) => {
          const owned = state.boards.filter((b) => b.created_by === a.user_id);
          return {
            ...a,
            board_count: owned.length,
            story_count: owned.reduce((sum, b) => sum + Number(b.story_count || 0), 0),
            storage_bytes_used: owned.reduce((sum, b) => sum + Number(b.storage_bytes_used || 0), 0),
          };
        });
        return { rows: rows as T[], rowCount: rows.length };
      }

      if (sql.startsWith("UPDATE public.accounts SET ")) {
        const userId = params[0] as string;
        const acc = state.accounts.find((a) => a.user_id === userId);
        if (!acc) return { rows: [], rowCount: 0 };
        const setClause = sql.slice(sql.indexOf("SET ") + 4, sql.indexOf(" WHERE "));
        for (const part of setClause.split(",")) {
          const [col, paramRef] = part.trim().split("=").map((s) => s.trim());
          const idx = Number(paramRef.replace("$", "")) - 1;
          acc[col] = params[idx];
        }
        acc.updated_at = new Date().toISOString();
        return { rows: [{ ...acc }] as T[], rowCount: 1 };
      }

      // requireBoardRole
      if (sql.includes("FROM public.boards b LEFT JOIN public.board_members bm")) {
        const [key, userId] = params as [string, string];
        const bySlug = sql.includes("WHERE b.slug = $1");
        const board = state.boards.find((b) => (bySlug ? b.slug === key : b.id === key));
        if (!board) return { rows: [], rowCount: 0 };
        const member = state.board_members.find(
          (m) => m.board_id === board.id && m.user_id === userId
        );
        return {
          rows: [{ ...board, member_role: member ? member.role : null }] as T[],
          rowCount: 1,
        };
      }

      // boards-get / stories-submit board lookup
      if (sql.includes("FROM public.boards b JOIN public.accounts a ON a.user_id = b.created_by WHERE b.slug = $1")) {
        const board = state.boards.find((b) => b.slug === params[0]);
        if (!board) return { rows: [], rowCount: 0 };
        const owner = state.accounts.find((a) => a.user_id === board.created_by);
        return {
          rows: [{ ...board, owner_status: owner?.status ?? "active" }] as T[],
          rowCount: 1,
        };
      }

      // superadmin-boards GET
      if (sql.includes("FROM public.boards b JOIN public.accounts a ON a.user_id = b.created_by")) {
        const rows = state.boards.map((b) => {
          const a = state.accounts.find((acc) => acc.user_id === b.created_by)!;
          const editorCount = state.board_members.filter(
            (m) => m.board_id === b.id && m.role === "editor"
          ).length;
          return {
            ...b,
            owner_email: a.email,
            owner_display_name: a.display_name,
            owner_company: a.company_name,
            owner_plan_tier: a.plan_tier,
            owner_status: a.status,
            owner_max_boards: a.max_boards,
            owner_max_stories_per_board: a.max_stories_per_board,
            owner_max_media_per_board: a.max_media_per_board,
            owner_max_storage_bytes: a.max_storage_bytes,
            owner_max_editors_per_board: a.max_editors_per_board,
            editor_count: editorCount,
          };
        });
        return { rows: rows as T[], rowCount: rows.length };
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
        return { rows: [{ db_bytes: 1024 * 1024 }] as unknown as T[], rowCount: 1 };
      }

      if (sql.startsWith("UPDATE public.boards SET status = 'suspended' WHERE created_by = $1")) {
        const affected = state.boards.filter((b) => b.created_by === params[0]);
        affected.forEach((b) => (b.status = "suspended"));
        return { rows: [], rowCount: affected.length };
      }

      if (sql.startsWith("UPDATE public.boards SET story_count = story_count + 1")) {
        const b = state.boards.find((row) => row.id === params[0]);
        if (b) b.story_count = Number(b.story_count || 0) + 1;
        return { rows: [], rowCount: b ? 1 : 0 };
      }

      if (sql.startsWith("UPDATE public.boards SET story_count = GREATEST(0, story_count - 1)")) {
        const b = state.boards.find((row) => row.id === params[0]);
        if (b) {
          b.story_count = Math.max(0, Number(b.story_count || 0) - 1);
          b.media_count = Math.max(0, Number(b.media_count || 0) - Number(params[1] || 0));
          b.storage_bytes_used = Math.max(0, Number(b.storage_bytes_used || 0) - Number(params[2] || 0));
        }
        return { rows: [], rowCount: b ? 1 : 0 };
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
        b.updated_at = new Date().toISOString();
        return { rows: [{ ...b }] as T[], rowCount: 1 };
      }

      if (sql.startsWith("SELECT COUNT(*)::int AS board_count, COALESCE(SUM(story_count)")) {
        const owned = state.boards.filter((b) => b.created_by === params[0]);
        return {
          rows: [
            {
              board_count: owned.length,
              story_count: owned.reduce((s, b) => s + Number(b.story_count || 0), 0),
              storage_bytes_used: owned.reduce((s, b) => s + Number(b.storage_bytes_used || 0), 0),
            },
          ] as unknown as T[],
          rowCount: 1,
        };
      }

      // board_members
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

      if (sql.startsWith("INSERT INTO public.board_members")) {
        const [boardId, userId, invitedBy] = params as [string, string, string];
        const existing = state.board_members.find(
          (m) => m.board_id === boardId && m.user_id === userId
        );
        if (existing) {
          existing.role = "owner";
        } else {
          state.board_members.push({
            board_id: boardId,
            user_id: userId,
            role: "owner",
            invited_by: invitedBy,
            created_at: new Date().toISOString(),
          });
        }
        return { rows: [], rowCount: 1 };
      }

      if (sql.startsWith("UPDATE public.board_members SET role = 'editor' WHERE board_id = $1 AND role = 'owner' AND user_id <> $2")) {
        const [boardId, keepUserId] = params as [string, string];
        const targets = state.board_members.filter(
          (m) => m.board_id === boardId && m.role === "owner" && m.user_id !== keepUserId
        );
        targets.forEach((m) => (m.role = "editor"));
        const remainingOwners = state.board_members.filter(
          (m) => m.board_id === boardId && m.role === "owner"
        ).length;
        if (remainingOwners === 0) {
          const err = new Error("Cannot remove or demote the last owner") as Error & { code: string };
          err.code = "23514";
          throw err;
        }
        return { rows: [], rowCount: targets.length };
      }

      // board_roles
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

      // invite_links
      if (sql.startsWith("INSERT INTO public.invite_links")) {
        const [boardId, label, tokenHash, maxSubs, expiresAt, createdBy] = params as [
          string,
          string,
          string,
          number | null,
          string | null,
          string,
        ];
        const row = {
          id: crypto.randomUUID(),
          board_id: boardId,
          label,
          token_hash: tokenHash,
          is_active: true,
          max_submissions: maxSubs,
          submission_count: 0,
          expires_at: expiresAt,
          created_by: createdBy,
          created_at: new Date().toISOString(),
        };
        state.invite_links.push(row);
        return { rows: [{ ...row }] as T[], rowCount: 1 };
      }

      if (sql.startsWith("UPDATE public.invite_links SET is_active = false")) {
        const [inviteId, boardId] = params as [string, string];
        const inv = state.invite_links.find(
          (i) => i.id === inviteId && i.board_id === boardId
        );
        if (!inv) return { rows: [], rowCount: 0 };
        inv.is_active = false;
        return { rows: [{ id: inv.id }] as T[], rowCount: 1 };
      }

      if (sql.startsWith("UPDATE public.invite_links SET submission_count = submission_count + 1")) {
        const [boardId, tokenHash] = params as [string, string];
        const nowMs = Date.now();
        const inv = state.invite_links.find(
          (i) =>
            i.board_id === boardId &&
            i.token_hash === tokenHash &&
            i.is_active === true &&
            (!i.expires_at || new Date(i.expires_at).getTime() > nowMs) &&
            (i.max_submissions === null || Number(i.submission_count) < Number(i.max_submissions))
        );
        if (!inv) return { rows: [], rowCount: 0 };
        inv.submission_count = Number(inv.submission_count) + 1;
        return { rows: [{ id: inv.id }] as T[], rowCount: 1 };
      }

      if (sql.includes("FROM public.invite_links WHERE board_id = $1")) {
        const rows = state.invite_links
          .filter((i) => i.board_id === params[0])
          .map((i) => ({
            id: i.id,
            board_id: i.board_id,
            label: i.label,
            is_active: i.is_active,
            max_submissions: i.max_submissions,
            submission_count: i.submission_count,
            expires_at: i.expires_at,
            created_by: i.created_by,
            created_at: i.created_at,
          }));
        return { rows: rows as T[], rowCount: rows.length };
      }

      // story_media
      if (sql.startsWith("SELECT id FROM public.story_media WHERE id = $1 AND board_id = $2 AND status = 'ready'")) {
        const m = state.story_media.find(
          (row) => row.id === params[0] && row.board_id === params[1] && row.status === "ready"
        );
        return { rows: m ? ([{ id: m.id }] as T[]) : [], rowCount: m ? 1 : 0 };
      }

      if (sql.includes("FROM public.story_media WHERE id = $1")) {
        const m = state.story_media.find((row) => row.id === params[0]);
        return { rows: m ? ([{ ...m }] as T[]) : [], rowCount: m ? 1 : 0 };
      }

      if (sql.startsWith("UPDATE public.story_media SET status = 'deleted'")) {
        const m = state.story_media.find((row) => row.id === params[0]);
        if (m) m.status = "deleted";
        return { rows: [], rowCount: m ? 1 : 0 };
      }

      // stories
      if (sql.startsWith("SELECT id FROM public.stories WHERE media_id = $1")) {
        const s = state.stories.find((row) => row.media_id === params[0]);
        return { rows: s ? ([{ id: s.id }] as T[]) : [], rowCount: s ? 1 : 0 };
      }

      if (sql.includes("FROM public.stories s LEFT JOIN public.story_media sm") && sql.includes("AND s.status = 'published'")) {
        const rows = state.stories
          .filter((s) => s.board_id === params[0] && s.status === "published")
          .map((s) => {
            const sm = state.story_media.find((m) => m.id === s.media_id && m.status === "ready");
            return {
              ...s,
              display_url: sm?.display_url ?? null,
              thumb_url: sm?.thumb_url ?? null,
            };
          });
        return { rows: rows as T[], rowCount: rows.length };
      }

      if (sql.includes("FROM public.stories s LEFT JOIN public.story_media sm") && sql.includes("LEFT JOIN public.consent_records cr")) {
        const rows = state.stories
          .filter((s) => s.board_id === params[0])
          .map((s) => {
            const sm = state.story_media.find((m) => m.id === s.media_id && m.status === "ready");
            const cr = state.consent_records.find((c) => c.story_id === s.id);
            return {
              ...s,
              display_url: sm?.display_url ?? null,
              thumb_url: sm?.thumb_url ?? null,
              processed_bytes: sm?.processed_bytes ?? null,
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

      if (sql.includes("FROM public.stories WHERE id = $1")) {
        const s = state.stories.find((row) => row.id === params[0]);
        return { rows: s ? ([{ ...s }] as T[]) : [], rowCount: s ? 1 : 0 };
      }

      if (sql.startsWith("INSERT INTO public.stories")) {
        const now = new Date().toISOString();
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
          created_at: now,
          updated_at: now,
        };
        state.stories.push(story);
        return { rows: [{ ...story }] as T[], rowCount: 1 };
      }

      if (sql.startsWith("DELETE FROM public.stories WHERE id = $1")) {
        const idx = state.stories.findIndex((s) => s.id === params[0]);
        if (idx >= 0) state.stories.splice(idx, 1);
        state.consent_records = state.consent_records.filter((c) => c.story_id !== params[0]);
        return { rows: [], rowCount: idx >= 0 ? 1 : 0 };
      }

      // consent_records
      if (sql.startsWith("INSERT INTO public.consent_records")) {
        const rec = {
          id: crypto.randomUUID(),
          story_id: params[0],
          board_id: params[1],
          subject_name: params[2],
          contact_email: params[3],
          is_minor: params[4],
          guardian_confirmed: params[5],
          checklist: JSON.parse(String(params[6])),
          consent_version: params[7],
          ip_hash: params[8],
          recorded_by: params[9],
          recorded_at: new Date().toISOString(),
        };
        state.consent_records.push(rec);
        return { rows: [{ ...rec }] as T[], rowCount: 1 };
      }

      // audit_log
      if (sql.startsWith("INSERT INTO public.audit_log")) {
        state.audit_log.push({
          id: crypto.randomUUID(),
          board_id: params[0],
          actor_id: params[1],
          action: params[2],
          target_id: params[3],
          meta: JSON.parse(String(params[4] ?? "{}")),
          created_at: new Date().toISOString(),
        });
        return { rows: [], rowCount: 1 };
      }

      // platform_alerts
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
        const rows = state.platform_alerts.map((a) => {
          const b = state.boards.find((br) => br.id === a.board_id);
          return { ...a, board_slug: b?.slug ?? null, board_title: b?.title ?? null };
        });
        return { rows: rows as T[], rowCount: rows.length };
      }

      if (sql.startsWith("UPDATE public.platform_alerts SET acknowledged_at = now()")) {
        const [alertId, actorId] = params as [string, string];
        const row = state.platform_alerts.find((a) => a.id === alertId);
        if (!row) return { rows: [], rowCount: 0 };
        row.acknowledged_at = new Date().toISOString();
        row.acknowledged_by = actorId;
        return { rows: [{ ...row }] as T[], rowCount: 1 };
      }

      // platform_audit_log
      if (sql.startsWith("INSERT INTO public.platform_audit_log")) {
        const row = {
          id: crypto.randomUUID(),
          actor_user_id: params[0],
          actor_email: params[1],
          action: params[2],
          target_type: params[3],
          target_id: params[4],
          meta: JSON.parse(String(params[5] ?? "{}")),
          created_at: new Date().toISOString(),
        };
        state.platform_audit_log.push(row);
        return { rows: [{ ...row }] as T[], rowCount: 1 };
      }

      if (sql.includes("FROM public.platform_audit_log")) {
        return { rows: [...state.platform_audit_log] as T[], rowCount: state.platform_audit_log.length };
      }

      if (sql.includes("FROM public.workspaces WHERE owner_user_id") && sql.includes("is_personal")) {
        // No personal workspace in this mock: boards-create falls back to the legacy quota path.
        return { rows: [], rowCount: 0 };
      }

      throw new Error(`Unhandled mock SQL query: ${sql}`);
    },
  };

  return {
    async connect() {
      state.events.push("db:connect");
      return client;
    },
  };
}

let keypair: Awaited<ReturnType<typeof generateKeyPair>>;
let state: MockState;
let deletedStorageKeys: string[];

async function signJwt(sub: string, email: string, name?: string) {
  return new SignJWT({ email, ...(name ? { name } : {}) })
    .setProtectedHeader({ alg: "RS256" })
    .setSubject(sub)
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(keypair.privateKey);
}

beforeAll(async () => {
  keypair = await generateKeyPair("RS256");
});

beforeEach(() => {
  process.env.SUPERADMIN_USER_IDS = "ceo-1,suspended-ceo";
  process.env.IP_HASH_SALT = "test-salt-value-at-least-32-chars-long";
  state = createInitialState();
  deletedStorageKeys = [];
  resetRateLimitsForTests();
  setDbPoolForTests(createMockDb(state));
  setTurnstileVerifierForTests(async () => true);

  const mockStorage: StorageAdapter = {
    async createSignedUploadUrl(key) {
      return { url: `https://storage.test/${key}`, expiresAt: new Date(Date.now() + 300_000).toISOString() };
    },
    async getObjectBuffer() {
      return Buffer.alloc(0);
    },
    async putPublicObject(key) {
      return `https://cdn.test/${key}`;
    },
    async deleteObjects(keys) {
      deletedStorageKeys.push(...keys);
    },
  };
  setStorageAdapterForTests(mockStorage);

  setJwtVerifierForTests(async (token) => {
    state.events.push("jwt:verify");
    const { payload } = await jwtVerify(token, keypair.publicKey);
    return {
      sub: String(payload.sub || ""),
      email: String(payload.email || ""),
      name: typeof payload.name === "string" ? payload.name : null,
    };
  });
});

afterEach(() => {
  setJwtVerifierForTests(null);
  setDbPoolForTests(null);
  setTurnstileVerifierForTests(null);
  setStorageAdapterForTests(null);
});

describe("Public board privacy, visibility & anti-leakage", () => {
  it("unauthenticated GET /api/boards/:slug returns only published stories and never leaks consent_records, contact_email, ip_hash, audit_log, platform_alerts, or non-published statuses", async () => {
    for (const slug of ["public-board", "unlisted-board"]) {
      const res = await boardsGetHandler(
        new Request(`https://corkfolk.test/api/boards/${slug}`),
        ctx
      );
      expect(res.status).toBe(200);
      const text = await res.text();
      const body = JSON.parse(text);

      expect(body.board.slug).toBe(slug);
      expect(body.board).not.toHaveProperty("contact_email");
      expect(body.board).not.toHaveProperty("contactEmail");
      expect(text).not.toContain("secret-board-contact@corkfolk.test");
      expect(text).not.toContain("unlisted-secret@corkfolk.test");
      expect(text).not.toContain("private-subject@corkfolk.test");
      expect(text).not.toContain("Private Subject Full Name");
      expect(text).not.toContain("deadbeef_secret_ip_hash_001");
      expect(text).not.toContain("Board alert secret");
      expect(text).not.toContain("SECRET PENDING STORY");
      expect(text).not.toContain("SECRET DRAFT STORY");
      expect(text).not.toContain("SECRET REJECTED STORY");
      expect(text).not.toContain("SECRET ARCHIVED STORY");

      const allStories = Object.values(body.program).flatMap((g: any) => g.stories);
      expect(allStories).toHaveLength(1);
    }
  });

  it("private board rejects unauthenticated (401) and non-members (403) while allowing board members (200)", async () => {
    const anonRes = await boardsGetHandler(
      new Request("https://corkfolk.test/api/boards/private-board"),
      ctx
    );
    expect(anonRes.status).toBe(401);

    const outsiderJwt = await signJwt("outsider-1", "outsider@corkfolk.test");
    const outsiderRes = await boardsGetHandler(
      new Request("https://corkfolk.test/api/boards/private-board", {
        headers: { Authorization: `Bearer ${outsiderJwt}` },
      }),
      ctx
    );
    expect(outsiderRes.status).toBe(403);

    const ownerJwt = await signJwt("owner-1", "owner@corkfolk.test");
    const ownerRes = await boardsGetHandler(
      new Request("https://corkfolk.test/api/boards/private-board", {
        headers: { Authorization: `Bearer ${ownerJwt}` },
      }),
      ctx
    );
    expect(ownerRes.status).toBe(200);
  });

  it("returns 403 for suspended board and banned-owner board", async () => {
    const suspRes = await boardsGetHandler(
      new Request("https://corkfolk.test/api/boards/suspended-board"),
      ctx
    );
    expect(suspRes.status).toBe(403);

    const bannedRes = await boardsGetHandler(
      new Request("https://corkfolk.test/api/boards/banned-owner-board"),
      ctx
    );
    expect(bannedRes.status).toBe(403);
  });
});

describe("JWT ordering & RLS SQL migration verification", () => {
  it("verifies JWT BEFORE opening DB connection or calling set_config('app.current_user_id', ...)", async () => {
    const jwt = await signJwt("owner-1", "owner@corkfolk.test");
    const res = await boardsGetHandler(
      new Request("https://corkfolk.test/api/boards/private-board", {
        headers: { Authorization: `Bearer ${jwt}` },
      }),
      ctx
    );
    expect(res.status).toBe(200);

    const jwtIdx = state.events.indexOf("jwt:verify");
    const connectIdx = state.events.indexOf("db:connect");
    const setConfigIdx = state.events.indexOf("db:set_config:owner-1");
    expect(jwtIdx).toBeGreaterThanOrEqual(0);
    expect(connectIdx).toBeGreaterThan(jwtIdx);
    expect(setConfigIdx).toBeGreaterThan(connectIdx);

    // Invalid JWT rejects BEFORE acquiring any DB connection
    state.events.length = 0;
    const badRes = await superadminOverviewHandler(
      new Request("https://corkfolk.test/api/superadmin/overview", {
        headers: { Authorization: "Bearer invalid.jwt.token" },
      }),
      ctx
    );
    expect(badRes.status).toBe(401);
    expect(state.events).toEqual(["jwt:verify"]);
  });

  it("0002_rls.sql enables RLS on all 11 tables and leaves platform_alerts & platform_audit_log without public SELECT policies", () => {
    const initSql = fs.readFileSync(
      path.resolve(process.cwd(), "db/migrations/0001_init.sql"),
      "utf8"
    );
    const rlsSql = fs.readFileSync(
      path.resolve(process.cwd(), "db/migrations/0002_rls.sql"),
      "utf8"
    );

    const tables = Array.from(
      initSql.matchAll(/CREATE TABLE public\.([a-z_]+)/g)
    ).map((m) => m[1]);
    expect(tables).toHaveLength(11);

    for (const table of tables) {
      expect(rlsSql).toMatch(
        new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY;`)
      );
    }

    expect(rlsSql).not.toMatch(/CREATE POLICY .* ON public\.platform_alerts/i);
    expect(rlsSql).not.toMatch(/CREATE POLICY .* ON public\.platform_audit_log/i);
    expect(rlsSql).toMatch(/ON public\.consent_records[\s\S]*is_board_member\(board_id\)/i);
    expect(rlsSql).toMatch(/ON public\.invite_links[\s\S]*is_board_member\(board_id\)/i);
  });
});

describe("CEO Super Admin security & audit logging", () => {
  it("rejects unauthenticated (401), non-allowlisted (403), and suspended/banned accounts (403) on /api/superadmin/*", async () => {
    const endpoints = [
      () => superadminOverviewHandler(new Request("https://corkfolk.test/api/superadmin/overview"), ctx),
      () => superadminUsersHandler(new Request("https://corkfolk.test/api/superadmin/users"), ctx),
      () => superadminBoardsHandler(new Request("https://corkfolk.test/api/superadmin/boards"), ctx),
      () =>
        superadminStoryDeleteHandler(
          new Request("https://corkfolk.test/api/superadmin/stories/30000000-0000-4000-8000-000000000001", {
            method: "DELETE",
          }),
          ctx
        ),
      () =>
        superadminAlertsHandler(
          new Request("https://corkfolk.test/api/superadmin/alerts/60000000-0000-4000-8000-000000000001/ack", {
            method: "POST",
          }),
          ctx
        ),
    ];

    for (const call of endpoints) {
      const res = await call();
      expect(res.status).toBe(401);
    }

    const outsiderJwt = await signJwt("outsider-1", "outsider@corkfolk.test");
    const nonAdminRes = await superadminOverviewHandler(
      new Request("https://corkfolk.test/api/superadmin/overview", {
        headers: { Authorization: `Bearer ${outsiderJwt}` },
      }),
      ctx
    );
    expect(nonAdminRes.status).toBe(403);

    const suspendedAdminJwt = await signJwt(
      "suspended-admin",
      "suspended-ceo@corkfolk.test"
    );
    const suspendedRes = await superadminOverviewHandler(
      new Request("https://corkfolk.test/api/superadmin/overview", {
        headers: { Authorization: `Bearer ${suspendedAdminJwt}` },
      }),
      ctx
    );
    expect(suspendedRes.status).toBe(403);

    const bannedJwt = await signJwt("banned-owner", "banned@corkfolk.test");
    const bannedRes = await superadminOverviewHandler(
      new Request("https://corkfolk.test/api/superadmin/overview", {
        headers: { Authorization: `Bearer ${bannedJwt}` },
      }),
      ctx
    );
    expect(bannedRes.status).toBe(403);
  });

  it("records superadmin mutations in platform_audit_log and transfers board owner BEFORE demoting previous owner", async () => {
    const ceoJwt = await signJwt("ceo-1", "ceo@corkfolk.test", "CEO");

    // 1. Transfer ownership of public-board from owner-1 to outsider-1
    const boardId = "10000000-0000-4000-8000-000000000001";
    const transferRes = await superadminBoardsHandler(
      new Request(`https://corkfolk.test/api/superadmin/boards/${boardId}`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${ceoJwt}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ownerUserId: "outsider-1", confirm: true, reason: "Owner handoff" }),
      }),
      ctx
    );
    expect(transferRes.status).toBe(200);
    const transferBody = await transferRes.json();
    expect(transferBody.board.created_by).toBe("outsider-1");

    // Verify INSERT owner occurred BEFORE UPDATE demotion in SQL log
    const insertOwnerIdx = state.queryLog.findIndex((q) =>
      q.sql.startsWith("INSERT INTO public.board_members")
    );
    const demoteOwnerIdx = state.queryLog.findIndex((q) =>
      q.sql.startsWith("UPDATE public.board_members SET role = 'editor'")
    );
    expect(insertOwnerIdx).toBeGreaterThan(-1);
    expect(demoteOwnerIdx).toBeGreaterThan(insertOwnerIdx);

    // 2. Ban user suspends their owned boards and writes platform_audit_log
    const banRes = await superadminUsersHandler(
      new Request("https://corkfolk.test/api/superadmin/users/outsider-1", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${ceoJwt}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ status: "banned", confirm: true, reason: "Abuse policy violation" }),
      }),
      ctx
    );
    expect(banRes.status).toBe(200);
    expect(state.boards.find((b) => b.id === boardId)?.status).toBe("suspended");

    // 3. Acknowledge alert
    const ackRes = await superadminAlertsHandler(
      new Request(
        "https://corkfolk.test/api/superadmin/alerts/60000000-0000-4000-8000-000000000001/ack",
        {
          method: "POST",
          headers: { Authorization: `Bearer ${ceoJwt}` },
        }
      ),
      ctx
    );
    expect(ackRes.status).toBe(200);

    // 4. Emergency story delete + S3 purge
    const delRes = await superadminStoryDeleteHandler(
      new Request(
        "https://corkfolk.test/api/superadmin/stories/30000000-0000-4000-8000-000000000001",
        {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${ceoJwt}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ confirm: true, reason: "Privacy removal request" }),
        }
      ),
      ctx
    );
    expect(delRes.status).toBe(200);
    expect(deletedStorageKeys.length).toBeGreaterThanOrEqual(2);

    expect(state.platform_audit_log.map((l) => l.action)).toEqual([
      "board.transfer_owner",
      "user.ban",
      "alert.acknowledge",
      "story.emergency_delete",
    ]);
  });
});

describe("Invite tokens, Turnstile, admin-stories redaction & mediaId reuse", () => {
  const validConsent = {
    shareStory: true,
    shareName: true,
    shareMedia: true,
    reviewedWording: true,
    noPrivateDetails: true, personConsentStatus: "yes",
    isMinor: false,
    guardianConfirmed: false,
    subjectName: "Private Contributor",
    contactEmail: "contributor@corkfolk.test",
  };

  it("hashes invite tokens with SHA-256, enforces max_submissions replay, expiry, deactivation, Turnstile, and forces pending_review", async () => {
    const ownerJwt = await signJwt("owner-1", "owner@corkfolk.test");

    // Create 1-use invite link
    const invRes = await invitesHandler(
      new Request("https://corkfolk.test/api/boards/public-board/invites", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ownerJwt}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ label: "One-shot invite", maxSubmissions: 1 }),
      }),
      ctx
    );
    expect(invRes.status).toBe(201);
    const invJson = await invRes.json();
    const rawToken: string = invJson.token;
    expect(rawToken.length).toBeGreaterThan(20);
    const storedInvite = state.invite_links.find((i) => i.id === invJson.invite.id);
    expect(storedInvite.token_hash).toBe(sha256Hex(rawToken));
    expect(storedInvite.token_hash).not.toBe(rawToken);

    // Turnstile failure rejected with 403
    setTurnstileVerifierForTests(async () => false);
    const turnstileFail = await storiesSubmitHandler(
      new Request("https://corkfolk.test/api/boards/public-board/stories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roleSlug: "member",
          quote: "Bot attempt",
          byline: "Bot",
          placeName: "Berlin",
          region: "Europe",
          inviteToken: rawToken,
          turnstileToken: "bad",
          consent: validConsent,
        }),
      }),
      ctx
    );
    expect(turnstileFail.status).toBe(403);
    expect(storedInvite.submission_count).toBe(0);

    // Valid invite submission even attempting status='published' is forced to 'pending_review'
    setTurnstileVerifierForTests(async () => true);
    const sub1 = await storiesSubmitHandler(
      new Request("https://corkfolk.test/api/boards/public-board/stories", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": "203.0.113.55",
        },
        body: JSON.stringify({
          roleSlug: "member",
          quote: "First contributor quote",
          byline: "Nina",
          placeName: "Dublin",
          region: "Europe",
          status: "published",
          inviteToken: rawToken,
          turnstileToken: "ok",
          consent: validConsent,
        }),
      }),
      ctx
    );
    expect(sub1.status).toBe(201);
    const sub1Body = await sub1.json();
    expect(sub1Body.story.status).toBe("pending_review");

    // Replay over max_submissions=1 is rejected
    const sub2 = await storiesSubmitHandler(
      new Request("https://corkfolk.test/api/boards/public-board/stories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roleSlug: "member",
          quote: "Replay attempt",
          byline: "Nina",
          placeName: "Dublin",
          region: "Europe",
          inviteToken: rawToken,
          turnstileToken: "ok",
          consent: validConsent,
        }),
      }),
      ctx
    );
    expect(sub2.status).toBe(403);

    // Expired invite rejected
    const expToken = "expired-raw-token";
    state.invite_links.push({
      id: crypto.randomUUID(),
      board_id: "10000000-0000-4000-8000-000000000001",
      label: "Expired",
      token_hash: sha256Hex(expToken),
      is_active: true,
      max_submissions: null,
      submission_count: 0,
      expires_at: new Date(Date.now() - 60_000).toISOString(),
      created_by: "owner-1",
      created_at: new Date().toISOString(),
    });
    const expRes = await storiesSubmitHandler(
      new Request("https://corkfolk.test/api/boards/public-board/stories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roleSlug: "member",
          quote: "Expired attempt",
          byline: "A",
          placeName: "Lima",
          region: "Americas",
          inviteToken: expToken,
          turnstileToken: "ok",
          consent: validConsent,
        }),
      }),
      ctx
    );
    expect(expRes.status).toBe(403);

    // Deactivated invite rejected
    const inv2Res = await invitesHandler(
      new Request("https://corkfolk.test/api/boards/public-board/invites", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ownerJwt}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ label: "To revoke" }),
      }),
      ctx
    );
    const inv2 = await inv2Res.json();
    const delInv = await invitesHandler(
      new Request(
        `https://corkfolk.test/api/boards/public-board/invites/${inv2.invite.id}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${ownerJwt}` },
        }
      ),
      ctx
    );
    expect(delInv.status).toBe(200);
    const revokedRes = await storiesSubmitHandler(
      new Request("https://corkfolk.test/api/boards/public-board/stories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roleSlug: "member",
          quote: "Revoked attempt",
          byline: "A",
          placeName: "Lima",
          region: "Americas",
          inviteToken: inv2.token,
          turnstileToken: "ok",
          consent: validConsent,
        }),
      }),
      ctx
    );
    expect(revokedRes.status).toBe(403);
  });

  it("admin-stories excludes ip_hash & token_hash, and stories-submit rejects mediaId reuse with 409 CONFLICT", async () => {
    const ownerJwt = await signJwt("owner-1", "owner@corkfolk.test");

    const adminRes = await adminStoriesHandler(
      new Request("https://corkfolk.test/api/boards/public-board/admin/stories", {
        headers: { Authorization: `Bearer ${ownerJwt}` },
      }),
      ctx
    );
    expect(adminRes.status).toBe(200);
    const adminText = await adminRes.text();
    const adminBody = JSON.parse(adminText);
    expect(adminText).not.toContain("ip_hash");
    expect(adminText).not.toContain("ipHash");
    expect(adminText).not.toContain("deadbeef_secret_ip_hash_001");
    expect(adminText).not.toContain("token_hash");
    expect(adminText).not.toContain("tokenHash");
    expect(adminBody.stories.length).toBeGreaterThanOrEqual(5);

    // Attempt to reuse mediaUsedId (already attached to storyPublishedId)
    const reuseRes = await storiesSubmitHandler(
      new Request("https://corkfolk.test/api/boards/public-board/stories", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ownerJwt}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          roleSlug: "member",
          quote: "Reusing media",
          byline: "Owner",
          placeName: "Lisbon",
          region: "Europe",
          mediaId: "20000000-0000-4000-8000-000000000002",
          consent: validConsent,
        }),
      }),
      ctx
    );
    expect(reuseRes.status).toBe(409);
    const reuseJson = await reuseRes.json();
    expect(reuseJson.error.code).toBe("CONFLICT");
  });
});
