import type { Context } from "@netlify/functions";
import { afterEach, describe, expect, it } from "vitest";
import { setJwtVerifierForTests } from "../netlify/functions/_lib/auth";
import { setCachePurgerForTests } from "../netlify/functions/_lib/cache";
import superadminTakedownsHandler from "../netlify/functions/superadmin-takedowns";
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
  const savedSuperAdmins = process.env.SUPERADMIN_USER_IDS;

  afterEach(() => {
    setJwtVerifierForTests(null);
    setCachePurgerForTests(null);
    if (savedSuperAdmins === undefined) delete process.env.SUPERADMIN_USER_IDS;
    else process.env.SUPERADMIN_USER_IDS = savedSuperAdmins;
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
          if (s.includes("FROM public.boards WHERE slug = $1") || s.includes("FROM public.boards WHERE id = $1") || (s.includes("FROM public.boards b") && (s.includes("b.id = $1") || s.includes("AS ws_role")))) {
            return {
              rows: [{
                id: BOARD_ID,
                slug: "harborview",
                status: "active",
                created_by: "owner-1",
                owner_status: "active",
                member_role: "owner",
              } as unknown as T],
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

  it("supports B5 storyLink parsing, owner hide/keep/reply actions, and Super Admin queue decisions", async () => {
    process.env.IP_HASH_SALT = "test-salt-value-at-least-32-chars-long";
    setTurnstileVerifierForTests(() => true);
    setRateLimiterForTests(async () => {});
    process.env.SUPERADMIN_USER_IDS = "sa-1";

    const sentEmails: EmailPayload[] = [];
    setEmailSenderForTests(async (p) => {
      sentEmails.push(p);
      return { sent: true, id: `msg-${sentEmails.length}` };
    });

    setJwtVerifierForTests(async (token) => {
      if (token === "owner-jwt") {
        return { sub: "owner-1", email: "owner@example.com", email_verified: true, name: "Owner" };
      }
      if (token === "sa-jwt") {
        return { sub: "sa-1", email: "sa@example.com", email_verified: true, name: "Super Admin" };
      }
      return null;
    });

    const auditActions: string[] = [];
    const platformAuditActions: string[] = [];
    let storyStatus = "published";
    const tdRow: Record<string, unknown> = {
      id: TD_ID,
      board_id: BOARD_ID,
      board_slug: "harborview",
      board_title: "Harborview",
      story_id: STORY_ID,
      story_quote: "A community story",
      story_byline: "Alex",
      story_status: "published",
      requester_email: "person@example.com",
      requester_name: "Alex",
      about_person: "Alex",
      story_link: `https://corkfolk.test/board.html?b=harborview&story=${STORY_ID}`,
      request_type: "removal",
      reason: "Please take this down",
      status: "open",
      owner_decision: null,
      resolution_note: null,
      resolved_role: null,
      resolved_by: null,
      resolved_at: null,
      due_at: new Date(Date.now() + 48 * 3600 * 1000).toISOString(),
      created_at: new Date().toISOString(),
    };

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
            return { rows: [tdRow as unknown as T], rowCount: 1 };
          }
          if (s.startsWith("INSERT INTO public.accounts")) {
            const uid = String(params[0] || "owner-1");
            return {
              rows: [
                {
                  user_id: uid,
                  email: uid === "sa-1" ? "sa@example.com" : "owner@example.com",
                  display_name: "User",
                  plan_tier: "free",
                  status: "active",
                  email_verified: true,
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          if (s.includes("FROM public.boards WHERE slug = $1") || s.includes("FROM public.boards WHERE id = $1") || (s.includes("FROM public.boards b") && (s.includes("b.id = $1") || s.includes("AS ws_role")))) {
            return {
              rows: [{
                id: BOARD_ID,
                slug: "harborview",
                status: "active",
                created_by: "owner-1",
                owner_status: "active",
                member_role: "owner",
              } as unknown as T],
              rowCount: 1,
            };
          }
          if (s.includes("FROM public.board_members")) {
            return { rows: [{ role: "owner" } as unknown as T], rowCount: 1 };
          }
          if (s.includes("FROM public.takedown_requests tr JOIN public.boards b")) {
            return { rows: [tdRow as unknown as T], rowCount: 1 };
          }
          if (s.startsWith("UPDATE public.stories SET status = 'archived'")) {
            storyStatus = "archived";
            return { rows: [], rowCount: 1 };
          }
          if (s.startsWith("UPDATE public.takedown_requests SET status = $2")) {
            tdRow.status = params[1];
            tdRow.owner_decision = params[2];
            tdRow.resolution_note = params[3];
            tdRow.resolved_role = params[4];
            return { rows: [tdRow as unknown as T], rowCount: 1 };
          }
          if (s.startsWith("INSERT INTO public.audit_log")) {
            auditActions.push(String(params[2]));
            return { rows: [], rowCount: 1 };
          }
          if (s.startsWith("INSERT INTO public.platform_audit_log")) {
            platformAuditActions.push(String(params[2]));
            return { rows: [], rowCount: 1 };
          }
          if (s.includes("FROM public.takedown_requests tr") && s.includes("LEFT JOIN public.stories s")) {
            return { rows: [tdRow as unknown as T], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
    });

    // 1. Submit via storyLink (without explicit boardSlug)
    const linkRes = await takedownHandler(
      new Request("https://corkfolk.test/api/takedown-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storyLink: `https://corkfolk.test/board.html?b=harborview&story=${STORY_ID}`,
          aboutPerson: "Alex",
          requesterEmail: "person@example.com",
          requestType: "removal",
          reason: "Please take this down",
          confirmed: true,
        }),
      }),
      ctx
    );
    expect(linkRes.status).toBe(201);

    // 2. Owner keeps with written reason (requires reason >= 5 chars)
    const badKeep = await takedownHandler(
      new Request(`https://corkfolk.test/api/takedowns/${TD_ID}/resolve`, {
        method: "POST",
        headers: { Authorization: "Bearer owner-jwt", "Content-Type": "application/json" },
        body: JSON.stringify({ action: "keep", reason: "no" }),
      }),
      ctx
    );
    expect(badKeep.status).toBe(400);

    const keepRes = await takedownHandler(
      new Request(`https://corkfolk.test/api/takedowns/${TD_ID}/resolve`, {
        method: "POST",
        headers: { Authorization: "Bearer owner-jwt", "Content-Type": "application/json" },
        body: JSON.stringify({ action: "keep", reason: "Consent record is verified on file." }),
      }),
      ctx
    );
    expect(keepRes.status).toBe(200);
    expect(auditActions).toContain("takedown.keep");
    expect(sentEmails[sentEmails.length - 1].text).toContain("Consent record is verified on file.");

    // 3. Non-superadmin cannot access Super Admin queue
    const forbiddenSa = await superadminTakedownsHandler(
      new Request("https://corkfolk.test/api/superadmin/takedowns", {
        method: "GET",
        headers: { Authorization: "Bearer owner-jwt" },
      }),
      ctx
    );
    expect(forbiddenSa.status).toBe(403);

    // 4. Super Admin lists queue and removes story
    const saList = await superadminTakedownsHandler(
      new Request("https://corkfolk.test/api/superadmin/takedowns", {
        method: "GET",
        headers: { Authorization: "Bearer sa-jwt" },
      }),
      ctx
    );
    expect(saList.status).toBe(200);
    const saData = (await saList.json()) as { queueCount: number; takedowns: unknown[] };
    expect(saData.queueCount).toBe(1);
    expect(saData.takedowns).toHaveLength(1);

    const saRemove = await superadminTakedownsHandler(
      new Request(`https://corkfolk.test/api/superadmin/takedowns/${TD_ID}/decide`, {
        method: "POST",
        headers: { Authorization: "Bearer sa-jwt", "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "remove", reason: "Overruled in favour of requester." }),
      }),
      ctx
    );
    expect(saRemove.status).toBe(200);
    expect(storyStatus).toBe("archived");
    expect(platformAuditActions).toContain("superadmin.takedown.remove");

    // 4b. Second Super Admin decision gets 409
    const secondSa = await superadminTakedownsHandler(
      new Request(`https://corkfolk.test/api/superadmin/takedowns/${TD_ID}/decide`, {
        method: "POST",
        headers: { Authorization: "Bearer sa-jwt", "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "keep", reason: "Trying to decide twice." }),
      }),
      ctx
    );
    expect(secondSa.status).toBe(409);

    // 5. Second owner decision on already-resolved takedown gets 409
    const secondOwner = await takedownHandler(
      new Request(`https://corkfolk.test/api/takedowns/${TD_ID}/resolve`, {
        method: "POST",
        headers: { Authorization: "Bearer owner-jwt", "Content-Type": "application/json" },
        body: JSON.stringify({ action: "hide" }),
      }),
      ctx
    );
    expect(secondOwner.status).toBe(409);
  });

  it("Round 2: reply keeps resolved_by null while open, hide purges CDN cache, and second decision returns 409", async () => {
    process.env.IP_HASH_SALT = "test-salt-value-at-least-32-chars-long";
    process.env.SUPERADMIN_USER_IDS = "sa-1";
    const purgedTags: string[][] = [];
    setCachePurgerForTests(async (tags) => {
      purgedTags.push(tags);
    });
    setEmailSenderForTests(async () => ({ sent: true, id: "msg-1" }));
    setJwtVerifierForTests(async (token) => {
      if (token === "owner-jwt") {
        return { sub: "owner-1", email: "owner@example.com", email_verified: true, name: "Owner" };
      }
      return null;
    });

    const tdRow: Record<string, unknown> = {
      id: TD_ID,
      board_id: BOARD_ID,
      story_id: STORY_ID,
      requester_email: "person@example.com",
      requester_name: "Alex",
      request_type: "removal",
      reason: "Please remove",
      status: "open",
      owner_decision: null,
      resolution_note: null,
      resolved_role: null,
      resolved_by: null,
      resolved_at: null,
      created_at: new Date().toISOString(),
    };

    setDbPoolForTests({
      connect: async (): Promise<DbClient & { release(): void }> => ({
        release() {},
        async query<T extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
          const s = sql.replace(/\s+/g, " ").trim();
          if (s.startsWith("INSERT INTO public.accounts")) {
            return {
              rows: [{ user_id: "owner-1", email: "owner@example.com", display_name: "Owner", plan_tier: "free", status: "active", email_verified: true } as unknown as T],
              rowCount: 1,
            };
          }
          if (s.includes("FROM public.takedown_requests tr JOIN public.boards b")) {
            return { rows: [{ ...tdRow, board_title: "Harborview" } as unknown as T], rowCount: 1 };
          }
          if (s.includes("FROM public.boards WHERE") || (s.includes("FROM public.boards b") && s.includes("b.id = $1"))) {
            return {
              rows: [{ id: BOARD_ID, slug: "harborview", status: "active", created_by: "owner-1", owner_status: "active", member_role: "owner" } as unknown as T],
              rowCount: 1,
            };
          }
          if (s.startsWith("UPDATE public.stories SET status = 'archived'")) {
            return { rows: [], rowCount: 1 };
          }
          if (s.startsWith("UPDATE public.takedown_requests SET status = $2")) {
            const nextStatus = String(params[1]);
            tdRow.status = nextStatus;
            tdRow.owner_decision = params[2];
            tdRow.resolution_note = params[3];
            if (nextStatus !== "open") {
              tdRow.resolved_role = params[4];
              tdRow.resolved_by = params[5];
              tdRow.resolved_at = new Date().toISOString();
            }
            return { rows: [tdRow as unknown as T], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
    });

    // 1. Reply keeps status open and resolved_by null
    const replyRes = await takedownHandler(
      new Request(`https://corkfolk.test/api/takedowns/${TD_ID}/resolve`, {
        method: "POST",
        headers: { Authorization: "Bearer owner-jwt", "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reply", reason: "We are looking into this right now." }),
      }),
      ctx
    );
    expect(replyRes.status).toBe(200);
    const replyData = (await replyRes.json()) as { takedown: { status: string; resolved_by: string | null } };
    expect(replyData.takedown.status).toBe("open");
    expect(replyData.takedown.resolved_by).toBeNull();

    // 2. Hide succeeds and purges CDN cache
    const hideRes = await takedownHandler(
      new Request(`https://corkfolk.test/api/takedowns/${TD_ID}/resolve`, {
        method: "POST",
        headers: { Authorization: "Bearer owner-jwt", "Content-Type": "application/json" },
        body: JSON.stringify({ action: "hide" }),
      }),
      ctx
    );
    expect(hideRes.status).toBe(200);
    expect(purgedTags).toEqual([[`board-${BOARD_ID}`]]);

    // 3. Second decision gets 409
    const dupRes = await takedownHandler(
      new Request(`https://corkfolk.test/api/takedowns/${TD_ID}/resolve`, {
        method: "POST",
        headers: { Authorization: "Bearer owner-jwt", "Content-Type": "application/json" },
        body: JSON.stringify({ action: "keep", reason: "Should be rejected as 409" }),
      }),
      ctx
    );
    expect(dupRes.status).toBe(409);
  });
  it("Round 3: editors can't see requester email or decide; workspace admins can; decisions are race-safe", async () => {
    setEmailSenderForTests(async () => ({ sent: true, id: "msg-1" }));
    setCachePurgerForTests(async () => {});
    setJwtVerifierForTests(async (token) => ({
      sub: token,
      email: `${token}@example.com`,
      email_verified: true,
      name: token,
    }));

    const tdRow: Record<string, unknown> = {
      id: TD_ID, board_id: BOARD_ID, story_id: STORY_ID,
      requester_email: "person@example.com", requester_name: "Alex",
      request_type: "removal", reason: "Please remove", status: "open",
      owner_decision: null, resolution_note: null, resolved_role: null,
      resolved_by: null, resolved_at: null, created_at: new Date().toISOString(),
    };
    let wsAdmins = new Set<string>();
    let stealDecision = false;
    let storyArchives = 0;

    setDbPoolForTests({
      connect: async (): Promise<DbClient & { release(): void }> => ({
        release() {},
        async query<T extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
          const s = sql.replace(/\s+/g, " ").trim();
          if (s.startsWith("INSERT INTO public.accounts")) {
            return { rows: [{ user_id: String(params[0]), email: "e@example.com", status: "active" } as unknown as T], rowCount: 1 };
          }
          if (s.startsWith("SELECT 1 AS ok")) {
            const ok = wsAdmins.has(String(params[1]));
            return { rows: ok ? ([{ ok: 1 }] as unknown as T[]) : [], rowCount: ok ? 1 : 0 };
          }
          if (s.includes("FROM public.takedown_requests tr JOIN public.boards b")) {
            return { rows: [{ ...tdRow, board_title: "Harborview" } as unknown as T], rowCount: 1 };
          }
          if (s.includes("FROM public.takedown_requests WHERE board_id")) {
            return { rows: [{ ...tdRow } as unknown as T], rowCount: 1 };
          }
          if (s.includes("FROM public.boards b") && s.includes("bm.role AS member_role")) {
            return {
              rows: [{ id: BOARD_ID, slug: "harborview", status: "active", created_by: "owner-1", owner_status: "active", member_role: "editor" } as unknown as T],
              rowCount: 1,
            };
          }
          if (s.startsWith("UPDATE public.stories SET status = 'archived'")) {
            storyArchives++;
            return { rows: [], rowCount: 1 };
          }
          if (s.startsWith("UPDATE public.takedown_requests")) {
            if (stealDecision) tdRow.status = "resolved";
            if (!s.includes("AND status = 'open'") || tdRow.status !== "open") return { rows: [], rowCount: 0 };
            const nextStatus = String(params[1]);
            tdRow.status = nextStatus;
            if (s.includes("resolved_by = CASE WHEN $2 = 'open' THEN NULL ELSE $3 END")) {
              tdRow.resolved_by = nextStatus === "open" ? null : params[2];
            }
            return { rows: [{ ...tdRow } as unknown as T], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
    });

    const resolve = (who: string, body: unknown) =>
      takedownHandler(
        new Request(`https://corkfolk.test/api/takedowns/${TD_ID}/resolve`, {
          method: "POST",
          headers: { Authorization: `Bearer ${who}`, "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
        ctx
      );
    const list = (who: string) =>
      takedownHandler(
        new Request("https://corkfolk.test/api/boards/harborview/takedowns", {
          headers: { Authorization: `Bearer ${who}` },
        }),
        ctx
      );

    // Plain editor: email hidden, cannot decide.
    const edList = (await (await list("editor-1")).json()) as {
      takedowns: Array<{ requester_email: string | null }>;
      canDecide: boolean;
    };
    expect(edList.canDecide).toBe(false);
    expect(edList.takedowns[0].requester_email).toBeNull();
    expect((await resolve("editor-1", { action: "hide" })).status).toBe(403);
    expect(tdRow.status).toBe("open");

    // Workspace admin (board role editor): sees email and can decide.
    wsAdmins = new Set(["admin-1"]);
    const adList = (await (await list("admin-1")).json()) as {
      takedowns: Array<{ requester_email: string | null }>;
    };
    expect(adList.takedowns[0].requester_email).toBe("person@example.com");

    // Race: someone else decides between our read and our write -> 409, story untouched.
    stealDecision = true;
    expect((await resolve("admin-1", { action: "hide" })).status).toBe(409);
    expect(storyArchives).toBe(0);
  });
  it("Round 3: Super Admin decision is a conditional UPDATE; a lost race returns 409 and leaves the story alone", async () => {
    process.env.SUPERADMIN_USER_IDS = "sa-1";
    setEmailSenderForTests(async () => ({ sent: true, id: "msg-1" }));
    setCachePurgerForTests(async () => {});
    setJwtVerifierForTests(async () => ({ sub: "sa-1", email: "sa@example.com", email_verified: true, name: "SA" }));
    let storyArchives = 0;
    let sawGuard = false;
    setDbPoolForTests({
      connect: async (): Promise<DbClient & { release(): void }> => ({
        release() {},
        async query<T extends Record<string, unknown>>(sql: string) {
          const s = sql.replace(/\s+/g, " ").trim();
          if (s.startsWith("INSERT INTO public.accounts")) {
            return { rows: [{ user_id: "sa-1", email: "sa@example.com", status: "active" } as unknown as T], rowCount: 1 };
          }
          if (s.includes("FROM public.takedown_requests tr JOIN public.boards b")) {
            return {
              rows: [{ id: TD_ID, board_id: BOARD_ID, story_id: STORY_ID, requester_email: "person@example.com", status: "open", resolved_role: null, board_title: "Harborview", board_slug: "harborview" } as unknown as T],
              rowCount: 1,
            };
          }
          if (s.startsWith("UPDATE public.takedown_requests")) {
            sawGuard = s.includes("AND status <> 'resolved'");
            return { rows: [], rowCount: 0 }; // someone else decided first
          }
          if (s.startsWith("UPDATE public.stories")) storyArchives++;
          return { rows: [], rowCount: 0 };
        },
      }),
    });
    const res = await superadminTakedownsHandler(
      new Request(`https://corkfolk.test/api/superadmin/takedowns/${TD_ID}/decide`, {
        method: "POST",
        headers: { Authorization: "Bearer sa", "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "remove" }),
      }),
      ctx
    );
    expect(res.status).toBe(409);
    expect(sawGuard).toBe(true);
    expect(storyArchives).toBe(0);
  });
});
