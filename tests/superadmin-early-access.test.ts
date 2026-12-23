import type { Context } from "@netlify/functions";
import { afterEach, describe, expect, it } from "vitest";
import { setJwtVerifierForTests } from "../netlify/functions/_lib/auth";
import { setDbPoolForTests, type DbClient } from "../netlify/functions/_lib/db";
import { setEmailSenderForTests, type EmailPayload } from "../netlify/functions/_lib/email";
import meHandler, { setInviteOnlyForTests } from "../netlify/functions/me";
import workspacesHandler from "../netlify/functions/workspaces";
import superadminEarlyAccessHandler, {
  setNeonAuthUserCreatorForTests,
} from "../netlify/functions/superadmin-early-access";

const ctx = {} as Context;
const SIGNUP_ID = "40000000-0000-4000-8000-000000000004";

describe("B6: Super Admin early access list, Neon Auth invite & invite-only gate", () => {
  const savedSuperAdmins = process.env.SUPERADMIN_USER_IDS;

  afterEach(() => {
    setJwtVerifierForTests(null);
    setDbPoolForTests(null);
    setEmailSenderForTests(null);
    setNeonAuthUserCreatorForTests(null);
    setInviteOnlyForTests(null);
    if (savedSuperAdmins === undefined) delete process.env.SUPERADMIN_USER_IDS;
    else process.env.SUPERADMIN_USER_IDS = savedSuperAdmins;
  });

  it("returns status counts, fails safely if Neon Auth/email fails, enforces 24h resend limit, and sends beta invite copy", async () => {
    process.env.SUPERADMIN_USER_IDS = "sa-1";
    const sentEmails: EmailPayload[] = [];
    let failEmail = false;
    setEmailSenderForTests(async (p) => {
      if (failEmail) return { sent: false, error: "SMTP unavailable" };
      sentEmails.push(p);
      return { sent: true, id: `msg-${sentEmails.length}` };
    });

    let failAuth = false;
    const createdAuthEmails: string[] = [];
    setNeonAuthUserCreatorForTests(async ({ email }) => {
      if (failAuth) throw new Error("Neon Auth API error");
      createdAuthEmails.push(email);
    });

    setJwtVerifierForTests(async (token) => {
      if (token === "user-jwt") {
        return { sub: "user-1", email: "member@example.com", email_verified: true, name: "Member" };
      }
      if (token === "sa-jwt") {
        return { sub: "sa-1", email: "sa@example.com", email_verified: true, name: "Super Admin" };
      }
      return null;
    });

    const signupRow = {
      id: SIGNUP_ID,
      email: "early@example.com",
      name: "Pat Lee",
      audience: "Community group",
      roles: "Organizer, Neighbour",
      size: "10-50",
      timing: "This month",
      idea: "Local history board",
      invited_at: null as string | null,
      invited_by: null as string | null,
      created_at: new Date().toISOString(),
      account_user_id: null as string | null,
      last_active_at: null as string | null,
      company_name: null as string | null,
      board_count: 0,
      story_count: 0,
      workspace_name: null as string | null,
    };
    const auditActions: string[] = [];

    setDbPoolForTests({
      connect: async (): Promise<DbClient & { release(): void }> => ({
        release() {},
        async query<T extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
          const s = sql.replace(/\s+/g, " ").trim();
          if (s.startsWith("INSERT INTO public.accounts")) {
            return {
              rows: [
                {
                  user_id: "sa-1",
                  email: "sa@example.com",
                  display_name: "Super Admin",
                  plan_tier: "free",
                  status: "active",
                  email_verified: true,
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          if (s.startsWith("UPDATE public.early_access_signups") && s.includes("invited_at IS NULL OR")) {
            // Conditional claim: only one caller wins inside the 24h window.
            const last = signupRow.invited_at ? new Date(signupRow.invited_at).getTime() : 0;
            if (signupRow.invited_at && Date.now() - last < 24 * 3600 * 1000) {
              return { rows: [], rowCount: 0 };
            }
            signupRow.invited_at = new Date().toISOString();
            signupRow.invited_by = String(params[1]);
            return { rows: [{ id: SIGNUP_ID } as unknown as T], rowCount: 1 };
          }
          if (s.startsWith("UPDATE public.early_access_signups")) {
            // Release on failure.
            signupRow.invited_at = (params[1] as string | null) ?? null;
            signupRow.invited_by = (params[2] as string | null) ?? null;
            return { rows: [], rowCount: 1 };
          }
          if (s.includes("FROM public.early_access_signups")) {
            return { rows: [signupRow as unknown as T], rowCount: 1 };
          }
          if (s.startsWith("INSERT INTO public.platform_audit_log")) {
            auditActions.push("early_access.invite");
            return { rows: [], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
    });

    // 1. Non-superadmin receives 403
    const forbiddenRes = await superadminEarlyAccessHandler(
      new Request("https://corkfolk.test/api/superadmin/early-access", {
        method: "GET",
        headers: { Authorization: "Bearer user-jwt" },
      }),
      ctx
    );
    expect(forbiddenRes.status).toBe(403);

    // 2. Super Admin lists signups with counts
    const listRes = await superadminEarlyAccessHandler(
      new Request("https://corkfolk.test/api/superadmin/early-access", {
        method: "GET",
        headers: { Authorization: "Bearer sa-jwt" },
      }),
      ctx
    );
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as {
      signups: Array<{ status: string }>;
      counts: { all: number; waiting: number; invited: number; joined: number; active: number };
    };
    expect(listData.signups).toHaveLength(1);
    expect(listData.signups[0].status).toBe("waiting");
    expect(listData.counts).toEqual({ all: 1, waiting: 1, invited: 0, joined: 0, active: 0 });

    // 3. If Neon Auth account creation fails, do NOT mark Invited
    failAuth = true;
    const authFailRes = await superadminEarlyAccessHandler(
      new Request(`https://corkfolk.test/api/superadmin/early-access/${SIGNUP_ID}/invite`, {
        method: "POST",
        headers: { Authorization: "Bearer sa-jwt" },
      }),
      ctx
    );
    expect(authFailRes.status).toBe(500);
    expect(signupRow.invited_at).toBeNull();
    failAuth = false;

    // 4. If email fails, do NOT mark Invited
    failEmail = true;
    const emailFailRes = await superadminEarlyAccessHandler(
      new Request(`https://corkfolk.test/api/superadmin/early-access/${SIGNUP_ID}/invite`, {
        method: "POST",
        headers: { Authorization: "Bearer sa-jwt" },
      }),
      ctx
    );
    expect(emailFailRes.status).toBe(502);
    expect(signupRow.invited_at).toBeNull();
    failEmail = false;

    // 5. Successful invite creates Neon Auth account, sends exact beta copy, marks Invited, logs audit
    const inviteRes = await superadminEarlyAccessHandler(
      new Request(`https://corkfolk.test/api/superadmin/early-access/${SIGNUP_ID}/invite`, {
        method: "POST",
        headers: { Authorization: "Bearer sa-jwt" },
      }),
      ctx
    );
    expect(inviteRes.status).toBe(200);
    expect(createdAuthEmails).toContain("early@example.com");
    expect(auditActions).toContain("early_access.invite");
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0].text).toContain(
      "You're invited to the Corkfolk beta. Sign in with this email address to get started."
    );
    expect(sentEmails[0].text.toLowerCase()).not.toContain("your account is ready");

    // 6. Resending within 24h returns 429
    const resendRes = await superadminEarlyAccessHandler(
      new Request(`https://corkfolk.test/api/superadmin/early-access/${SIGNUP_ID}/invite`, {
        method: "POST",
        headers: { Authorization: "Bearer sa-jwt" },
      }),
      ctx
    );
    expect(resendRes.status).toBe(429);

    // 7. Two simultaneous resends after the window: exactly one wins.
    signupRow.invited_at = new Date(Date.now() - 25 * 3600 * 1000).toISOString();
    const both = await Promise.all(
      [1, 2].map(() =>
        superadminEarlyAccessHandler(
          new Request(`https://corkfolk.test/api/superadmin/early-access/${SIGNUP_ID}/invite`, {
            method: "POST",
            headers: { Authorization: "Bearer sa-jwt" },
          }),
          ctx
        )
      )
    );
    expect(both.map((r) => r.status).sort()).toEqual([200, 429]);
    expect(sentEmails).toHaveLength(2);
  });

  it("blocks uninvited users in GET /api/me with 403 INVITE_ONLY and allows invited users", async () => {
    setInviteOnlyForTests(true);
    let isInvited = false;

    setJwtVerifierForTests(async () => ({
      sub: "new-user-1",
      email: "stranger@example.com",
      email_verified: true,
      name: "Stranger",
    }));

    setDbPoolForTests({
      connect: async (): Promise<DbClient & { release(): void }> => ({
        release() {},
        async query<T extends Record<string, unknown>>(sql: string) {
          const s = sql.replace(/\s+/g, " ").trim();
          if (s.includes("FROM public.early_access_signups")) {
            return {
              rows: isInvited ? ([{ id: SIGNUP_ID }] as unknown as T[]) : [],
              rowCount: isInvited ? 1 : 0,
            };
          }
          if (s.startsWith("INSERT INTO public.accounts")) {
            return {
              rows: [
                {
                  user_id: "new-user-1",
                  email: "stranger@example.com",
                  display_name: "Stranger",
                  plan_tier: "free",
                  status: "active",
                  email_verified: true,
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
    });

    const blocked = await meHandler(
      new Request("https://corkfolk.test/api/me", {
        headers: { Authorization: "Bearer jwt" },
      }),
      ctx
    );
    expect(blocked.status).toBe(403);
    const blockedBody = (await blocked.json()) as { error: { code: string; message: string } };
    expect(blockedBody.error.code).toBe("INVITE_ONLY");
    expect(blockedBody.error.message).toContain("Corkfolk is invite only for now");

    isInvited = true;
    const allowed = await meHandler(
      new Request("https://corkfolk.test/api/me", {
        headers: { Authorization: "Bearer jwt" },
      }),
      ctx
    );
    expect(allowed.status).toBe(200);
  });
  it("blocks an uninvited session that calls /api/workspaces first, without creating an account", async () => {
    setInviteOnlyForTests(true);
    process.env.SUPERADMIN_USER_IDS = "sa-1";
    let invitedVia: "none" | "early" | "workspace" | "account" = "none";
    let accountInserts = 0;

    setJwtVerifierForTests(async () => ({
      sub: "new-user-2",
      email: "stranger2@example.com",
      email_verified: true,
      name: "Stranger",
    }));

    setDbPoolForTests({
      connect: async (): Promise<DbClient & { release(): void }> => ({
        release() {},
        async query<T extends Record<string, unknown>>(sql: string) {
          const s = sql.replace(/\s+/g, " ").trim();
          const hit = (yes: boolean) => ({
            rows: yes ? ([{ id: "x", user_id: "new-user-2" }] as unknown as T[]) : [],
            rowCount: yes ? 1 : 0,
          });
          if (s.startsWith("SELECT user_id FROM public.accounts")) return hit(invitedVia === "account");
          if (s.includes("FROM public.early_access_signups")) return hit(invitedVia === "early");
          if (s.includes("FROM public.workspace_pending_invites")) return hit(invitedVia === "workspace");
          if (s.startsWith("INSERT INTO public.accounts")) {
            accountInserts++;
            return {
              rows: [
                { user_id: "new-user-2", email: "stranger2@example.com", display_name: "Stranger", plan_tier: "free", status: "active" },
              ] as unknown as T[],
              rowCount: 1,
            };
          }
          return { rows: [] as T[], rowCount: 0 };
        },
      }),
    });

    const call = () =>
      workspacesHandler(
        new Request("https://corkfolk.test/api/workspaces", { headers: { Authorization: "Bearer jwt" } }),
        ctx
      );

    const blocked = await call();
    expect(blocked.status).toBe(403);
    expect(((await blocked.json()) as { error: { code: string } }).error.code).toBe("INVITE_ONLY");
    const blockedMe = await meHandler(
      new Request("https://corkfolk.test/api/me", { headers: { Authorization: "Bearer jwt" } }),
      ctx
    );
    expect(blockedMe.status).toBe(403);
    expect(accountInserts).toBe(0);

    for (const route of ["early", "workspace", "account"] as const) {
      invitedVia = route;
      const res = await call();
      expect(res.status).not.toBe(403);
    }
    expect(accountInserts).toBeGreaterThan(0);
  });
});
