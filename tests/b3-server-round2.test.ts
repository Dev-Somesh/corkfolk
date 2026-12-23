import type { Context } from "@netlify/functions";
import { afterEach, describe, expect, it } from "vitest";
import { setJwtVerifierForTests } from "../netlify/functions/_lib/auth";
import { setCachePurgerForTests } from "../netlify/functions/_lib/cache";
import { setDbPoolForTests, type DbClient } from "../netlify/functions/_lib/db";
import { setTurnstileVerifierForTests } from "../netlify/functions/_lib/turnstile";
import storiesSubmitHandler from "../netlify/functions/stories-submit";
import storiesOwnHandler from "../netlify/functions/stories-own";
import storiesDeleteHandler from "../netlify/functions/stories-delete";

const ctx = {} as Context;
const BOARD_ID = "10000000-0000-4000-8000-000000000001";
const STORY_ID = "20000000-0000-4000-8000-000000000002";

describe("B3 Round 2: Server consent validation & contributor ownership", () => {
  const savedSalt = process.env.IP_HASH_SALT;

  afterEach(() => {
    setJwtVerifierForTests(null);
    setDbPoolForTests(null);
    setTurnstileVerifierForTests(null);
    setCachePurgerForTests(null);
    if (savedSalt === undefined) delete process.env.IP_HASH_SALT;
    else process.env.IP_HASH_SALT = savedSalt;
  });

  it("rejects per-person consent != 'yes' and minor without guardian details on the server", async () => {
    process.env.IP_HASH_SALT = "test-salt-value-at-least-32-chars-long";
    setTurnstileVerifierForTests(() => true);
    setJwtVerifierForTests(async () => ({
      sub: "contrib-1",
      email: "contrib@example.com",
      email_verified: true,
      name: "Contrib",
    }));

    setDbPoolForTests({
      connect: async (): Promise<DbClient & { release(): void }> => ({
        release() {},
        async query() {
          return { rows: [], rowCount: 0 };
        },
      }),
    });

    const basePayload = {
      roleSlug: "member",
      quote: "A story",
      byline: "Ada",
      placeName: "Lisbon",
      region: "Europe",
      consent: {
        shareStory: true,
        shareName: true,
        shareMedia: true,
        reviewedWording: true,
        noPrivateDetails: true,
        isMinor: false,
        guardianConfirmed: false,
        personConsentStatus: "not_sure",
      },
    };

    const res1 = await storiesSubmitHandler(
      new Request("https://corkfolk.test/api/boards/test-board/stories", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer tok" },
        body: JSON.stringify(basePayload),
      }),
      ctx
    );
    expect(res1.status).toBe(400);

    const minorPayload = {
      ...basePayload,
      consent: {
        ...basePayload.consent,
        personConsentStatus: "yes",
        isMinor: true,
        guardianConfirmed: true,
        // missing guardianName, guardianRelationship, guardianMethod
      },
    };

    const res2 = await storiesSubmitHandler(
      new Request("https://corkfolk.test/api/boards/test-board/stories", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer tok" },
        body: JSON.stringify(minorPayload),
      }),
      ctx
    );
    expect(res2.status).toBe(400);
  });

  it("allows contributors to GET/PATCH only their own stories, never DELETE, and returns 403 NOT_STORY_OWNER otherwise", async () => {
    let activeUser = "contrib-1";
    const auditActions: unknown[] = [];
    const purgedTags: string[][] = [];
    setCachePurgerForTests(async (tags) => {
      purgedTags.push(tags);
    });
    setJwtVerifierForTests(async () => ({
      sub: activeUser,
      email: `${activeUser}@example.com`,
      email_verified: true,
      name: activeUser,
    }));

    setDbPoolForTests({
      connect: async (): Promise<DbClient & { release(): void }> => ({
        release() {},
        async query<T extends Record<string, unknown>>(sql: string, params?: unknown[]) {
          const s = sql.replace(/\s+/g, " ").trim();
          if (s.startsWith("INSERT INTO public.accounts")) {
            return {
              rows: [{ user_id: activeUser, email: `${activeUser}@example.com`, display_name: activeUser, plan_tier: "free", status: "active", email_verified: true } as unknown as T],
              rowCount: 1,
            };
          }
          if (s.includes("FROM public.stories s JOIN public.boards b")) {
            return {
              rows: [{
                id: STORY_ID,
                board_id: BOARD_ID,
                board_slug: "test-board",
                board_title: "Test Board",
                role_slug: "member",
                status: "published",
                quote: "Original quote",
                teaser: null,
                full_story: "Original story",
                byline: "Ada",
                place_name: "Lisbon",
                country_name: "Portugal",
                country_iso: "PT",
                region: "Europe",
                photo_caption: null,
                youtube_id: null,
                card_shape: "shape-notebook",
                created_by: "contrib-1",
              } as unknown as T],
              rowCount: 1,
            };
          }
          if (s.includes("FROM public.stories WHERE id = $1")) {
            return {
              rows: [{ id: STORY_ID, board_id: BOARD_ID, media_id: null, created_by: "contrib-1" } as unknown as T],
              rowCount: 1,
            };
          }
          if (s.includes("FROM public.board_members")) {
            return { rows: [], rowCount: 0 };
          }
          if (s.startsWith("INSERT INTO public.audit_log")) {
            auditActions.push(params?.[2]);
            return { rows: [], rowCount: 1 };
          }
          if (s.includes("UPDATE public.stories")) {
            return { rows: [{ id: STORY_ID, status: "pending_review" } as unknown as T], rowCount: 1 };
          }
          if (s.includes("DELETE FROM public.stories")) {
            return { rows: [{ id: STORY_ID } as unknown as T], rowCount: 1 };
          }
          if (s.includes("UPDATE public.boards")) {
            return { rows: [], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
    });

    // Owner of story (contrib-1) can GET and PATCH
    const getOwn = await storiesOwnHandler(
      new Request(`https://corkfolk.test/api/stories/${STORY_ID}`, {
        method: "GET",
        headers: { Authorization: "Bearer tok" },
      }),
      ctx
    );
    expect(getOwn.status).toBe(200);

    const patchOwn = await storiesOwnHandler(
      new Request(`https://corkfolk.test/api/stories/${STORY_ID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: "Bearer tok" },
        body: JSON.stringify({ quote: "Updated quote" }),
      }),
      ctx
    );
    expect(patchOwn.status).toBe(200);
    const patchBody = await patchOwn.json();
    expect(patchBody.story.status).toBe("pending_review");
    expect(auditActions).toContain("story.contributor_edit");
    // Editing a published story takes it off the board, so its cached board is purged.
    expect(purgedTags).toEqual([[`board-${BOARD_ID}`]]);

    const badIso = await storiesOwnHandler(
      new Request(`https://corkfolk.test/api/stories/${STORY_ID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: "Bearer tok" },
        body: JSON.stringify({ countryIso: "Portugal" }),
      }),
      ctx
    );
    expect(badIso.status).toBe(400);

    // Different contributor (contrib-2) gets 403 NOT_STORY_OWNER on GET, PATCH, and 403 on DELETE
    activeUser = "contrib-2";
    const getOther = await storiesOwnHandler(
      new Request(`https://corkfolk.test/api/stories/${STORY_ID}`, {
        method: "GET",
        headers: { Authorization: "Bearer tok" },
      }),
      ctx
    );
    expect(getOther.status).toBe(403);
    const getOtherBody = await getOther.json();
    expect(getOtherBody.error.code).toBe("NOT_STORY_OWNER");
    // The refusal must not leak any story details.
    const leaked = JSON.stringify(getOtherBody);
    for (const secret of ["Original quote", "Original story", "Ada", "Lisbon", "Portugal", "Europe", "Test Board", "test-board"]) {
      expect(leaked).not.toContain(secret);
    }
    expect(getOtherBody.error.details).toBeUndefined();

    const patchOther = await storiesOwnHandler(
      new Request(`https://corkfolk.test/api/stories/${STORY_ID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: "Bearer tok" },
        body: JSON.stringify({ quote: "Hijack" }),
      }),
      ctx
    );
    expect(patchOther.status).toBe(403);

    const delOther = await storiesDeleteHandler(
      new Request(`https://corkfolk.test/api/stories/${STORY_ID}`, {
        method: "DELETE",
        headers: { Authorization: "Bearer tok" },
      }),
      ctx
    );
    expect([403, 404]).toContain(delOther.status);

    // Contributors cannot delete, even their own story (managers only).
    activeUser = "contrib-1";
    const delOwn = await storiesDeleteHandler(
      new Request(`https://corkfolk.test/api/stories/${STORY_ID}`, {
        method: "DELETE",
        headers: { Authorization: "Bearer tok" },
      }),
      ctx
    );
    expect([403, 404]).toContain(delOwn.status);
  });
});
