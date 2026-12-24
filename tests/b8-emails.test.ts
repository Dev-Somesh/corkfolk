import type { Context } from "@netlify/functions";
import { afterEach, describe, expect, it } from "vitest";
import { setJwtVerifierForTests } from "../netlify/functions/_lib/auth";
import { setDbPoolForTests, type DbClient } from "../netlify/functions/_lib/db";
import {
  resetRateLimitsForTests,
  setRateLimiterForTests,
  setTurnstileVerifierForTests,
} from "../netlify/functions/_lib/turnstile";
import {
  sendChangesRequestedEmail,
  sendEarlyAccessConfirmationEmail,
  sendEarlyAccessInviteEmail,
  sendNewStoryForReviewEmail,
  sendStoryDeclinedEmail,
  sendStorySubmittedEmail,
  setEmailSenderForTests,
  type EmailPayload,
} from "../netlify/functions/_lib/email";
import earlyAccessHandler from "../netlify/functions/early-access";
import storiesReviewHandler from "../netlify/functions/stories-review";
import storiesSubmitHandler from "../netlify/functions/stories-submit";

const ctx = {} as Context;

describe("B8: Beta transactional emails and triggers", () => {
  const savedSalt = process.env.IP_HASH_SALT;

  afterEach(() => {
    setEmailSenderForTests(null);
    setDbPoolForTests(null);
    setJwtVerifierForTests(null);
    setTurnstileVerifierForTests(null);
    setRateLimiterForTests(null);
    resetRateLimitsForTests();
    if (savedSalt === undefined) delete process.env.IP_HASH_SALT;
    else process.env.IP_HASH_SALT = savedSalt;
  });

  it("renders all 6 new beta templates with plain text, escaping, and no tracking", async () => {
    const sent: EmailPayload[] = [];
    setEmailSenderForTests(async (p) => {
      sent.push(p);
      return { sent: true, id: `id-${sent.length}` };
    });

    await sendStorySubmittedEmail({
      to: "contrib@example.com",
      byline: "Maya <script>",
      boardTitle: "Oak & Elm",
      boardUrl: "https://corkfolk.com/b/oak",
    });
    await sendNewStoryForReviewEmail({
      to: "owner@example.com",
      byline: "Maya",
      boardTitle: "Oak & Elm",
      quote: 'Quote with "quotes" & <tag>',
      adminUrl: "https://corkfolk.com/b/oak/admin",
    });
    await sendChangesRequestedEmail({
      to: "contrib@example.com",
      byline: "Maya",
      boardTitle: "Oak & Elm",
      note: "Please clarify <b>date</b>",
    });
    await sendStoryDeclinedEmail({
      to: "contrib@example.com",
      byline: "Maya",
      boardTitle: "Oak & Elm",
      reason: "Duplicate <img src=x>",
    });
    await sendEarlyAccessConfirmationEmail({
      to: "waitlist@example.com",
      name: "Sam <test>",
    });
    await sendEarlyAccessInviteEmail({
      to: "waitlist@example.com",
      name: "Sam",
      signInUrl: "https://corkfolk.com/login.html",
    });

    expect(sent.map((m) => m.template)).toEqual([
      "story-submitted",
      "new-story-for-review",
      "changes-requested",
      "story-declined",
      "early-access-confirmation",
      "early-access-invite",
    ]);

    for (const msg of sent) {
      expect(msg.text.length).toBeGreaterThan(40);
      expect(msg.html).toContain("You got this email because");
      expect(msg.text).toContain("You got this email because");
      expect(msg.html).not.toContain("\u2014");
      expect(msg.text).not.toContain("\u2014");
      expect(msg.html).not.toContain("<script>");
      expect(msg.html).not.toContain("<img src=x>");
    }

    expect(sent[1].html).toContain("Owner or Editor");
    expect(sent[2].text).toContain("Reply to this email");
    expect(sent[2].html).not.toContain("/submit");
  });

  it("early-access handler sends early-access-confirmation only on first signup for an address", async () => {
    process.env.IP_HASH_SALT = "test-salt-value-at-least-32-chars-long";
    setTurnstileVerifierForTests(() => true);
    setRateLimiterForTests(async () => {});
    const sent: EmailPayload[] = [];
    setEmailSenderForTests(async (p) => {
      sent.push(p);
      return { sent: true, id: `ea-${sent.length}` };
    });

    let seenOnce = false;
    setDbPoolForTests({
      connect: async (): Promise<DbClient & { release(): void }> => ({
        release() {},
        async query<T extends Record<string, unknown>>(sql: string) {
          if (sql.includes("consume_rate_limit")) {
            return { rows: [{ allowed: true, current_count: 1 }] as unknown as T[], rowCount: 1 };
          }
          if (sql.includes("INSERT INTO public.early_access_signups")) {
            const isFirst = !seenOnce;
            seenOnce = true;
            return {
              rows: [{ id: "ea-uuid-1", created_at: "2026-12-23T10:00:00Z", is_first_signup: isFirst }] as unknown as T[],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
    });

    const res1 = await earlyAccessHandler(
      new Request("https://corkfolk.test/api/early-access", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "sam@example.com",
          name: "Sam",
          audience: "Neighborhood",
        }),
      }),
      ctx
    );
    expect(res1.status).toBe(201);
    expect(sent).toHaveLength(1);
    expect(sent[0].template).toBe("early-access-confirmation");
    expect(sent[0].to).toBe("sam@example.com");

    const res2 = await earlyAccessHandler(
      new Request("https://corkfolk.test/api/early-access", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "SAM@example.com",
          name: "Sam",
          audience: "Neighborhood",
        }),
      }),
      ctx
    );
    expect(res2.status).toBe(201);
    expect(sent).toHaveLength(1);
  });

  it("stories-submit sends story-submitted to contributor and new-story-for-review to board owners/admins", async () => {
    process.env.IP_HASH_SALT = "test-salt-value-at-least-32-chars-long";
    setTurnstileVerifierForTests(() => true);
    setRateLimiterForTests(async () => {});
    const sent: EmailPayload[] = [];
    setEmailSenderForTests(async (p) => {
      sent.push(p);
      return { sent: true, id: `sub-${sent.length}` };
    });

    const boardId = "10000000-0000-4000-8000-000000000001";
    const storyId = "20000000-0000-4000-8000-000000000001";

    setDbPoolForTests({
      connect: async (): Promise<DbClient & { release(): void }> => ({
        release() {},
        async query<T extends Record<string, unknown>>(sql: string) {
          if (sql.includes("consume_rate_limit")) {
            return { rows: [{ allowed: true, current_count: 1 }] as unknown as T[], rowCount: 1 };
          }
          if (sql.includes("FROM public.boards b") && sql.includes("WHERE b.slug = $1")) {
            return {
              rows: [
                {
                  id: boardId,
                  slug: "oak-block",
                  status: "active",
                  created_by: "owner-1",
                  owner_status: "active",
                },
              ] as unknown as T[],
              rowCount: 1,
            };
          }
          if (sql.includes("UPDATE public.invite_links")) {
            return {
              rows: [{ id: "inv-1" }] as unknown as T[],
              rowCount: 1,
            };
          }
          if (sql.includes("FROM public.board_roles")) {
            return { rows: [{ slug: "volunteer" }] as unknown as T[], rowCount: 1 };
          }
          if (sql.includes("FROM public.boards WHERE id = $1 FOR UPDATE")) {
            return {
              rows: [{ id: boardId, created_by: "owner-1", status: "active", story_count: 0, story_limit: 50 }] as unknown as T[],
              rowCount: 1,
            };
          }
          if (sql.includes("FROM public.accounts")) {
            return {
              rows: [{ user_id: "owner-1", email: "owner@example.com", status: "active", plan: "free", max_stories_per_board: null }] as unknown as T[],
              rowCount: 1,
            };
          }
          if (sql.includes("INSERT INTO public.stories")) {
            return {
              rows: [
                {
                  id: storyId,
                  board_id: boardId,
                  role_slug: "volunteer",
                  status: "pending_review",
                  quote: "We planted twelve trees.",
                  teaser: null,
                  full_story: null,
                  byline: "Samir",
                  place_name: "Oak Block",
                  country_name: null,
                  country_iso: null,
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
                  invite_link_id: "inv-1",
                  published_at: null,
                  created_at: "2026-12-23T10:00:00Z",
                },
              ] as unknown as T[],
              rowCount: 1,
            };
          }
          if (sql.includes("SELECT title FROM public.boards WHERE id = $1")) {
            return { rows: [{ title: "Oak Block Stories" }] as unknown as T[], rowCount: 1 };
          }
          if (sql.includes("FROM public.board_members bm") && sql.includes("a.email")) {
            return { rows: [{ email: "owner@example.com" }] as unknown as T[], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
    });

    const res = await storiesSubmitHandler(
      new Request("https://corkfolk.test/api/boards/oak-block/stories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roleSlug: "volunteer",
          quote: "We planted twelve trees.",
          byline: "Samir",
          placeName: "Oak Block",
          region: "Americas",
          inviteToken: "valid-invite-token-12345",
          consent: {
            shareStory: true,
            shareName: true,
            shareMedia: true,
            reviewedWording: true,
            noPrivateDetails: true,
            personConsentStatus: "yes",
            contactEmail: "samir@example.com",
          },
        }),
      }),
      ctx
    );

    expect(res.status).toBe(201);
    expect(sent.map((m) => [m.template, m.to])).toEqual([
      ["story-submitted", "samir@example.com"],
      ["new-story-for-review", "owner@example.com"],
    ]);
  });

  it("stories-review sends story-published, changes-requested, and story-declined emails", async () => {
    const sent: EmailPayload[] = [];
    setEmailSenderForTests(async (p) => {
      sent.push(p);
      return { sent: true, id: `rev-${sent.length}` };
    });

    setJwtVerifierForTests(async () => ({
      sub: "owner-1",
      email: "owner@example.com",
      email_verified: true,
      name: "Maya",
    }));

    const storyId = "20000000-0000-4000-8000-000000000001";
    const boardId = "10000000-0000-4000-8000-000000000001";

    const updateParams: unknown[][] = [];
    const makeDb = (
      newStatus: string,
      initialStatus = "pending_review",
      hasAccount = false,
      lastAuditAction: string | null = null
    ) => ({
      connect: async (): Promise<DbClient & { release(): void }> => ({
        release() {},
        async query<T extends Record<string, unknown>>(sql: string, params?: unknown[]) {
          if (sql.includes("UPDATE public.stories")) updateParams.push(params ?? []);
          if (sql.includes("SELECT action FROM public.audit_log")) {
            return {
              rows: (lastAuditAction ? [{ action: lastAuditAction }] : []) as unknown as T[],
              rowCount: lastAuditAction ? 1 : 0,
            };
          }
          if (sql.includes("bm.role AS member_role")) {
            return {
              rows: [
                {
                  id: boardId,
                  slug: "oak-block",
                  title: "Oak Block Stories",
                  status: "active",
                  visibility: "public",
                  created_by: "owner-1",
                  story_count: 1,
                  media_count: 0,
                  storage_bytes_used: 0,
                  egress_bytes_month: 0,
                  member_role: "owner",
                  owner_status: "active",
                },
              ] as unknown as T[],
              rowCount: 1,
            };
          }
          if (sql.includes("public.accounts")) {
            return {
              rows: [{ user_id: "owner-1", email: "owner@example.com", display_name: "Maya", status: "active" }] as unknown as T[],
              rowCount: 1,
            };
          }
          if (sql.includes("FROM public.stories") && sql.includes("WHERE id = $1")) {
            return {
              rows: [
                {
                  id: storyId,
                  board_id: boardId,
                  role_slug: "volunteer",
                  status: initialStatus,
                  quote: "Quote",
                  teaser: null,
                  full_story: null,
                  byline: "Samir",
                  place_name: "Oak Block",
                  country_name: null,
                  country_iso: null,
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
                  reviewed_by: null,
                  reviewed_at: null,
                  published_at: null,
                  created_at: "2026-12-23T10:00:00Z",
                  updated_at: "2026-12-23T10:00:00Z",
                },
              ] as unknown as T[],
              rowCount: 1,
            };
          }
          if (sql.includes("SELECT is_minor, guardian_confirmed")) {
            return { rows: [{ is_minor: false, guardian_confirmed: false }] as unknown as T[], rowCount: 1 };
          }
          if (sql.includes("UPDATE public.stories")) {
            return {
              rows: [
                {
                  id: storyId,
                  board_id: boardId,
                  role_slug: "volunteer",
                  status: newStatus,
                  quote: "Quote",
                  teaser: null,
                  full_story: null,
                  byline: "Samir",
                  place_name: "Oak Block",
                  country_name: null,
                  country_iso: null,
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
                  reviewed_by: "owner-1",
                  reviewed_at: "2026-12-23T10:05:00Z",
                  published_at: newStatus === "published" ? "2026-12-23T10:05:00Z" : null,
                  created_at: "2026-12-23T10:00:00Z",
                  updated_at: "2026-12-23T10:05:00Z",
                },
              ] as unknown as T[],
              rowCount: 1,
            };
          }
          if (sql.includes("SELECT cr.contact_email")) {
            return {
              rows: [
                {
                  contact_email: "samir@example.com",
                  board_title: "Oak Block Stories",
                  board_slug: "oak-block",
                  has_account: hasAccount,
                },
              ] as unknown as T[],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
    });

    setDbPoolForTests(makeDb("published"));
    const r1 = await storiesReviewHandler(
      new Request(`https://corkfolk.test/api/stories/${storyId}/review`, {
        method: "POST",
        headers: { Authorization: "Bearer tok", "Content-Type": "application/json" },
        body: JSON.stringify({ action: "approve" }),
      }),
      ctx
    );
    expect(r1.status).toBe(200);

    setDbPoolForTests(makeDb("pending_review"));
    const r2 = await storiesReviewHandler(
      new Request(`https://corkfolk.test/api/stories/${storyId}/review`, {
        method: "POST",
        headers: { Authorization: "Bearer tok", "Content-Type": "application/json" },
        body: JSON.stringify({ action: "request_changes", note: "Add neighborhood name." }),
      }),
      ctx
    );
    expect(r2.status).toBe(200);
    // Ask for changes sends the story back to the review queue, never to draft.
    expect(updateParams.at(-1)).toContain("pending_review");
    expect(updateParams.at(-1)).not.toContain("draft");

    // Asking again with nothing in between is refused (409) and must NOT send another email.
    setDbPoolForTests(makeDb("pending_review", "pending_review", false, "story.request_changes"));
    const r2Repeat = await storiesReviewHandler(
      new Request(`https://corkfolk.test/api/stories/${storyId}/review`, {
        method: "POST",
        headers: { Authorization: "Bearer tok", "Content-Type": "application/json" },
        body: JSON.stringify({ action: "request_changes", note: "Add neighborhood name." }),
      }),
      ctx
    );
    expect(r2Repeat.status).toBe(409);
    expect(((await r2Repeat.json()) as { error: { code: string } }).error.code).toBe("CONFLICT");

    setDbPoolForTests(makeDb("rejected"));
    const r3 = await storiesReviewHandler(
      new Request(`https://corkfolk.test/api/stories/${storyId}/review`, {
        method: "POST",
        headers: { Authorization: "Bearer tok", "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reject", reason: "Duplicate story." }),
      }),
      ctx
    );
    expect(r3.status).toBe(200);

    expect(sent.map((m) => [m.template, m.to])).toEqual([
      ["story-published", "samir@example.com"],
      ["changes-requested", "samir@example.com"],
      ["story-declined", "samir@example.com"],
    ]);
    expect(sent[1].text).toContain("Add neighborhood name.");
    expect(sent[1].text).toContain("Reply to this email");
    expect(sent[1].text).not.toContain("/submit?edit=");
    expect(sent[2].text).toContain("Duplicate story.");
    expect(sent[2].text).toContain("reply to this email");
    expect(sent[2].text).not.toContain("/submit?edit=");

    // Contributors with an account get a link to their own story instead.
    sent.length = 0;
    setDbPoolForTests(makeDb("pending_review", "pending_review", true));
    await storiesReviewHandler(
      new Request(`https://corkfolk.test/api/stories/${storyId}/review`, {
        method: "POST",
        headers: { Authorization: "Bearer tok", "Content-Type": "application/json" },
        body: JSON.stringify({ action: "request_changes", note: "Add a date." }),
      }),
      ctx
    );
    setDbPoolForTests(makeDb("rejected", "pending_review", true));
    await storiesReviewHandler(
      new Request(`https://corkfolk.test/api/stories/${storyId}/review`, {
        method: "POST",
        headers: { Authorization: "Bearer tok", "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reject", reason: "Off topic." }),
      }),
      ctx
    );
    expect(sent.map((m) => m.template)).toEqual(["changes-requested", "story-declined"]);
    for (const msg of sent) {
      expect(msg.text).toContain(`/b/oak-block/submit?edit=${storyId}`);
      expect(msg.html).toContain(`/b/oak-block/submit?edit=${storyId}`);
    }
  });

  it("early-access invite uses the agreed beta wording", async () => {
    const sent: EmailPayload[] = [];
    setEmailSenderForTests(async (p) => {
      sent.push(p);
      return { sent: true, id: "id-1" };
    });
    await sendEarlyAccessInviteEmail({ to: "waitlist@example.com", signInUrl: "https://corkfolk.com/login.html" });
    const msg = sent[0];
    expect(msg.text).toContain("You're invited to the Corkfolk beta. Sign in with this email address to get started.");
    for (const body of [msg.text, msg.html, msg.subject]) {
      expect(body.toLowerCase()).not.toContain("spot is ready");
      expect(body.toLowerCase()).not.toContain("first workspace");
    }
  });
});
