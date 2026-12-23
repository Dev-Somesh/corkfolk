import type { Context } from "@netlify/functions";
import { afterEach, describe, expect, it } from "vitest";
import { setJwtVerifierForTests } from "../netlify/functions/_lib/auth";
import { setDbPoolForTests, type DbClient } from "../netlify/functions/_lib/db";
import { setEmailSenderForTests, type EmailPayload } from "../netlify/functions/_lib/email";
import {
  resetRateLimitsForTests,
  setRateLimiterForTests,
  setTurnstileVerifierForTests,
} from "../netlify/functions/_lib/turnstile";
import takedownHandler from "../netlify/functions/takedown-request";

const ctx = {} as Context;
const BOARD_ID = "10000000-0000-4000-8000-000000000001";
const STORY_ID = "20000000-0000-4000-8000-000000000002";
const TD_ID = "30000000-0000-4000-8000-000000000003";

describe("G6: Public takedown request, owner notification, and admin resolution", () => {
  const savedSalt = process.env.IP_HASH_SALT;

  afterEach(() => {
    setJwtVerifierForTests(null);
    setDbPoolForTests(null);
    setEmailSenderForTests(null);
    setTurnstileVerifierForTests(null);
    setRateLimiterForTests(null);
    resetRateLimitsForTests();
    if (savedSalt === undefined) delete process.env.IP_HASH_SALT;
    else process.env.IP_HASH_SALT = savedSalt;
  });

  it("creates a takedown request with Turnstile + rate limit, emails requester and owner, and lets editor resolve", async () => {
    process.env.IP_HASH_SALT = "test-salt-value-at-least-32-chars-long";
    setTurnstileVerifierForTests((tok) => tok === "valid-ts");
    setRateLimiterForTests(async () => {});

    const sentEmails: EmailPayload[] = [];
    setEmailSenderForTests(async (p) => {
      sentEmails.push(p);
      return { sent: true, id: `msg-${sentEmails.length}` };
    });

    const takedowns: Array<Record<string, unknown>> = [];

    setJwtVerifierForTests(async (token) => {
      if (token === "owner-jwt") {
        return { sub: "owner-1", email: "owner@example.com", email_verified: true, name: "Owner" };
      }
      return null;
    });

    setDbPoolForTests({
      connect: async (): Promise<DbClient & { release(): void }> => ({
        release() {},
        async query<T extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
          const s = sql.replace(/\s+/g, " ").trim();
          if (s.includes("FROM public.boards b") && s.includes("public.accounts a")) {
            return {
              rows: [
                {
                  id: BOARD_ID,
                  slug: "harborview",
                  title: "Harborview",
                  status: "active",
                  created_by: "owner-1",
                  owner_status: "active",
                  member_role: "owner",
                  owner_email: "owner@example.com",
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          if (s.includes("FROM public.stories WHERE id = $1::uuid")) {
            return { rows: [{ id: STORY_ID } as unknown as T], rowCount: 1 };
          }
          if (s.startsWith("INSERT INTO public.takedown_requests")) {
            const row = {
              id: TD_ID,
              board_id: String(params[0]),
              story_id: params[1] ? String(params[1]) : null,
              requester_email: String(params[2]),
              requester_name: params[3] ? String(params[3]) : null,
              request_type: String(params[4]),
              reason: String(params[5]),
              status: "open",
              resolved_by: null,
              resolved_at: null,
              created_at: new Date().toISOString(),
            };
            takedowns.push(row);
            return { rows: [row as unknown as T], rowCount: 1 };
          }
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
          if (s.includes("FROM public.boards WHERE slug = $1") || s.includes("FROM public.boards WHERE id = $1")) {
            return {
              rows: [{ id: BOARD_ID, slug: "harborview", status: "active", created_by: "owner-1" } as unknown as T],
              rowCount: 1,
            };
          }
          if (s.includes("FROM public.board_members")) {
            return { rows: [{ role: "owner" } as unknown as T], rowCount: 1 };
          }
          if (s.includes("FROM public.takedown_requests WHERE board_id = $1::uuid")) {
            return { rows: takedowns as unknown as T[], rowCount: takedowns.length };
          }
          if (s.includes("FROM public.takedown_requests tr JOIN public.boards b")) {
            return {
              rows: [{ ...takedowns[0], board_title: "Harborview" } as unknown as T],
              rowCount: 1,
            };
          }
          if (s.startsWith("UPDATE public.takedown_requests SET status")) {
            takedowns[0].status = params[1];
            return { rows: [takedowns[0] as unknown as T], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
    });

    // 1. Public submission requires Turnstile
    const badTs = await takedownHandler(
      new Request("https://corkfolk.test/api/takedown-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          boardSlug: "harborview",
          storyId: STORY_ID,
          requesterEmail: "person@example.com",
          requestType: "removal",
          reason: "Please remove my story",
        }),
      }),
      ctx
    );
    expect(badTs.status).toBe(403);

    // 2. Valid submission creates request + emails requester & owner
    const okRes = await takedownHandler(
      new Request("https://corkfolk.test/api/takedown-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          boardSlug: "harborview",
          storyId: STORY_ID,
          requesterEmail: "person@example.com",
          requestType: "removal",
          reason: "Please remove my story",
          turnstileToken: "valid-ts",
        }),
      }),
      ctx
    );
    expect(okRes.status).toBe(201);
    expect(sentEmails.map((e) => e.template)).toEqual([
      "takedown-confirmation",
      "takedown-owner-notice",
    ]);

    // 3. Board owner lists and resolves takedown request
    const listRes = await takedownHandler(
      new Request("https://corkfolk.test/api/boards/harborview/takedowns", {
        method: "GET",
        headers: { Authorization: "Bearer owner-jwt" },
      }),
      ctx
    );
    const listBody = await listRes.clone().text();
    expect(listRes.status, listBody).toBe(200);
    const listData = (await listRes.json()) as { takedowns: unknown[] };
    expect(listData.takedowns).toHaveLength(1);

    const resolveRes = await takedownHandler(
      new Request(`https://corkfolk.test/api/takedowns/${TD_ID}/resolve`, {
        method: "POST",
        headers: {
          Authorization: "Bearer owner-jwt",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ status: "resolved" }),
      }),
      ctx
    );
    expect(resolveRes.status).toBe(200);
    expect(sentEmails[2].template).toBe("takedown-confirmation");
  });
});
