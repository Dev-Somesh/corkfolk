import type { Context } from "@netlify/functions";
import { afterEach, describe, expect, it } from "vitest";
import { setJwtVerifierForTests } from "../netlify/functions/_lib/auth";
import { setDbPoolForTests, type DbClient } from "../netlify/functions/_lib/db";
import { setEmailSenderForTests, type EmailPayload } from "../netlify/functions/_lib/email";
import superadminEarlyAccessHandler from "../netlify/functions/superadmin-early-access";

const ctx = {} as Context;
const SIGNUP_ID = "40000000-0000-4000-8000-000000000004";

describe("B6: Super Admin early access list & invite", () => {
  const savedSuperAdmins = process.env.SUPERADMIN_USER_IDS;

  afterEach(() => {
    setJwtVerifierForTests(null);
    setDbPoolForTests(null);
    setEmailSenderForTests(null);
    if (savedSuperAdmins === undefined) delete process.env.SUPERADMIN_USER_IDS;
    else process.env.SUPERADMIN_USER_IDS = savedSuperAdmins;
  });

  it("returns 403 for non-Super-Admins, lists signups for Super Admin, and sends early-access invite email", async () => {
    process.env.SUPERADMIN_USER_IDS = "sa-1";
    const sentEmails: EmailPayload[] = [];
    setEmailSenderForTests(async (p) => {
      sentEmails.push(p);
      return { sent: true, id: `msg-${sentEmails.length}` };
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
          if (s.includes("FROM public.early_access_signups")) {
            return { rows: [signupRow as unknown as T], rowCount: 1 };
          }
          if (s.startsWith("UPDATE public.early_access_signups")) {
            signupRow.invited_at = new Date().toISOString();
            signupRow.invited_by = String(params[1]);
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

    // 2. Super Admin lists signups
    const listRes = await superadminEarlyAccessHandler(
      new Request("https://corkfolk.test/api/superadmin/early-access", {
        method: "GET",
        headers: { Authorization: "Bearer sa-jwt" },
      }),
      ctx
    );
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as { signups: unknown[] };
    expect(listData.signups).toHaveLength(1);

    // 3. Super Admin invites signup -> sends email + logs audit
    const inviteRes = await superadminEarlyAccessHandler(
      new Request(`https://corkfolk.test/api/superadmin/early-access/${SIGNUP_ID}/invite`, {
        method: "POST",
        headers: { Authorization: "Bearer sa-jwt" },
      }),
      ctx
    );
    expect(inviteRes.status).toBe(200);
    expect(auditActions).toContain("early_access.invite");
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0].to).toBe("early@example.com");
    expect(sentEmails[0].template).toBe("early-access-invite");
  });
});
