import crypto from "node:crypto";
import type { Context } from "@netlify/functions";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setJwtVerifierForTests } from "../netlify/functions/_lib/auth";
import { setDbPoolForTests, type DbClient, type DbPoolLike } from "../netlify/functions/_lib/db";
import { sha256Hex, signMediaFinalizeToken } from "../netlify/functions/_lib/http";
import { setStorageAdapterForTests, type StorageAdapter } from "../netlify/functions/_lib/storage";
import {
  resetRateLimitsForTests,
  setTurnstileVerifierForTests,
} from "../netlify/functions/_lib/turnstile";
import { runCleanupMedia } from "../netlify/functions/cleanup-media";
import mediaFinalizeHandler from "../netlify/functions/media-finalize";
import mediaUploadUrlHandler from "../netlify/functions/media-upload-url";
import storiesDeleteHandler from "../netlify/functions/stories-delete";
import storiesSubmitHandler from "../netlify/functions/stories-submit";
import superadminStoryDeleteHandler from "../netlify/functions/superadmin-story-delete";

const ctx = {} as Context;

interface MediaMockState {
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
  failNextMediaUpdate?: boolean;
}

function createMediaState(): MediaMockState {
  const now = new Date().toISOString();
  const boardId = "10000000-0000-4000-8000-000000000010";
  const inviteId = "90000000-0000-4000-8000-000000000010";
  return {
    accounts: [
      {
        user_id: "owner-1",
        email: "owner@corkfolk.test",
        display_name: "Owner",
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
        user_id: "ceo-1",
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
      },
    ],
    boards: [
      {
        id: boardId,
        slug: "media-board",
        title: "Media Board",
        tagline: "photos",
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
        created_by: "owner-1",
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
        icon: "🙂",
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
    ],
    invite_links: [
      {
        id: inviteId,
        board_id: boardId,
        label: "Open invite",
        token_hash: sha256Hex("valid-invite-token"),
        is_active: true,
        max_submissions: 10,
        submission_count: 0,
        expires_at: null,
        created_by: "owner-1",
        created_at: now,
      },
    ],
    story_media: [],
    stories: [],
    consent_records: [],
    audit_log: [],
    platform_alerts: [],
    platform_audit_log: [],
  };
}

function createMediaMockDb(state: MediaMockState): { pool: DbPoolLike; client: DbClient } {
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
        const acc = state.accounts.find((a) => a.user_id === params[0]);
        return { rows: acc ? ([{ ...acc }] as T[]) : [], rowCount: acc ? 1 : 0 };
      }

      if (sql.startsWith("SELECT * FROM public.accounts WHERE user_id = $1")) {
        const acc = state.accounts.find((a) => a.user_id === params[0]);
        return { rows: acc ? ([{ ...acc }] as T[]) : [], rowCount: acc ? 1 : 0 };
      }

      if (sql.startsWith("SELECT status FROM public.accounts WHERE user_id = $1")) {
        const acc = state.accounts.find((a) => a.user_id === params[0]);
        return { rows: acc ? ([{ status: acc.status }] as T[]) : [], rowCount: acc ? 1 : 0 };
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

      if (sql.startsWith("SELECT COUNT(*)::int AS count FROM public.board_members WHERE board_id = $1 AND role = 'editor'")) {
        return { rows: [{ count: 0 }] as unknown as T[], rowCount: 1 };
      }

      if (sql.startsWith("SELECT role FROM public.board_members WHERE board_id = $1 AND user_id = $2")) {
        const m = state.board_members.find(
          (row) => row.board_id === params[0] && row.user_id === params[1]
        );
        return { rows: m ? ([{ role: m.role }] as T[]) : [], rowCount: m ? 1 : 0 };
      }

      if (sql.includes("FROM public.invite_links WHERE board_id = $1 AND token_hash = $2")) {
        const inv = state.invite_links.find(
          (i) => i.board_id === params[0] && i.token_hash === params[1]
        );
        return { rows: inv ? ([{ ...inv }] as T[]) : [], rowCount: inv ? 1 : 0 };
      }

      if (sql.includes("FROM public.invite_links WHERE id = $1 AND board_id = $2")) {
        const inv = state.invite_links.find(
          (i) => i.id === params[0] && i.board_id === params[1]
        );
        return { rows: inv ? ([{ ...inv }] as T[]) : [], rowCount: inv ? 1 : 0 };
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
          rows: [
            {
              pending_count: pending.length,
              pending_bytes: pending.reduce((s, m) => s + Number(m.byte_size || 0), 0),
            },
          ] as unknown as T[],
          rowCount: 1,
        };
      }

      if (sql.startsWith("INSERT INTO public.story_media")) {
        const row = {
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
        state.story_media.push(row);
        return { rows: [{ ...row }] as T[], rowCount: 1 };
      }

      if (sql.includes("FROM public.story_media m JOIN public.boards b")) {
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

      if (
        sql.includes("FROM public.story_media sm WHERE sm.created_at < now() - interval '24 hours'") ||
        sql.includes("FROM public.story_media WHERE status = 'pending' AND created_at < now() - interval '24 hours'")
      ) {
        const cutoff = Date.now() - 24 * 60 * 60 * 1000;
        const stale = state.story_media.filter(
          (m) =>
            new Date(m.created_at).getTime() < cutoff &&
            (m.status === "pending" ||
              (m.status === "ready" && !state.stories.some((s) => s.media_id === m.id)))
        );
        return { rows: stale.map((m) => ({ ...m })) as T[], rowCount: stale.length };
      }

      if (sql.startsWith("UPDATE public.story_media SET status = 'ready'")) {
        if (state.failNextMediaUpdate) {
          state.failNextMediaUpdate = false;
          throw new Error("Simulated DB failure after S3 putPublicObject");
        }
        const m = state.story_media.find((row) => row.id === params[0] && row.status === "pending");
        if (!m) return { rows: [], rowCount: 0 };
        m.status = "ready";
        m.mime_type = "image/webp";
        m.processed_bytes = params[1];
        m.width = params[2];
        m.height = params[3];
        m.display_key = params[4];
        m.thumb_key = params[5];
        m.display_url = params[6];
        m.thumb_url = params[7];
        return { rows: [{ id: m.id }] as T[], rowCount: 1 };
      }

      if (sql.startsWith("UPDATE public.story_media SET status = 'deleted' WHERE id = ANY")) {
        const ids = params[0] as string[];
        let updated: { id: string }[] = [];
        for (const m of state.story_media) {
          if (ids.includes(m.id) && (m.status === "pending" || m.status === "ready")) {
            m.status = "deleted";
            updated.push({ id: m.id });
          }
        }
        return { rows: updated as unknown as T[], rowCount: updated.length };
      }

      if (sql.startsWith("UPDATE public.story_media SET status = 'deleted' WHERE id = $1")) {
        const m = state.story_media.find((row) => row.id === params[0]);
        if (m) m.status = "deleted";
        return { rows: [], rowCount: m ? 1 : 0 };
      }

      if (sql.startsWith("UPDATE public.boards SET media_count = media_count + 1")) {
        const b = state.boards.find((row) => row.id === params[0]);
        if (b) {
          b.media_count = Number(b.media_count) + 1;
          b.storage_bytes_used = Number(b.storage_bytes_used) + Number(params[1]);
        }
        return { rows: [], rowCount: b ? 1 : 0 };
      }

      if (sql.startsWith("UPDATE public.boards SET story_count = story_count + 1")) {
        const b = state.boards.find((row) => row.id === params[0]);
        if (b) b.story_count = Number(b.story_count) + 1;
        return { rows: [], rowCount: b ? 1 : 0 };
      }

      if (sql.startsWith("UPDATE public.boards SET story_count = GREATEST(0, story_count - 1), media_count")) {
        const b = state.boards.find((row) => row.id === params[0]);
        if (b) {
          b.story_count = Math.max(0, Number(b.story_count) - 1);
          b.media_count = Math.max(0, Number(b.media_count) - Number(params[1] || 0));
          b.storage_bytes_used = Math.max(0, Number(b.storage_bytes_used) - Number(params[2] || 0));
        }
        return { rows: [], rowCount: b ? 1 : 0 };
      }

      if (sql.startsWith("UPDATE public.boards SET story_count = GREATEST(0, story_count - 1)")) {
        const b = state.boards.find((row) => row.id === params[0]);
        if (b) b.story_count = Math.max(0, Number(b.story_count) - 1);
        return { rows: [], rowCount: b ? 1 : 0 };
      }

      if (sql.startsWith("UPDATE public.boards SET media_count = GREATEST(0, media_count - 1)")) {
        const b = state.boards.find((row) => row.id === params[0]);
        if (b) {
          b.media_count = Math.max(0, Number(b.media_count) - 1);
          b.storage_bytes_used = Math.max(0, Number(b.storage_bytes_used) - Number(params[1] || 0));
        }
        return { rows: [], rowCount: b ? 1 : 0 };
      }

      if (sql.startsWith("SELECT COALESCE(SUM(storage_bytes_used), 0)::bigint AS total_storage")) {
        return {
          rows: [
            {
              total_storage: state.boards.reduce((s, b) => s + Number(b.storage_bytes_used || 0), 0),
              total_egress: 0,
            },
          ] as unknown as T[],
          rowCount: 1,
        };
      }

      if (sql.includes("pg_database_size")) {
        return { rows: [{ db_bytes: 1024 }] as unknown as T[], rowCount: 1 };
      }

      if (sql.includes("FROM public.platform_alerts WHERE scope = $1")) {
        return { rows: [], rowCount: 0 };
      }

      if (sql.includes("FROM public.board_roles WHERE board_id = $1 AND slug = $2")) {
        const r = state.board_roles.find(
          (row) => row.board_id === params[0] && row.slug === params[1]
        );
        return { rows: r ? ([{ slug: r.slug }] as T[]) : [], rowCount: r ? 1 : 0 };
      }

      if (sql.startsWith("SELECT id FROM public.stories WHERE media_id = $1")) {
        const s = state.stories.find((row) => row.media_id === params[0]);
        return { rows: s ? ([{ id: s.id }] as T[]) : [], rowCount: s ? 1 : 0 };
      }

      if (sql.includes("FROM public.stories WHERE id = $1")) {
        const s = state.stories.find((row) => row.id === params[0]);
        return { rows: s ? ([{ ...s }] as T[]) : [], rowCount: s ? 1 : 0 };
      }

      if (sql.startsWith("INSERT INTO public.stories")) {
        const s = {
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
        state.stories.push(s);
        return { rows: [{ ...s }] as T[], rowCount: 1 };
      }

      if (sql.startsWith("DELETE FROM public.stories WHERE id = $1")) {
        const idx = state.stories.findIndex((s) => s.id === params[0]);
        if (idx >= 0) state.stories.splice(idx, 1);
        return { rows: [], rowCount: idx >= 0 ? 1 : 0 };
      }

      if (sql.startsWith("INSERT INTO public.consent_records")) {
        return { rows: [], rowCount: 1 };
      }

      if (sql.startsWith("UPDATE public.consent_records")) {
        return { rows: [], rowCount: 0 };
      }

      if (sql.startsWith("INSERT INTO public.audit_log") || sql.startsWith("INSERT INTO public.platform_audit_log")) {
        return { rows: [], rowCount: 1 };
      }

      throw new Error(`Unhandled media mock SQL: ${sql}`);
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

let state: MediaMockState;
let dbClient: DbClient;
let objects: Map<string, Buffer>;
let deletedKeys: string[];
let storageAdapter: StorageAdapter;

beforeEach(() => {
  process.env.SUPERADMIN_USER_IDS = "ceo-1";
  process.env.IP_HASH_SALT = "test-salt-value-at-least-32-chars-long";
  process.env.MEDIA_TOKEN_SECRET = "media-token-secret-for-tests-only";

  state = createMediaState();
  const mock = createMediaMockDb(state);
  dbClient = mock.client;
  objects = new Map<string, Buffer>();
  deletedKeys = [];

  storageAdapter = {
    async createSignedUploadUrl(key) {
      return {
        url: `https://storage.test/${key}`,
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
      };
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
  };

  resetRateLimitsForTests();
  setDbPoolForTests(mock.pool);
  setStorageAdapterForTests(storageAdapter);
  setTurnstileVerifierForTests(async () => true);
  setJwtVerifierForTests(async (token) => {
    const [sub, email] = token.split("|");
    return { sub, email, name: sub };
  });
});

afterEach(() => {
  setJwtVerifierForTests(null);
  setDbPoolForTests(null);
  setStorageAdapterForTests(null);
  setTurnstileVerifierForTests(null);
});

describe("Media upload URL & finalize security + Sharp pipeline", () => {
  it("media-upload-url enforces 5 MB limit, MIME allowlist, and issues signed finalizeToken", async () => {
    const tooLarge = await mediaUploadUrlHandler(
      new Request("https://corkfolk.test/api/media/upload-url", {
        method: "POST",
        headers: {
          Authorization: "Bearer owner-1|owner@corkfolk.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          boardSlug: "media-board",
          mimeType: "image/jpeg",
          byteSize: 5 * 1024 * 1024 + 1,
        }),
      }),
      ctx
    );
    expect(tooLarge.status).toBe(413);

    const badMime = await mediaUploadUrlHandler(
      new Request("https://corkfolk.test/api/media/upload-url", {
        method: "POST",
        headers: {
          Authorization: "Bearer owner-1|owner@corkfolk.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          boardSlug: "media-board",
          mimeType: "image/svg+xml",
          byteSize: 1024,
        }),
      }),
      ctx
    );
    expect(badMime.status).toBe(400);

    const ok = await mediaUploadUrlHandler(
      new Request("https://corkfolk.test/api/media/upload-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          boardSlug: "media-board",
          mimeType: "image/jpeg",
          byteSize: 4096,
          inviteToken: "valid-invite-token",
          turnstileToken: "ok",
        }),
      }),
      ctx
    );
    expect(ok.status).toBe(201);
    const body = await ok.json();
    expect(body.mediaId).toBeTruthy();
    expect(body.finalizeToken).toContain(".");
  });

  it("media-finalize rejects missing, invalid, expired, and revoked-invite finalizeTokens", async () => {
    const up = await mediaUploadUrlHandler(
      new Request("https://corkfolk.test/api/media/upload-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          boardSlug: "media-board",
          mimeType: "image/jpeg",
          byteSize: 4096,
          inviteToken: "valid-invite-token",
          turnstileToken: "ok",
        }),
      }),
      ctx
    );
    const { mediaId, finalizeToken } = await up.json();

    // Missing finalizeToken
    const missing = await mediaFinalizeHandler(
      new Request("https://corkfolk.test/api/media/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mediaId }),
      }),
      ctx
    );
    expect(missing.status).toBe(403);

    // Tampered finalizeToken
    const tampered = await mediaFinalizeHandler(
      new Request("https://corkfolk.test/api/media/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mediaId, finalizeToken: `${finalizeToken}tamper` }),
      }),
      ctx
    );
    expect(tampered.status).toBe(403);

    // Expired finalizeToken
    const expiredToken = signMediaFinalizeToken({
      mediaId,
      boardId: state.boards[0].id,
      inviteId: state.invite_links[0].id,
      exp: Math.floor(Date.now() / 1000) - 10,
    });
    const expired = await mediaFinalizeHandler(
      new Request("https://corkfolk.test/api/media/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mediaId, finalizeToken: expiredToken }),
      }),
      ctx
    );
    expect(expired.status).toBe(403);

    // Revoked invite link blocks finalize even with valid signature
    state.invite_links[0].is_active = false;
    const revoked = await mediaFinalizeHandler(
      new Request("https://corkfolk.test/api/media/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mediaId, finalizeToken }),
      }),
      ctx
    );
    expect(revoked.status).toBe(403);
  });

  it("rejects spoofed magic-byte buffers and deletes the raw object", async () => {
    const up = await mediaUploadUrlHandler(
      new Request("https://corkfolk.test/api/media/upload-url", {
        method: "POST",
        headers: {
          Authorization: "Bearer owner-1|owner@corkfolk.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          boardSlug: "media-board",
          mimeType: "image/jpeg",
          byteSize: 256,
        }),
      }),
      ctx
    );
    const { mediaId } = await up.json();
    const rawKey = `raw/${state.boards[0].id}/${mediaId}`;
    objects.set(rawKey, Buffer.from("<html><script>alert(1)</script></html>"));

    const fin = await mediaFinalizeHandler(
      new Request("https://corkfolk.test/api/media/finalize", {
        method: "POST",
        headers: {
          Authorization: "Bearer owner-1|owner@corkfolk.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ mediaId }),
      }),
      ctx
    );
    expect(fin.status).toBe(400);
    const json = await fin.json();
    expect(json.error.details.reason).toBe("INVALID_IMAGE");
    expect(objects.has(rawKey)).toBe(false);
    expect(deletedKeys).toContain(rawKey);
  });

  it("strips EXIF/GPS from JPEG, resizes to display.webp (<=1400) & thumb.webp (<=640), accounts processed_bytes, and deletes raw", async () => {
    // Generate a 2000x1200 JPEG with embedded EXIF metadata
    const jpegWithExif = await sharp({
      create: {
        width: 2000,
        height: 1200,
        channels: 3,
        background: { r: 220, g: 140, b: 80 },
      },
    })
      .jpeg({ quality: 85 })
      .withMetadata({
        exif: {
          IFD0: {
            Make: "SecretPhone",
            Model: "Tracker9000",
            ImageDescription: "GPS 38.7223 N 9.1393 W",
          },
        },
      })
      .toBuffer();

    const srcMeta = await sharp(jpegWithExif).metadata();
    expect(srcMeta.exif).toBeDefined();

    const up = await mediaUploadUrlHandler(
      new Request("https://corkfolk.test/api/media/upload-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          boardSlug: "media-board",
          mimeType: "image/jpeg",
          byteSize: jpegWithExif.byteLength,
          inviteToken: "valid-invite-token",
          turnstileToken: "ok",
        }),
      }),
      ctx
    );
    expect(up.status).toBe(201);
    const { mediaId, finalizeToken } = await up.json();
    const rawKey = `raw/${state.boards[0].id}/${mediaId}`;
    objects.set(rawKey, jpegWithExif);

    const fin = await mediaFinalizeHandler(
      new Request("https://corkfolk.test/api/media/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mediaId,
          finalizeToken,
          inviteToken: "valid-invite-token",
        }),
      }),
      ctx
    );
    expect(fin.status).toBe(200);
    const finJson = await fin.json();

    const displayKey = `public/${state.boards[0].id}/${mediaId}/display.webp`;
    const thumbKey = `public/${state.boards[0].id}/${mediaId}/thumb.webp`;
    const displayBuf = objects.get(displayKey)!;
    const thumbBuf = objects.get(thumbKey)!;
    expect(displayBuf).toBeDefined();
    expect(thumbBuf).toBeDefined();
    expect(objects.has(rawKey)).toBe(false);

    const dispMeta = await sharp(displayBuf).metadata();
    const thumbMeta = await sharp(thumbBuf).metadata();
    expect(dispMeta.format).toBe("webp");
    expect(dispMeta.exif).toBeUndefined();
    expect(dispMeta.width).toBeLessThanOrEqual(1400);
    expect(dispMeta.height).toBeLessThanOrEqual(1400);
    expect(thumbMeta.format).toBe("webp");
    expect(thumbMeta.exif).toBeUndefined();
    expect(thumbMeta.width).toBeLessThanOrEqual(640);
    expect(thumbMeta.height).toBeLessThanOrEqual(640);

    expect(finJson.processedBytes).toBe(displayBuf.byteLength + thumbBuf.byteLength);
    expect(state.boards[0].media_count).toBe(1);
    expect(state.boards[0].storage_bytes_used).toBe(finJson.processedBytes);
  });

  it("processes PNG, WebP, and flattens GIF to static WebP, and rolls back S3 public keys if DB update fails", async () => {
    const pngBuf = await sharp({
      create: { width: 400, height: 300, channels: 4, background: { r: 20, g: 120, b: 200, alpha: 1 } },
    })
      .png()
      .toBuffer();

    const gifBuf = await sharp({
      create: { width: 120, height: 120, channels: 4, background: { r: 100, g: 200, b: 100, alpha: 1 } },
    })
      .gif()
      .toBuffer();

    const webpBuf = await sharp({
      create: { width: 200, height: 200, channels: 3, background: { r: 50, g: 60, b: 70 } },
    })
      .webp()
      .toBuffer();

    for (const [mimeType, buf] of [
      ["image/png", pngBuf],
      ["image/gif", gifBuf],
      ["image/webp", webpBuf],
    ] as const) {
      const up = await mediaUploadUrlHandler(
        new Request("https://corkfolk.test/api/media/upload-url", {
          method: "POST",
          headers: {
            Authorization: "Bearer owner-1|owner@corkfolk.test",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            boardSlug: "media-board",
            mimeType,
            byteSize: buf.byteLength,
          }),
        }),
        ctx
      );
      const { mediaId } = await up.json();
      objects.set(`raw/${state.boards[0].id}/${mediaId}`, buf);

      const fin = await mediaFinalizeHandler(
        new Request("https://corkfolk.test/api/media/finalize", {
          method: "POST",
          headers: {
            Authorization: "Bearer owner-1|owner@corkfolk.test",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ mediaId }),
        }),
        ctx
      );
      expect(fin.status).toBe(200);
      const disp = objects.get(`public/${state.boards[0].id}/${mediaId}/display.webp`)!;
      const meta = await sharp(disp).metadata();
      expect(meta.format).toBe("webp");
      expect(meta.pages ?? 1).toBe(1);
    }

    // Rollback check: if DB fails after putPublicObject, display.webp & thumb.webp are deleted
    const upFail = await mediaUploadUrlHandler(
      new Request("https://corkfolk.test/api/media/upload-url", {
        method: "POST",
        headers: {
          Authorization: "Bearer owner-1|owner@corkfolk.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          boardSlug: "media-board",
          mimeType: "image/png",
          byteSize: pngBuf.byteLength,
        }),
      }),
      ctx
    );
    const { mediaId: failId } = await upFail.json();
    objects.set(`raw/${state.boards[0].id}/${failId}`, pngBuf);
    state.failNextMediaUpdate = true;

    const failFin = await mediaFinalizeHandler(
      new Request("https://corkfolk.test/api/media/finalize", {
        method: "POST",
        headers: {
          Authorization: "Bearer owner-1|owner@corkfolk.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ mediaId: failId }),
      }),
      ctx
    );
    expect(failFin.status).toBe(500);
    expect(objects.has(`public/${state.boards[0].id}/${failId}/display.webp`)).toBe(false);
    expect(objects.has(`public/${state.boards[0].id}/${failId}/thumb.webp`)).toBe(false);
    expect(objects.has(`raw/${state.boards[0].id}/${failId}`)).toBe(false);
  });

  it("stories-delete, superadmin-story-delete, and runCleanupMedia purge S3 objects and update counters", async () => {
    const pngBuf = await sharp({
      create: { width: 300, height: 200, channels: 3, background: { r: 255, g: 0, b: 0 } },
    })
      .png()
      .toBuffer();

    const createReadyStory = async (quote: string) => {
      const up = await mediaUploadUrlHandler(
        new Request("https://corkfolk.test/api/media/upload-url", {
          method: "POST",
          headers: {
            Authorization: "Bearer owner-1|owner@corkfolk.test",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            boardSlug: "media-board",
            mimeType: "image/png",
            byteSize: pngBuf.byteLength,
          }),
        }),
        ctx
      );
      const { mediaId } = await up.json();
      objects.set(`raw/${state.boards[0].id}/${mediaId}`, pngBuf);
      await mediaFinalizeHandler(
        new Request("https://corkfolk.test/api/media/finalize", {
          method: "POST",
          headers: {
            Authorization: "Bearer owner-1|owner@corkfolk.test",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ mediaId }),
        }),
        ctx
      );

      const sub = await storiesSubmitHandler(
        new Request("https://corkfolk.test/api/boards/media-board/stories", {
          method: "POST",
          headers: {
            Authorization: "Bearer owner-1|owner@corkfolk.test",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            roleSlug: "member",
            quote,
            byline: "Owner",
            placeName: "Lisbon",
            region: "Europe",
            mediaId,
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
      const { story } = await sub.json();
      return { storyId: story.id as string, mediaId: mediaId as string };
    };

    const s1 = await createReadyStory("Story 1");
    const s2 = await createReadyStory("Story 2");
    expect(state.boards[0].media_count).toBe(2);
    expect(state.boards[0].story_count).toBe(2);

    // Owner delete purges S3 keys
    const del1 = await storiesDeleteHandler(
      new Request(`https://corkfolk.test/api/stories/${s1.storyId}`, {
        method: "DELETE",
        headers: { Authorization: "Bearer owner-1|owner@corkfolk.test" },
      }),
      ctx
    );
    expect(del1.status).toBe(200);
    expect(objects.has(`public/${state.boards[0].id}/${s1.mediaId}/display.webp`)).toBe(false);
    expect(objects.has(`public/${state.boards[0].id}/${s1.mediaId}/thumb.webp`)).toBe(false);

    // Superadmin emergency delete purges S3 keys
    const del2 = await superadminStoryDeleteHandler(
      new Request(`https://corkfolk.test/api/superadmin/stories/${s2.storyId}`, {
        method: "DELETE",
        headers: {
          Authorization: "Bearer ceo-1|ceo@corkfolk.test",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ confirm: true, reason: "Emergency cleanup" }),
      }),
      ctx
    );
    expect(del2.status).toBe(200);
    expect(objects.has(`public/${state.boards[0].id}/${s2.mediaId}/display.webp`)).toBe(false);
    expect(state.boards[0].media_count).toBe(0);
    expect(state.boards[0].storage_bytes_used).toBe(0);

    // runCleanupMedia cleans >24h pending rows and keeps recent pending rows
    const staleId = crypto.randomUUID();
    const freshId = crypto.randomUUID();
    const staleRaw = `raw/${state.boards[0].id}/${staleId}`;
    const freshRaw = `raw/${state.boards[0].id}/${freshId}`;
    objects.set(staleRaw, Buffer.from("stale"));
    objects.set(freshRaw, Buffer.from("fresh"));
    state.story_media.push(
      {
        id: staleId,
        board_id: state.boards[0].id,
        raw_key: staleRaw,
        display_key: null,
        thumb_key: null,
        status: "pending",
        created_at: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
      },
      {
        id: freshId,
        board_id: state.boards[0].id,
        raw_key: freshRaw,
        display_key: null,
        thumb_key: null,
        status: "pending",
        created_at: new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString(),
      }
    );

    const cleaned = await runCleanupMedia(dbClient, storageAdapter);
    expect(cleaned).toEqual({ cleaned: 1 });
    expect(objects.has(staleRaw)).toBe(false);
    expect(objects.has(freshRaw)).toBe(true);
    expect(state.story_media.find((m) => m.id === staleId)?.status).toBe("deleted");
    expect(state.story_media.find((m) => m.id === freshId)?.status).toBe("pending");
  });
});
