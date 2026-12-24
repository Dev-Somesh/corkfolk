import crypto from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Context } from "@netlify/functions";
import { Pool } from "@neondatabase/serverless";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setJwtVerifierForTests } from "../../netlify/functions/_lib/auth";
import { setDbPoolForTests, type DbPoolLike } from "../../netlify/functions/_lib/db";
import { setEmailSenderForTests } from "../../netlify/functions/_lib/email";
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  setTermsEnforcementForTests,
} from "../../netlify/functions/_lib/terms";
import {
  resetRateLimitsForTests,
  setRateLimiterForTests,
  setTurnstileVerifierForTests,
} from "../../netlify/functions/_lib/turnstile";
import workspaceInvitesHandler from "../../netlify/functions/workspace-invites";
import workspacesHandler from "../../netlify/functions/workspaces";

// Real Neon dev tests (corkfolk_app + FORCE RLS) for "Members and invites in one place":
// server role checks on every people write, and one complete platform_audit_log row per write.

const ctx = {} as Context;

function loadDevDatabaseUrl(): string | null {
  try {
    const neonCfg = JSON.parse(readFileSync(resolve(process.cwd(), ".neon"), "utf8"));
    if (neonCfg?.branch !== "dev") return null;
  } catch {
    return null;
  }
  if (process.env.DATABASE_URL?.trim()) return process.env.DATABASE_URL.trim();
  const envPath = resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return null;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const idx = line.indexOf("=");
    if (idx <= 0 || line.trim().startsWith("#")) continue;
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key === "DATABASE_URL" && val) return val;
  }
  return null;
}

const devDbUrl = loadDevDatabaseUrl();
const describeDev = devDbUrl ? describe : describe.skip;


