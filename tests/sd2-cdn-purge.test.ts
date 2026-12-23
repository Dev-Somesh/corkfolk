import type { Context } from "@netlify/functions";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setJwtVerifierForTests } from "../netlify/functions/_lib/auth";
import {
  boardCacheTag,
  setCachePurgerForTests,
} from "../netlify/functions/_lib/cache";
import { setDbPoolForTests, type DbClient } from "../netlify/functions/_lib/db";
import { setEmailSenderForTests } from "../netlify/functions/_lib/email";
import boardsGetHandler from "../netlify/functions/boards-get";
import boardsPatchHandler from "../netlify/functions/boards-patch";
import meHandler from "../netlify/functions/me";
import storiesDeleteHandler from "../netlify/functions/stories-delete";
import storiesReviewHandler from "../netlify/functions/stories-review";
import superadminBoardsHandler from "../netlify/functions/superadmin-boards";
import superadminStoryDeleteHandler from "../netlify/functions/superadmin-story-delete";
import superadminUsersHandler from "../netlify/functions/superadmin-users";
import takedownHandler from "../netlify/functions/takedown-request";

const ctx = {} as Context;
const BOARD_ID = "10000000-0000-4000-8000-000000000001";
const BOARD_ID_2 = "10000000-0000-4000-8000-000000000099";
const STORY_ID = "20000000-0000-4000-8000-000000000002";
const TAKEDOWN_ID = "30000000-0000-4000-8000-000000000003";
const USER_ID = "user-owner-1";

function mockBoardRoleRow(overrides: Record<string, unknown> = {}) {
  return {
    id: BOARD_ID,
    slug: "pub",
    title: "Pub",
    visibility: "public",
    status: "active",
    created_by: USER_ID,
    story_count: 1,
    media_count: 0,
    storage_bytes_used: 0,
    egress_bytes_month: 0,
    member_role: "owner",
    owner_status: "active",
    ...overrides,
  };
}

