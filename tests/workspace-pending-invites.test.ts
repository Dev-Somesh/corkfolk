import type { Context } from "@netlify/functions";
import { afterEach, describe, expect, it } from "vitest";
import { setJwtVerifierForTests } from "../netlify/functions/_lib/auth";
import { setDbPoolForTests, type DbClient } from "../netlify/functions/_lib/db";
import { setEmailSenderForTests, type EmailPayload } from "../netlify/functions/_lib/email";
import workspaceInvitesHandler from "../netlify/functions/workspace-invites";

const ctx = {} as Context;
const WS_ID = "10000000-0000-4000-8000-000000000001";
const INV_ID = "20000000-0000-4000-8000-000000000002";

describe("G2: Pending workspace invites (create, resend, expire, accept, revoke)", () => {
  afterEach(() => {
    setJwtVerifierForTests(null);
    setDbPoolForTests(null);
    setEmailSenderForTests(null);
  });

  it("creates, resends, and accepts a pending workspace invite with email verification", async () => {
    const sentEmails: EmailPayload[] = [];
    setEmailSenderForTests(async (p) => {
      sentEmails.push(p);
      return { sent: true, id: "msg-1" };
    });

    const invitesStore: Array<{
      id: string;
      workspace_id: string;
      email: string;
      role: string;
      token_hash: string;
      invited_by: string;
      expires_at: string;
      accepted_at: string | null;
      accepted_by: string | null;
      created_at: string;
    }> = [];
    const membersAdded: Array<{ workspace_id: string; user_id: string; role: string }> = [];

    setJwtVerifierForTests(async (token) => {
      if (token === "owner-jwt") {
        return { sub: "owner-1", email: "owner@example.com", email_verified: true, name: "Owner" };
      }
      if (token === "invitee-jwt") {
        return { sub: "new-user-1", email: "newbie@example.com", email_verified: true, name: "Newbie" };
      }
      if (token === "wrong-jwt") {
        return { sub: "other-1", email: "other@example.com", email_verified: true, name: "Other" };
      }
      return null;
    });

    setDbPoolForTests({
      connect: async (): Promise<DbClient & { release(): void }> => ({
        release() {},
        async query<T extends Record<string, unknown>>(sql: string, params: unknown[] = []) {
          const s = sql.replace(/\s+/g, " ").trim();
          if (s.startsWith("INSERT INTO public.accounts")) {
            const uid = String(params[0]);
            return {
              rows: [
                {
                  user_id: uid,
                  email: String(params[1] ?? "user@example.com"),
                  display_name: String(params[2] ?? "User"),
                  plan_tier: "free",
                  status: "active",
                  email_verified: true,
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          if (s.includes("FROM public.accounts WHERE user_id = $1")) {
            const uid = String(params[0]);
            return {
              rows: [
                {
                  user_id: uid,
                  email: uid === "owner-1" ? "owner@example.com" : "newbie@example.com",
                  display_name: "User",
                  plan_tier: "free",
                  status: "active",
                  email_verified: true,
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          if (s.includes("FROM public.workspaces w JOIN public.workspace_members wm")) {
            return {
              rows: [{ id: WS_ID, name: "Harborview", slug: "harborview" } as unknown as T],
              rowCount: 1,
            };
          }
          if (s.includes("FROM public.workspace_members wm JOIN public.workspaces w")) {
            return {
              rows: [
                {
                  role: "owner",
                  workspace_status: "active",
                  plan_key: "free",
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          if (s.includes("FROM public.staff_users")) {
            return { rows: [], rowCount: 0 };
          }
          if (s.includes("FROM public.board_grants")) {
            return { rows: [], rowCount: 0 };
          }
          if (s.includes("FROM public.workspaces WHERE id = $1")) {
            return {
              rows: [
                {
                  id: WS_ID,
                  plan_key: "free",
                  status: "active",
                  grace_until: null,
                } as unknown as T,
              ],
              rowCount: 1,
            };
          }
          if (s.includes("FROM public.plan_entitlements")) {
            return {
              rows: [{ plan_key: "free", metric: "seats", limit_value: 5 } as unknown as T],
              rowCount: 1,
            };
          }
          if (s.includes("FROM public.usage_counters")) {
            return {
              rows: [{ metric: "seats", value: 1 } as unknown as T],
              rowCount: 1,
            };
          }
          if (s.includes("FROM public.workspace_members") && s.includes("COUNT(*)")) {
            return { rows: [{ cnt: 1 } as unknown as T], rowCount: 1 };
          }
          if (s.startsWith("INSERT INTO public.workspace_pending_invites")) {
            const row = {
              id: INV_ID,
              workspace_id: String(params[0]),
              email: String(params[1]),
              role: String(params[2]),
              token_hash: String(params[3]),
              invited_by: String(params[4]),
              expires_at: String(params[5]),
              accepted_at: null,
              accepted_by: null,
              created_at: new Date().toISOString(),
            };
            invitesStore.push(row);
            return { rows: [row as unknown as T], rowCount: 1 };
          }
          if (s.startsWith("SELECT role FROM public.workspace_pending_invites")) {
            const inv = invitesStore.find((i) => i.id === params[0] && !i.accepted_at);
            return inv ? { rows: [{ role: inv.role } as unknown as T], rowCount: 1 } : { rows: [], rowCount: 0 };
          }
          if (s.startsWith("UPDATE public.workspace_pending_invites SET token_hash")) {
            const inv = invitesStore.find((i) => i.id === params[0] && !i.accepted_at);
            if (!inv) return { rows: [], rowCount: 0 };
            inv.token_hash = String(params[2]);
            inv.expires_at = String(params[3]);
            return { rows: [inv as unknown as T], rowCount: 1 };
          }
          if (s.includes("FROM public.workspace_pending_invites i JOIN public.workspaces w")) {
            const inv = invitesStore.find((i) => i.token_hash === params[0]);
            if (!inv) return { rows: [], rowCount: 0 };
            return {
              rows: [{ ...inv, workspace_name: "Harborview" } as unknown as T],
              rowCount: 1,
            };
          }
          if (s.startsWith("INSERT INTO public.workspace_members")) {
            membersAdded.push({
              workspace_id: String(params[0]),
              user_id: String(params[1]),
              role: String(params[2]),
            });
            return { rows: [], rowCount: 1 };
          }
          if (s.startsWith("UPDATE public.workspace_pending_invites SET accepted_at")) {
            const inv = invitesStore.find((i) => i.id === params[0]);
            if (inv) {
              inv.accepted_at = new Date().toISOString();
              inv.accepted_by = String(params[1]);
            }
            return { rows: [], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
      }),
    });

    // 1. Create pending invite
    const createRes = await workspaceInvitesHandler(
      new Request(`https://corkfolk.test/api/workspaces/${WS_ID}/invites`, {
        method: "POST",
        headers: {
          Authorization: "Bearer owner-jwt",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email: "newbie@example.com", role: "editor" }),
      }),
      ctx
    );
    const createBody = await createRes.clone().text();
    expect(createRes.status, createBody).toBe(201);
    expect(sentEmails).toHaveLength(1);
    const firstUrl = sentEmails[0].text.match(/https:\/\/[^\s]+/)?.[0] ?? "";
    const firstToken = new URL(firstUrl).searchParams.get("token") ?? "";
    expect(firstToken.length).toBeGreaterThan(16);

    // 2. Resend rotates token
    const resendRes = await workspaceInvitesHandler(
      new Request(`https://corkfolk.test/api/workspaces/${WS_ID}/invites/${INV_ID}/resend`, {
        method: "POST",
        headers: { Authorization: "Bearer owner-jwt" },
      }),
      ctx
    );
    expect(resendRes.status).toBe(200);
    expect(sentEmails).toHaveLength(2);
    const secondUrl = sentEmails[1].text.match(/https:\/\/[^\s]+/)?.[0] ?? "";
    const secondToken = new URL(secondUrl).searchParams.get("token") ?? "";
    expect(secondToken).not.toBe(firstToken);

    // 3. Old token is rejected
    const oldAccept = await workspaceInvitesHandler(
      new Request("https://corkfolk.test/api/workspace-invites/accept", {
        method: "POST",
        headers: {
          Authorization: "Bearer invitee-jwt",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ token: firstToken }),
      }),
      ctx
    );
    expect(oldAccept.status).toBe(404);

    // 4. Wrong email cannot accept
    const wrongAccept = await workspaceInvitesHandler(
      new Request("https://corkfolk.test/api/workspace-invites/accept", {
        method: "POST",
        headers: {
          Authorization: "Bearer wrong-jwt",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ token: secondToken }),
      }),
      ctx
    );
    expect(wrongAccept.status).toBe(403);

    // 5. Matching email accepts
    const okAccept = await workspaceInvitesHandler(
      new Request("https://corkfolk.test/api/workspace-invites/accept", {
        method: "POST",
        headers: {
          Authorization: "Bearer invitee-jwt",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ token: secondToken }),
      }),
      ctx
    );
    expect(okAccept.status).toBe(200);
    expect(membersAdded).toHaveLength(1);
    expect(membersAdded[0]).toEqual({
      workspace_id: WS_ID,
      user_id: "new-user-1",
      role: "editor",
    });
  });
});