describeDev("Members and invites on Neon dev (role checks + audit rows)", () => {
  const suffix = crypto.randomBytes(5).toString("hex");
  const owner = `mi-owner-${suffix}`;
  const admin = `mi-admin-${suffix}`;
  const editor = `mi-editor-${suffix}`;
  const viewer = `mi-viewer-${suffix}`;
  const allUsers = [owner, admin, editor, viewer];
  const inviteEmail = `mi-guest-${suffix}@example.com`;
  let pool: Pool;
  let workspaceId = "";
  let inviteId = "";

  const req = (method: string, path: string, userId: string, body?: unknown) =>
    new Request(`https://corkfolk.test${path}`, {
      method,
      headers: { Authorization: `Bearer tok:${userId}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  const auditRows = async (action: string, targetId: string) =>
    (
      await pool.query<{
        actor_user_id: string;
        actor_email: string;
        action: string;
        target_type: string;
        target_id: string;
        meta: Record<string, unknown>;
      }>(
        `SELECT actor_user_id, actor_email, action, target_type, target_id, meta
         FROM public.platform_audit_log WHERE action = $1 AND target_id = $2`,
        [action, targetId]
      )
    ).rows;

  beforeAll(async () => {
    pool = new Pool({ connectionString: devDbUrl! });
    setDbPoolForTests(pool as unknown as DbPoolLike);
    resetRateLimitsForTests();
    setRateLimiterForTests(null);
    setTurnstileVerifierForTests(async () => true);
    setTermsEnforcementForTests(true);
    setEmailSenderForTests(async () => ({ sent: true, id: "test" }));
    setJwtVerifierForTests(async (token) => {
      const sub = token.replace(/^tok:/, "");
      if (!allUsers.includes(sub)) throw new Error("bad token");
      return { sub, email: `${sub}@example.com`, name: sub, email_verified: true };
    });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const u of allUsers) {
        await client.query(
          `INSERT INTO public.accounts (user_id, email, display_name, plan_tier, status, terms_version, privacy_version, terms_accepted_at)
           VALUES ($1, $2, $1, 'pro', 'active', $3, $4, now())`,
          [u, `${u}@example.com`, CURRENT_TERMS_VERSION, CURRENT_PRIVACY_VERSION]
        );
      }
      const ws = await client.query<{ id: string }>(
        `SELECT id FROM public.workspaces WHERE owner_user_id = $1 AND is_personal = true`,
        [owner]
      );
      workspaceId = ws.rows[0].id;
      await client.query(
        `INSERT INTO public.workspace_members (workspace_id, user_id, role, invited_by)
         VALUES ($1, $2, 'admin', $5), ($1, $3, 'editor', $5), ($1, $4, 'viewer', $5)`,
        [workspaceId, admin, editor, viewer, owner]
      );
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }, 30_000);

  afterAll(async () => {
    setJwtVerifierForTests(null);
    setDbPoolForTests(null);
    setTermsEnforcementForTests(null);
    setTurnstileVerifierForTests(null);
    setEmailSenderForTests(null);
    if (!pool) return;
    const client = await pool.connect().catch(() => null);
    if (client) {
      try {
        await client.query(`DELETE FROM public.platform_audit_log WHERE actor_user_id = ANY($1::text[])`, [allUsers]);
        await client.query(`DELETE FROM public.workspace_pending_invites WHERE lower(email) = $1`, [inviteEmail]);
        await client.query(`DELETE FROM public.workspaces WHERE owner_user_id = ANY($1::text[])`, [allUsers]);
        await client.query(`DELETE FROM public.rate_limits WHERE bucket_key LIKE $1`, [`%${suffix}%`]).catch(() => {});
        await client.query(`DELETE FROM public.accounts WHERE user_id = ANY($1::text[])`, [allUsers]);
      } finally {
        client.release();
      }
    }
    await pool.end().catch(() => {});
  }, 30_000);

  it("editors and viewers cannot invite; admins cannot invite an Admin; nothing is logged", async () => {
    const base = `/api/workspaces/${workspaceId}/invites`;
    for (const who of [editor, viewer]) {
      const res = await workspaceInvitesHandler(req("POST", base, who, { email: inviteEmail, role: "viewer" }), ctx);
      expect(res.status).toBe(403);
    }
    const adminAsAdmin = await workspaceInvitesHandler(req("POST", base, admin, { email: inviteEmail, role: "admin" }), ctx);
    expect(adminAsAdmin.status).toBe(403);
    const logged = await pool.query(
      `SELECT 1 FROM public.platform_audit_log WHERE action = 'workspace.invite_create' AND meta->>'workspaceId' = $1`,
      [workspaceId]
    );
    expect(logged.rows).toHaveLength(0);
  }, 30_000);

  it("owner invite writes a complete audit row and returns a copyable link; duplicates are refused", async () => {
    const base = `/api/workspaces/${workspaceId}/invites`;
    const res = await workspaceInvitesHandler(req("POST", base, owner, { email: inviteEmail, role: "contributor" }), ctx);
    expect(res.status, await res.clone().text()).toBe(201);
    const data = (await res.json()) as { invite: { id: string }; acceptUrl: string };
    inviteId = data.invite.id;
    expect(data.acceptUrl).toMatch(/accept-invite\.html\?token=/);
    const rows = await auditRows("workspace.invite_create", inviteId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actor_user_id: owner,
      actor_email: `${owner}@example.com`,
      target_type: "workspace_invite",
      target_id: inviteId,
    });
    expect(rows[0].meta).toMatchObject({ workspaceId, email: inviteEmail, role: "contributor" });

    const dup = await workspaceInvitesHandler(req("POST", base, admin, { email: inviteEmail, role: "viewer" }), ctx);
    expect(dup.status).toBe(409);
    const member = await workspaceInvitesHandler(req("POST", base, owner, { email: `${editor}@example.com`, role: "viewer" }), ctx);
    expect(member.status).toBe(409);
  }, 30_000);

  it("copy link and resend: viewer refused, admin allowed and logged", async () => {
    const item = `/api/workspaces/${workspaceId}/invites/${inviteId}`;
    const denied = await workspaceInvitesHandler(req("POST", `${item}/link`, viewer), ctx);
    expect(denied.status).toBe(403);
    const deniedResend = await workspaceInvitesHandler(req("POST", `${item}/resend`, editor), ctx);
    expect(deniedResend.status).toBe(403);

    const link = await workspaceInvitesHandler(req("POST", `${item}/link`, admin), ctx);
    expect(link.status, await link.clone().text()).toBe(200);
    expect(((await link.json()) as { acceptUrl: string }).acceptUrl).toMatch(/token=/);
    expect(await auditRows("workspace.invite_link", inviteId)).toHaveLength(1);

    const resend = await workspaceInvitesHandler(req("POST", `${item}/resend`, admin), ctx);
    expect(resend.status).toBe(200);
    const rows = await auditRows("workspace.invite_resend", inviteId);
    expect(rows).toHaveLength(1);
    expect(rows[0].actor_user_id).toBe(admin);
  }, 30_000);

  it("role change: editor refused, admin cannot change another Admin, owner change is logged", async () => {
    const path = (u: string) => `/api/workspaces/${workspaceId}/members/${u}`;
    const byEditor = await workspacesHandler(req("PATCH", path(viewer), editor, { role: "contributor" }), ctx);
    expect(byEditor.status).toBe(403);
    expect(await auditRows("workspace.member_role_change", viewer)).toHaveLength(0);

    const adminOnOwner = await workspacesHandler(req("PATCH", path(owner), admin, { role: "viewer" }), ctx);
    expect(adminOnOwner.status).toBe(403);

    const ok = await workspacesHandler(req("PATCH", path(editor), owner, { role: "contributor" }), ctx);
    expect(ok.status, await ok.clone().text()).toBe(200);
    const rows = await auditRows("workspace.member_role_change", editor);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor_user_id: owner, target_type: "workspace_member" });
    expect(rows[0].meta).toMatchObject({ workspaceId, from: "editor", to: "contributor" });
  }, 30_000);

  it("remove: viewer refused, admin removes and it is logged", async () => {
    const path = `/api/workspaces/${workspaceId}/members/${viewer}?storyAction=keep`;
    const byViewer = await workspacesHandler(req("DELETE", `/api/workspaces/${workspaceId}/members/${editor}`, viewer), ctx);
    expect(byViewer.status).toBe(403);
    const ok = await workspacesHandler(req("DELETE", path, admin), ctx);
    expect(ok.status, await ok.clone().text()).toBe(200);
    const rows = await auditRows("workspace.member_remove", viewer);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor_user_id: admin, actor_email: `${admin}@example.com` });
    expect(rows[0].meta).toMatchObject({ previousRole: "viewer", storyAction: "keep" });
  }, 30_000);

  it("revoke: editor refused, owner revokes and it is logged", async () => {
    const item = `/api/workspaces/${workspaceId}/invites/${inviteId}`;
    const byEditor = await workspaceInvitesHandler(req("DELETE", item, editor), ctx);
    expect(byEditor.status).toBe(403);
    const ok = await workspaceInvitesHandler(req("DELETE", item, owner), ctx);
    expect(ok.status).toBe(200);
    expect(await auditRows("workspace.invite_revoke", inviteId)).toHaveLength(1);
  }, 30_000);
});