function mockAccountRow(userId = USER_ID, email = "owner@example.com") {
  return {
    user_id: userId,
    email,
    display_name: "Owner",
    plan_tier: "free",
    status: "active",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

function makeMockPool(
  handler: (sql: string, params: unknown[]) => { rows: unknown[]; rowCount?: number }
) {
  return {
    connect: async (): Promise<DbClient & { release(): void }> => ({
      release() {},
      async query<T extends Record<string, unknown>>(
        sql: string,
        params: unknown[] = []
      ) {
        const s = sql.replace(/\s+/g, " ").trim();
        if (
          s === "BEGIN" ||
          s === "COMMIT" ||
          s === "ROLLBACK" ||
          s.startsWith("SET LOCAL ") ||
          s.startsWith("SELECT set_config(")
        ) {
          return { rows: [] as T[], rowCount: 0 };
        }
        const res = handler(s, params);
        return {
          rows: res.rows as T[],
          rowCount: res.rowCount ?? res.rows.length,
        };
      },
    }),
  };
}

describe("SD2: CDN cache tagging and purge on removal/takedown", () => {
  const savedSuperAdmins = process.env.SUPERADMIN_USER_IDS;

  beforeEach(() => {
    process.env.SUPERADMIN_USER_IDS = USER_ID;
    setEmailSenderForTests(async () => ({ sent: true, id: "msg-1" }));
    setJwtVerifierForTests(async (token) => {
      if (token === "owner-jwt") {
        return {
          sub: USER_ID,
          email: "owner@example.com",
          email_verified: true,
          name: "Owner",
        };
      }
      return null;
    });
  });

  afterEach(() => {
    setCachePurgerForTests(null);
    setDbPoolForTests(null);
    setJwtVerifierForTests(null);
    setEmailSenderForTests(null);
    vi.restoreAllMocks();
    if (savedSuperAdmins === undefined) delete process.env.SUPERADMIN_USER_IDS;
    else process.env.SUPERADMIN_USER_IDS = savedSuperAdmins;
  });

  it("tags public boards with Netlify-Cache-Tag and prevents browser SWR caching, while unlisted/private stay no-store", async () => {
    setDbPoolForTests(
      makeMockPool((s, params) => {
        if (s.includes("public.get_board_by_slug($1)")) {
          const slug = String(params[0]);
          return {
            rows: [
              {
                data: {
                  board: {
                    id: slug === "pub" ? BOARD_ID : BOARD_ID_2,
                    slug,
                    title: "Test Board",
                    tagline: "tagline",
                    story_noun: "story",
                    template_key: "community",
                    visibility: slug === "pub" ? "public" : "unlisted",
                    status: "active",
                    allow_indexing: slug === "pub",
                    map_active_label: "Has stories",
                    map_inactive_label: "No stories yet",
                  },
                  roles: [],
                  stories: [],
                },
              },
            ],
          };
        }
        return { rows: [] };
      })
    );

    const pubRes = await boardsGetHandler(
      new Request("https://corkfolk.test/api/boards/pub"),
      ctx
    );
    expect(pubRes.status).toBe(200);
    expect(pubRes.headers.get("netlify-cache-tag")).toBe(boardCacheTag(BOARD_ID));
    expect(pubRes.headers.get("cache-control")).toBe(
      "public, max-age=0, must-revalidate"
    );
    expect(pubRes.headers.get("netlify-cdn-cache-control")).toBe(
      "public, durable, max-age=60, stale-while-revalidate=300"
    );

    const unlistedRes = await boardsGetHandler(
      new Request("https://corkfolk.test/api/boards/unlisted"),
      ctx
    );
    expect(unlistedRes.status).toBe(200);
    expect(unlistedRes.headers.get("netlify-cache-tag")).toBeNull();
    expect(unlistedRes.headers.get("cache-control")).toBe("private, no-store");
    expect(unlistedRes.headers.get("netlify-cdn-cache-control")).toBe(
      "private, no-store"
    );
  });

  it("purges board cache on story delete (stories-delete.ts)", async () => {
    const purged: string[][] = [];
    setCachePurgerForTests(async (tags) => {
      purged.push(tags);
    });

    setDbPoolForTests(
      makeMockPool((s) => {
        if (s.includes("INSERT INTO public.accounts")) return { rows: [mockAccountRow()] };
        if (s.includes("FROM public.stories WHERE id = $1 FOR UPDATE")) {
          return { rows: [{ id: STORY_ID, board_id: BOARD_ID, media_id: null }] };
        }
        if (s.includes("FROM public.boards b") && s.includes("WHERE b.id = $1")) {
          return { rows: [mockBoardRoleRow()] };
        }
        if (s.includes("FROM public.board_members")) {
          return { rows: [{ role: "owner" }] };
        }
        if (s.startsWith("DELETE FROM public.stories")) {
          return { rows: [{ id: STORY_ID }], rowCount: 1 };
        }
        return { rows: [] };
      })
    );

    const res = await storiesDeleteHandler(
      new Request(`https://corkfolk.test/api/stories/${STORY_ID}`, {
        method: "DELETE",
        headers: { authorization: "Bearer owner-jwt" },
      }),
      ctx
    );

    expect(res.status).toBe(200);
    expect(purged).toEqual([[boardCacheTag(BOARD_ID)]]);
  });

  it("purges board cache on story reject and archive (stories-review.ts)", async () => {
    const purged: string[][] = [];
    setCachePurgerForTests(async (tags) => {
      purged.push(tags);
    });

    setDbPoolForTests(
      makeMockPool((s, params) => {
        if (s.includes("INSERT INTO public.accounts")) return { rows: [mockAccountRow()] };
        if (s.includes("FROM public.stories WHERE id = $1")) {
          return {
            rows: [
              {
                id: STORY_ID,
                board_id: BOARD_ID,
                role_slug: "member",
                status: "published",
                quote: "Hello",
                teaser: "Hello",
                full_story: "Hello",
                byline: "Alice",
                place_name: "London",
                country_name: "UK",
                country_iso: "GB",
                region: "Europe",
                lat: 51.5,
                lng: -0.1,
                media_id: null,
                external_img: null,
                photo_caption: null,
                youtube_id: null,
                card_shape: "shape-notebook",
                card_tape: "t0",
                card_width: 240,
                reviewed_by: null,
                reviewed_at: null,
                published_at: new Date().toISOString(),
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              },
            ],
          };
        }
        if (s.includes("FROM public.boards b") && s.includes("WHERE b.id = $1")) {
          return { rows: [mockBoardRoleRow()] };
        }
        if (s.includes("FROM public.board_members")) {
          return { rows: [{ role: "owner" }] };
        }
        if (s.startsWith("UPDATE public.stories")) {
          const nextStatus = params.includes("rejected") ? "rejected" : "archived";
          return {
            rows: [
              {
                id: STORY_ID,
                board_id: BOARD_ID,
                role_slug: "member",
                status: nextStatus,
                quote: "Hello",
                teaser: "Hello",
                full_story: "Hello",
                byline: "Alice",
                place_name: "London",
                country_name: "UK",
                country_iso: "GB",
                region: "Europe",
                lat: 51.5,
                lng: -0.1,
                media_id: null,
                external_img: null,
                photo_caption: null,
                youtube_id: null,
                card_shape: "shape-notebook",
                card_tape: "t0",
                card_width: 240,
                reviewed_by: USER_ID,
                reviewed_at: new Date().toISOString(),
                published_at: new Date().toISOString(),
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              },
            ],
          };
        }
        return { rows: [] };
      })
    );

    const rejectRes = await storiesReviewHandler(
      new Request(`https://corkfolk.test/api/stories/${STORY_ID}/review`, {
        method: "POST",
        headers: {
          authorization: "Bearer owner-jwt",
          "content-type": "application/json",
        },
        body: JSON.stringify({ action: "reject" }),
      }),
      ctx
    );
    expect(rejectRes.status).toBe(200);

    const archiveRes = await storiesReviewHandler(
      new Request(`https://corkfolk.test/api/stories/${STORY_ID}/review`, {
        method: "POST",
        headers: {
          authorization: "Bearer owner-jwt",
          "content-type": "application/json",
        },
        body: JSON.stringify({ action: "archive" }),
      }),
      ctx
    );
    expect(archiveRes.status).toBe(200);
    expect(purged).toEqual([[boardCacheTag(BOARD_ID)], [boardCacheTag(BOARD_ID)]]);
  });

  it("purges board cache on superadmin emergency story delete", async () => {
    const purged: string[][] = [];
    setCachePurgerForTests(async (tags) => {
      purged.push(tags);
    });

    setDbPoolForTests(
      makeMockPool((s) => {
        if (s.includes("INSERT INTO public.accounts")) return { rows: [mockAccountRow()] };
        if (s.includes("FROM public.stories WHERE id = $1 FOR UPDATE")) {
          return {
            rows: [
              {
                id: STORY_ID,
                board_id: BOARD_ID,
                byline: "Alice",
                quote: "Hello",
                status: "published",
                media_id: null,
              },
            ],
          };
        }
        return { rows: [] };
      })
    );

    const res = await superadminStoryDeleteHandler(
      new Request(`https://corkfolk.test/api/superadmin/stories/${STORY_ID}`, {
        method: "DELETE",
        headers: {
          authorization: "Bearer owner-jwt",
          "content-type": "application/json",
        },
        body: JSON.stringify({ confirm: true, reason: "Legal takedown request" }),
      }),
      ctx
    );
    expect(res.status).toBe(200);
    expect(purged).toEqual([[boardCacheTag(BOARD_ID)]]);
  });

  it("purges board cache when resolving a takedown request", async () => {
    const purged: string[][] = [];
    setCachePurgerForTests(async (tags) => {
      purged.push(tags);
    });

    setDbPoolForTests(
      makeMockPool((s) => {
        if (s.includes("INSERT INTO public.accounts")) return { rows: [mockAccountRow()] };
        if (s.includes("FROM public.takedown_requests tr")) {
          return {
            rows: [
              {
                id: TAKEDOWN_ID,
                board_id: BOARD_ID,
                story_id: STORY_ID,
                requester_email: "req@example.com",
                requester_name: "Req",
                request_type: "removal",
                reason: "Please remove",
                status: "open",
                resolved_by: null,
                resolved_at: null,
                created_at: new Date().toISOString(),
                board_title: "Pub",
              },
            ],
          };
        }
        if (s.includes("FROM public.boards b") && s.includes("WHERE b.id = $1")) {
          return { rows: [mockBoardRoleRow()] };
        }
        if (s.includes("FROM public.board_members")) {
          return { rows: [{ role: "owner" }] };
        }
        if (s.startsWith("UPDATE public.takedown_requests")) {
          return {
            rows: [
              {
                id: TAKEDOWN_ID,
                board_id: BOARD_ID,
                story_id: STORY_ID,
                requester_email: "req@example.com",
                requester_name: "Req",
                request_type: "removal",
                reason: "Please remove",
                status: "resolved",
                resolved_by: USER_ID,
                resolved_at: new Date().toISOString(),
                created_at: new Date().toISOString(),
              },
            ],
          };
        }
        return { rows: [] };
      })
    );

    const res = await takedownHandler(
      new Request(`https://corkfolk.test/api/takedowns/${TAKEDOWN_ID}/resolve`, {
        method: "POST",
        headers: {
          authorization: "Bearer owner-jwt",
          "content-type": "application/json",
        },
        body: JSON.stringify({ status: "resolved" }),
      }),
      ctx
    );
    expect(res.status).toBe(200);
    expect(purged).toEqual([[boardCacheTag(BOARD_ID)]]);
  });

  it("purges board cache when board visibility changes from public to private (boards-patch.ts)", async () => {
    const purged: string[][] = [];
    setCachePurgerForTests(async (tags) => {
      purged.push(tags);
    });

    setDbPoolForTests(
      makeMockPool((s) => {
        if (s.includes("INSERT INTO public.accounts")) return { rows: [mockAccountRow()] };
        if (s.includes("FROM public.boards b") && s.includes("WHERE b.slug = $1")) {
          return { rows: [mockBoardRoleRow()] };
        }
        if (s.includes("FROM public.board_members")) {
          return { rows: [{ role: "owner" }] };
        }
        if (s.startsWith("UPDATE public.boards")) {
          return {
            rows: [
              {
                id: BOARD_ID,
                slug: "pub",
                title: "Pub",
                tagline: "tag",
                story_noun: "story",
                template_key: "community",
                visibility: "private",
                status: "active",
                allow_indexing: false,
                map_active_label: "Has stories",
                map_inactive_label: "No stories",
                contact_email: null,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              },
            ],
          };
        }
        return { rows: [] };
      })
    );

    const res = await boardsPatchHandler(
      new Request("https://corkfolk.test/api/boards/pub", {
        method: "PATCH",
        headers: {
          authorization: "Bearer owner-jwt",
          "content-type": "application/json",
        },
        body: JSON.stringify({ visibility: "private" }),
      }),
      ctx
    );
    expect(res.status).toBe(200);
    expect(purged).toEqual([[boardCacheTag(BOARD_ID)]]);
  });

  it("purges all deleted boards on account deletion (me.ts)", async () => {
    const purged: string[][] = [];
    setCachePurgerForTests(async (tags) => {
      purged.push(tags);
    });

    setDbPoolForTests(
      makeMockPool((s) => {
        if (s.includes("INSERT INTO public.accounts")) return { rows: [mockAccountRow()] };
        if (s.includes("DELETE FROM public.boards WHERE created_by = $1 RETURNING id")) {
          return { rows: [{ id: BOARD_ID }, { id: BOARD_ID_2 }] };
        }
        return { rows: [] };
      })
    );

    const res = await meHandler(
      new Request("https://corkfolk.test/api/me", {
        method: "DELETE",
        headers: { authorization: "Bearer owner-jwt" },
      }),
      ctx
    );
    expect(res.status).toBe(200);
    expect(purged).toEqual([[boardCacheTag(BOARD_ID), boardCacheTag(BOARD_ID_2)]]);
  });

  it("purges board cache when superadmin suspends a board or bans a user", async () => {
    const purged: string[][] = [];
    setCachePurgerForTests(async (tags) => {
      purged.push(tags);
    });

    setDbPoolForTests(
      makeMockPool((s) => {
        if (s.includes("INSERT INTO public.accounts") || (s.includes("FROM public.accounts") && s.includes("WHERE user_id = $1"))) {
          return { rows: [mockAccountRow()] };
        }
        if (s.includes("FROM public.boards WHERE id = $1 FOR UPDATE")) {
          return {
            rows: [mockBoardRoleRow()],
          };
        }
        if (s.startsWith("UPDATE public.boards SET status = $2")) {
          return {
            rows: [
              {
                id: BOARD_ID,
                slug: "pub",
                title: "Pub",
                visibility: "public",
                status: "suspended",
                created_by: USER_ID,
                story_count: 1,
                media_count: 0,
                storage_bytes_used: 0,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              },
            ],
          };
        }
        if (s.startsWith("UPDATE public.accounts SET status =")) {
          return { rows: [{ ...mockAccountRow("target-user", "t@example.com"), status: "banned" }] };
        }
        if (s.includes("UPDATE public.boards SET status = 'suspended' WHERE created_by = $1 RETURNING id")) {
          return { rows: [{ id: BOARD_ID_2 }], rowCount: 1 };
        }
        return { rows: [] };
      })
    );

    const suspendRes = await superadminBoardsHandler(
      new Request(`https://corkfolk.test/api/superadmin/boards/${BOARD_ID}`, {
        method: "PATCH",
        headers: {
          authorization: "Bearer owner-jwt",
          "content-type": "application/json",
        },
        body: JSON.stringify({ status: "suspended" }),
      }),
      ctx
    );
    expect(suspendRes.status).toBe(200);

    const banRes = await superadminUsersHandler(
      new Request("https://corkfolk.test/api/superadmin/users/target-user", {
        method: "PATCH",
        headers: {
          authorization: "Bearer owner-jwt",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          status: "banned",
          confirm: true,
          reason: "Abuse and repeated policy violations",
        }),
      }),
      ctx
    );
    expect(banRes.status).toBe(200);

    expect(purged).toEqual([[boardCacheTag(BOARD_ID)], [boardCacheTag(BOARD_ID_2)]]);
  });

  it("never undoes a delete when purgeCache fails, and logs the error with request ID", async () => {
    setCachePurgerForTests(async () => {
      throw new Error("Netlify purge API 503");
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    setDbPoolForTests(
      makeMockPool((s) => {
        if (s.includes("INSERT INTO public.accounts")) return { rows: [mockAccountRow()] };
        if (s.includes("FROM public.stories WHERE id = $1 FOR UPDATE")) {
          return { rows: [{ id: STORY_ID, board_id: BOARD_ID, media_id: null }] };
        }
        if (s.includes("FROM public.boards b") && s.includes("WHERE b.id = $1")) {
          return { rows: [mockBoardRoleRow()] };
        }
        if (s.includes("FROM public.board_members")) {
          return { rows: [{ role: "owner" }] };
        }
        if (s.startsWith("DELETE FROM public.stories")) {
          return { rows: [{ id: STORY_ID }], rowCount: 1 };
        }
        return { rows: [] };
      })
    );

    const res = await storiesDeleteHandler(
      new Request(`https://corkfolk.test/api/stories/${STORY_ID}`, {
        method: "DELETE",
        headers: {
          authorization: "Bearer owner-jwt",
          "x-nf-request-id": "req-abc-123",
        },
      }),
      ctx
    );

    expect(res.status).toBe(200);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const logged = String(errorSpy.mock.calls[0]?.[0] ?? "");
    expect(logged).toContain("req-abc-123");
    expect(logged).toContain(boardCacheTag(BOARD_ID));
  });
});
