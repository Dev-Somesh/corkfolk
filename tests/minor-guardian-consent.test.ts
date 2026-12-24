import type { Context } from "@netlify/functions";
import { afterEach, describe, expect, it } from "vitest";
import { setJwtVerifierForTests } from "../netlify/functions/_lib/auth";
import { setDbPoolForTests, type DbClient } from "../netlify/functions/_lib/db";
import { setTurnstileVerifierForTests } from "../netlify/functions/_lib/turnstile";
import storiesReviewHandler from "../netlify/functions/stories-review";
import storiesSubmitHandler from "../netlify/functions/stories-submit";

const ctx = {} as Context;
const BOARD_ID = "10000000-0000-4000-8000-000000000001";
const STORY_ID = "20000000-0000-4000-8000-000000000002";

describe("G7: Minor and guardian consent enforcement (submit + publish)", () => {
  const savedSalt = process.env.IP_HASH_SALT;

  afterEach(() => {
    setJwtVerifierForTests(null);
    setDbPoolForTests(null);
    setTurnstileVerifierForTests(null);
    if (savedSalt === undefined) delete process.env.IP_HASH_SALT;
    else process.env.IP_HASH_SALT = savedSalt;
  });

  it("blocks submission when isMinor=true and guardianConfirmed=false, and blocks approval if consent_records lacks guardian confirmation", async () => {
    process.env.IP_HASH_SALT = "test-salt-value-at-least-32-chars-long";
    setTurnstileVerifierForTests(() => true);

    setJwtVerifierForTests(async () => ({
      sub: "owner-1",
      email: "owner@example.com",
      email_verified: true,
      name: "Owner",
    }));

    let consentState = { is_minor: true, guardian_confirmed: false };

    setDbPoolForTests({
      connect: async (): Promise<DbClient & { release(): void }> => ({
        release() {},
        async query<T extends Record<string, unknown>>(sql: string) {
          const s = sql.replace(/\s+/g, " ").trim();
          if (s.startsWith("INSERT INTO public.accounts")) {
            return {
              rows: [
                {
                  user_id: "owner-1",
                  email: "owner@example.com",
                  display_name: "Owner",
                  plan_tier: "free",
                  status: "active",
                  email_verified: true,
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          if (s.includes("FROM public.stories WHERE id = $1")) {
            return {
              rows: [
                {
                  id: STORY_ID,
                  board_id: BOARD_ID,
                  role_slug: "student",
                  status: "pending_review",
                  quote: "Quote",
                  teaser: "Teaser",
                  full_story: "Full story",
                  byline: "Student",
                  place_name: "Oak School",
                  country_name: "Canada",
                  country_iso: "CA",
                  region: "North America",
                  lat: null,
                  lng: null,
                  media_id: null,
                  external_img: null,
                  photo_caption: null,
                  youtube_id: null,
                  card_shape: "shape-notebook",
                  card_tape: "t0",
                  card_width: 240,
                  reviewed_by: null,
                  reviewed_at: null,
                  published_at: null,
                  created_at: new Date().toISOString(),
                  updated_at: new Date().toISOString(),
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          if (s.includes("FROM public.boards b") && (s.includes("public.accounts a") || s.includes("AS ws_role"))) {
            return {
              rows: [
                {
                  id: BOARD_ID,
                  slug: "oak-school",
                  status: "active",
                  created_by: "owner-1",
                  owner_status: "active",
                  member_role: "owner",
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          if (s.includes("SELECT is_minor, guardian_confirmed FROM public.consent_records")) {
            return { rows: [consentState as unknown as T], rowCount: 1 };
          }
          if (s.startsWith("UPDATE public.stories SET")) {
            return {
              rows: [
                {
                  id: STORY_ID,
                  board_id: BOARD_ID,
                  role_slug: "student",
                  status: "published",
                  quote: "Quote",
                  teaser: "Teaser",
                  full_story: "Full story",
                  byline: "Student",
                  place_name: "Oak School",
                  country_name: "Canada",
                  country_iso: "CA",
                  region: "North America",
                  lat: null,
                  lng: null,
                  media_id: null,
                  external_img: null,
                  photo_caption: null,
                  youtube_id: null,
                  card_shape: "shape-notebook",
                  card_tape: "t0",
                  card_width: 240,
                  reviewed_by: "owner-1",
                  reviewed_at: new Date().toISOString(),
                  published_at: new Date().toISOString(),
                  created_at: new Date().toISOString(),
                  updated_at: new Date().toISOString(),
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
    });

    // 1. Submit API rejects isMinor=true without guardianConfirmed=true
    const badSubmit = await storiesSubmitHandler(
      new Request("https://corkfolk.test/api/boards/oak-school/stories", {
        method: "POST",
        headers: {
          Authorization: "Bearer jwt",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          roleSlug: "student",
          quote: "Our science fair project",
          byline: "Alex",
          placeName: "Oak School",
          region: "North America",
          consent: {
            subjectName: "Alex",
            isMinor: true,
            guardianConfirmed: false,
            checklist: {
              story: true,
              photo: true,
              location: true,
              editRight: true,
              noViolation: true,
            },
          },
        }),
      }),
      ctx
    );
    expect(badSubmit.status).toBe(400);

    // 2. Review API refuses to publish if consent_records has is_minor=true & guardian_confirmed=false
    const blockedApprove = await storiesReviewHandler(
      new Request(`https://corkfolk.test/api/stories/${STORY_ID}/review`, {
        method: "POST",
        headers: {
          Authorization: "Bearer jwt",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ action: "approve" }),
      }),
      ctx
    );
    expect(blockedApprove.status).toBe(422);

    // 3. Once guardian_confirmed=true, approval succeeds
    consentState = { is_minor: true, guardian_confirmed: true };
    const okApprove = await storiesReviewHandler(
      new Request(`https://corkfolk.test/api/stories/${STORY_ID}/review`, {
        method: "POST",
        headers: {
          Authorization: "Bearer jwt",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ action: "approve" }),
      }),
      ctx
    );
    expect(okApprove.status).toBe(200);
  });
});
