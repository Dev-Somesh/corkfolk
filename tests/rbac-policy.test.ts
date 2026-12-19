import crypto from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Pool } from "@neondatabase/serverless";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DbClient } from "../netlify/functions/_lib/db";
import {
  applyWorkspaceDowngrade,
  assertWithinLimit,
  FREE_TIER_LIMITS,
  getWorkspaceUsageSummary,
  hasFeature,
  withinLimit,
  type UsageMetric,
} from "../netlify/functions/_lib/entitlements";
import { ApiError } from "../netlify/functions/_lib/http";
import {
  can,
  requirePolicy,
  type PolicyAction,
  type PolicyUser,
  type WorkspaceRole,
} from "../netlify/functions/_lib/policy";

const ALL_ROLES: WorkspaceRole[] = [
  "owner",
  "admin",
  "editor",
  "contributor",
  "viewer",
];

function userWithRole(role: WorkspaceRole, userId = `user-${role}`): PolicyUser {
  return { userId, accountStatus: "active", workspaceRole: role };
}

function loadDevDatabaseUrl(): string | null {
  try {
    const neonCfg = JSON.parse(
      readFileSync(resolve(process.cwd(), ".neon"), "utf8")
    );
    if (neonCfg?.branch !== "dev") return null;
  } catch {
    return null;
  }

  if (process.env.DATABASE_URL?.trim()) {
    return process.env.DATABASE_URL.trim();
  }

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
    if (key === "DATABASE_URL" && val) {
      return val;
    }
  }
  return null;
}

describe("C2: RBAC-AND-PLANS Section 2 permission matrix (one test per row)", () => {
  it("Row 1: View public / unlisted board — all 5 roles + guest (link only)", () => {
    for (const role of ALL_ROLES) {
      expect(
        can(userWithRole(role), "board.view_public", { visibility: "public" })
      ).toBe(true);
      expect(
        can(userWithRole(role), "board.view_unlisted", {
          visibility: "unlisted",
        })
      ).toBe(true);
    }

    // Anonymous guest can view public boards, and unlisted boards ONLY with link/invite
    const anon: PolicyUser = { userId: null };
    expect(can(anon, "board.view_public", { visibility: "public" })).toBe(true);
    expect(can(anon, "board.view_unlisted", { visibility: "unlisted" })).toBe(
      false
    );

    const unlistedHolder: PolicyUser = {
      userId: null,
      isUnlistedLinkHolder: true,
    };
    expect(
      can(unlistedHolder, "board.view_unlisted", { visibility: "unlisted" })
    ).toBe(true);

    const inviteGuest: PolicyUser = { userId: null, isGuestWithInvite: true };
    expect(
      can(inviteGuest, "board.view_unlisted", { visibility: "unlisted" })
    ).toBe(true);
  });

  it("Row 2: View private board — all 5 workspace roles allowed, guest denied, named-member restriction honored", () => {
    for (const role of ALL_ROLES) {
      expect(
        can(userWithRole(role), "board.view_private", { visibility: "private" })
      ).toBe(true);
    }

    expect(
      can({ userId: null, isGuestWithInvite: true }, "board.view_private", {
        visibility: "private",
      })
    ).toBe(false);
    expect(
      can({ userId: "outsider", workspaceRole: null }, "board.view_private", {
        visibility: "private",
      })
    ).toBe(false);

    // Private board restricted to named members only
    expect(
      can(userWithRole("viewer", "u-unlisted"), "board.view_private", {
        visibility: "private",
        namedMemberIds: ["u-named"],
      })
    ).toBe(false);
    expect(
      can(userWithRole("viewer", "u-named"), "board.view_private", {
        visibility: "private",
        namedMemberIds: ["u-named"],
      })
    ).toBe(true);
    // Workspace owner always retains access
    expect(
      can(userWithRole("owner", "u-owner"), "board.view_private", {
        visibility: "private",
        namedMemberIds: ["u-named"],
      })
    ).toBe(true);
  });

  it("Row 3: Submit a story (held for review) — owner, admin, editor, contributor, guest with invite allowed; viewer denied", () => {
    expect(can(userWithRole("owner"), "story.submit")).toBe(true);
    expect(can(userWithRole("admin"), "story.submit")).toBe(true);
    expect(can(userWithRole("editor"), "story.submit")).toBe(true);
    expect(can(userWithRole("contributor"), "story.submit")).toBe(true);
    expect(can(userWithRole("viewer"), "story.submit")).toBe(false);

    expect(can({ userId: null, isGuestWithInvite: true }, "story.submit")).toBe(
      true
    );
    expect(can({ userId: null, isGuestWithInvite: false }, "story.submit")).toBe(
      false
    );
  });

  it("Row 4: Publish, edit or remove any story — owner, admin, editor allowed; contributor, viewer, guest denied", () => {
    const actions: PolicyAction[] = [
      "story.publish",
      "story.edit",
      "story.delete",
    ];
    for (const action of actions) {
      expect(can(userWithRole("owner"), action)).toBe(true);
      expect(can(userWithRole("admin"), action)).toBe(true);
      expect(can(userWithRole("editor"), action)).toBe(true);
      expect(can(userWithRole("contributor"), action)).toBe(false);
      expect(can(userWithRole("viewer"), action)).toBe(false);
      expect(can({ userId: null, isGuestWithInvite: true }, action)).toBe(
        false
      );
    }
  });

  it("Row 5: See consent records — owner, admin, editor allowed; contributor, viewer, guest denied", () => {
    expect(can(userWithRole("owner"), "consent.view")).toBe(true);
    expect(can(userWithRole("admin"), "consent.view")).toBe(true);
    expect(can(userWithRole("editor"), "consent.view")).toBe(true);
    expect(can(userWithRole("contributor"), "consent.view")).toBe(false);
    expect(can(userWithRole("viewer"), "consent.view")).toBe(false);
    expect(can({ userId: null, isGuestWithInvite: true }, "consent.view")).toBe(
      false
    );
  });

  it("Row 6: Create / delete boards — owner and admin allowed; editor, contributor, viewer, guest denied", () => {
    for (const action of ["board.create", "board.delete"] as PolicyAction[]) {
      expect(can(userWithRole("owner"), action)).toBe(true);
      expect(can(userWithRole("admin"), action)).toBe(true);
      expect(can(userWithRole("editor"), action)).toBe(false);
      expect(can(userWithRole("contributor"), action)).toBe(false);
      expect(can(userWithRole("viewer"), action)).toBe(false);
      expect(can({ userId: null, isGuestWithInvite: true }, action)).toBe(
        false
      );
    }
  });

  it("Row 7: Change board visibility and roles list — owner and admin allowed; editor, contributor, viewer, guest denied", () => {
    expect(can(userWithRole("owner"), "board.manage_settings")).toBe(true);
    expect(can(userWithRole("admin"), "board.manage_settings")).toBe(true);
    expect(can(userWithRole("editor"), "board.manage_settings")).toBe(false);
    expect(can(userWithRole("contributor"), "board.manage_settings")).toBe(
      false
    );
    expect(can(userWithRole("viewer"), "board.manage_settings")).toBe(false);
    expect(
      can({ userId: null, isGuestWithInvite: true }, "board.manage_settings")
    ).toBe(false);
  });

  it("Row 8: Create / revoke invite links — owner, admin, editor allowed; contributor, viewer, guest denied", () => {
    for (const action of ["invite.create", "invite.revoke"] as PolicyAction[]) {
      expect(can(userWithRole("owner"), action)).toBe(true);
      expect(can(userWithRole("admin"), action)).toBe(true);
      expect(can(userWithRole("editor"), action)).toBe(true);
      expect(can(userWithRole("contributor"), action)).toBe(false);
      expect(can(userWithRole("viewer"), action)).toBe(false);
      expect(can({ userId: null, isGuestWithInvite: true }, action)).toBe(
        false
      );
    }
  });

  it("Row 9: Invite / remove members, change roles — owner full (except self-demote/owner), admin only below admin, nobody raises own role", () => {
    const owner = userWithRole("owner", "u-owner");
    const admin = userWithRole("admin", "u-admin");

    // Owner can invite/modify admin, editor, contributor, viewer
    expect(
      can(owner, "member.invite", { targetNewRole: "admin" })
    ).toBe(true);
    expect(
      can(owner, "member.change_role", {
        targetUserId: "u-editor",
        targetCurrentRole: "editor",
        targetNewRole: "admin",
      })
    ).toBe(true);
    expect(
      can(owner, "member.remove", {
        targetUserId: "u-admin",
        targetCurrentRole: "admin",
      })
    ).toBe(true);

    // Owner cannot be removed or demoted via member.remove / member.change_role (must transfer ownership)
    expect(
      can(owner, "member.remove", {
        targetUserId: "u-owner",
        targetCurrentRole: "owner",
      })
    ).toBe(false);
    expect(
      can(owner, "member.change_role", {
        targetUserId: "u-other",
        targetCurrentRole: "admin",
        targetNewRole: "owner",
      })
    ).toBe(false);

    // Admin can manage editor/contributor/viewer, NOT owners or other admins
    expect(
      can(admin, "member.invite", { targetNewRole: "editor" })
    ).toBe(true);
    expect(
      can(admin, "member.invite", { targetNewRole: "admin" })
    ).toBe(false);
    expect(
      can(admin, "member.invite", { targetNewRole: "owner" })
    ).toBe(false);
    expect(
      can(admin, "member.remove", {
        targetUserId: "u-other-admin",
        targetCurrentRole: "admin",
      })
    ).toBe(false);
    expect(
      can(admin, "member.remove", {
        targetUserId: "u-owner",
        targetCurrentRole: "owner",
      })
    ).toBe(false);
    expect(
      can(admin, "member.change_role", {
        targetUserId: "u-contrib",
        targetCurrentRole: "contributor",
        targetNewRole: "editor",
      })
    ).toBe(true);
    expect(
      can(admin, "member.change_role", {
        targetUserId: "u-contrib",
        targetCurrentRole: "contributor",
        targetNewRole: "admin",
      })
    ).toBe(false);

    // Nobody can raise their own role
    expect(
      can(admin, "member.change_role", {
        targetUserId: "u-admin",
        targetCurrentRole: "admin",
        targetNewRole: "owner",
      })
    ).toBe(false);
    expect(
      can(userWithRole("editor", "u-ed"), "member.change_role", {
        targetUserId: "u-ed",
        targetCurrentRole: "editor",
        targetNewRole: "admin",
      })
    ).toBe(false);

    // Editor, contributor, viewer, guest cannot manage members
    for (const role of ["editor", "contributor", "viewer"] as WorkspaceRole[]) {
      expect(can(userWithRole(role), "member.invite")).toBe(false);
      expect(can(userWithRole(role), "member.remove")).toBe(false);
      expect(can(userWithRole(role), "member.change_role")).toBe(false);
    }
    expect(can({ userId: null, isGuestWithInvite: true }, "member.invite")).toBe(
      false
    );
  });

  it("Row 10: Billing, plan, invoices — owner only", () => {
    expect(can(userWithRole("owner"), "billing.manage")).toBe(true);
    for (const role of ["admin", "editor", "contributor", "viewer"] as WorkspaceRole[]) {
      expect(can(userWithRole(role), "billing.manage")).toBe(false);
    }
    expect(
      can({ userId: null, isGuestWithInvite: true }, "billing.manage")
    ).toBe(false);
  });

  it("Row 11: Delete workspace, transfer ownership — owner only", () => {
    const owner = userWithRole("owner", "u-owner");
    expect(can(owner, "workspace.delete")).toBe(true);
    expect(
      can(owner, "workspace.transfer_ownership", { targetUserId: "u-admin" })
    ).toBe(true);
    // Cannot transfer to self
    expect(
      can(owner, "workspace.transfer_ownership", { targetUserId: "u-owner" })
    ).toBe(false);

    for (const role of ["admin", "editor", "contributor", "viewer"] as WorkspaceRole[]) {
      expect(can(userWithRole(role), "workspace.delete")).toBe(false);
      expect(
        can(userWithRole(role), "workspace.transfer_ownership", {
          targetUserId: "u-other",
        })
      ).toBe(false);
    }
    expect(
      can({ userId: null, isGuestWithInvite: true }, "workspace.delete")
    ).toBe(false);
  });

  it("Row 12: Export all data — owner and admin allowed; editor, contributor, viewer, guest denied", () => {
    expect(can(userWithRole("owner"), "workspace.export")).toBe(true);
    expect(can(userWithRole("admin"), "workspace.export")).toBe(true);
    expect(can(userWithRole("editor"), "workspace.export")).toBe(false);
    expect(can(userWithRole("contributor"), "workspace.export")).toBe(false);
    expect(can(userWithRole("viewer"), "workspace.export")).toBe(false);
    expect(
      can({ userId: null, isGuestWithInvite: true }, "workspace.export")
    ).toBe(false);
  });

  it("enforces per-board grants, staff_users (super_admin vs time-limited support), and read_only/suspended workspace states", () => {
    // Contributor elevated to editor on one board only:
    const grantedEditor: PolicyUser = {
      userId: "u-contrib",
      accountStatus: "active",
      workspaceRole: "contributor",
      boardGrantRole: "editor",
    };
    expect(can(grantedEditor, "story.publish")).toBe(true);
    expect(can(grantedEditor, "consent.view")).toBe(true);
    // Board grant never grants workspace-level permissions
    expect(can(grantedEditor, "board.create")).toBe(false);
    expect(can(grantedEditor, "member.invite")).toBe(false);
    expect(can(grantedEditor, "workspace.export")).toBe(false);
    // Board grant can never be 'owner'
    expect(
      can(userWithRole("admin", "u-admin"), "board.grant_role", {
        targetUserId: "u-contrib",
        grantRole: "owner",
      })
    ).toBe(false);

    // Staff roles
    const superAdmin: PolicyUser = {
      userId: "u-staff-1",
      accountStatus: "active",
      staff: { role: "super_admin" },
    };
    expect(can(superAdmin, "workspace.delete")).toBe(true);

    const activeSupport: PolicyUser = {
      userId: "u-staff-2",
      accountStatus: "active",
      staff: {
        role: "support",
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
    };
    expect(can(activeSupport, "board.view_private")).toBe(true);
    expect(can(activeSupport, "consent.view")).toBe(true);
    expect(can(activeSupport, "story.publish")).toBe(false);
    expect(can(activeSupport, "workspace.delete")).toBe(false);

    const expiredSupport: PolicyUser = {
      userId: "u-staff-3",
      accountStatus: "active",
      staff: {
        role: "support",
        expiresAt: new Date(Date.now() - 60_000).toISOString(),
      },
    };
    expect(can(expiredSupport, "board.view_private")).toBe(false);

    // Read-only workspace (downgrade grace): reads & billing ok, writes blocked
    const owner = userWithRole("owner");
    expect(
      can(owner, "board.view_private", { workspaceStatus: "read_only" })
    ).toBe(true);
    expect(
      can(owner, "billing.manage", { workspaceStatus: "read_only" })
    ).toBe(true);
    expect(
      can(owner, "story.publish", { workspaceStatus: "read_only" })
    ).toBe(false);
    expect(
      can(owner, "board.create", { workspaceStatus: "read_only" })
    ).toBe(false);

    // Suspended workspace blocks all non-staff actions
    expect(
      can(owner, "board.view_public", { workspaceStatus: "suspended" })
    ).toBe(false);
    expect(() =>
      requirePolicy(userWithRole("viewer"), "story.publish")
    ).toThrow(ApiError);
  });
});

describe("C3: Free-tier entitlements, withinLimit(), 80%/100% alerts, and read-only downgrade", () => {
  function createMockEntitlementsDb(opts: {
    planKey?: string;
    status?: "active" | "read_only" | "suspended";
    usage?: Partial<Record<UsageMetric, number>>;
    limits?: Partial<Record<string, number>>;
  }) {
    const planKey = opts.planKey ?? "free";
    let status = opts.status ?? "active";
    let currentPlan = planKey;
    const limits: Record<string, number> = {
      ...FREE_TIER_LIMITS,
      private_boards: 0,
      per_board_grants: 0,
      remove_badge: 0,
      audit_log_days: 7,
      ...opts.limits,
    };
    const usage: Record<UsageMetric, number> = {
      boards: 0,
      stories: 0,
      media: 0,
      storage_bytes: 0,
      seats: 1,
      active_invite_links: 0,
      ...opts.usage,
    };
    const alerts: Array<{
      alertKey: string;
      severity: string;
      value: number;
      limit: number;
    }> = [];

    const db: DbClient = {
      async query<T extends Record<string, unknown>>(
        sql: string,
        params: unknown[] = []
      ) {
        if (sql.includes("FROM public.workspaces")) {
          return {
            rows: [
              {
                id: String(params[0] ?? "ws-1"),
                name: "Test WS",
                slug: "ws-test",
                owner_user_id: "u-1",
                plan_key: currentPlan,
                status,
                is_personal: true,
                grace_until: null,
              } as unknown as T,
            ],
            rowCount: 1,
          };
        }
        if (sql.includes("FROM public.plan_entitlements") && sql.includes("metric = $2")) {
          const metric = String(params[1]);
          return {
            rows: [
              {
                plan_key: String(params[0]),
                metric,
                limit_value: limits[metric] ?? -1,
              } as unknown as T,
            ],
            rowCount: 1,
          };
        }
        if (sql.includes("FROM public.plan_entitlements")) {
          return {
            rows: Object.entries(limits).map(([metric, limit_value]) => ({
              plan_key: String(params[0]),
              metric,
              limit_value,
            })) as unknown as T[],
            rowCount: Object.keys(limits).length,
          };
        }
        if (sql.includes("FROM public.usage_counters") && sql.includes("metric = $2")) {
          const metric = String(params[1]) as UsageMetric;
          return {
            rows: [
              {
                workspace_id: String(params[0]),
                metric,
                value: usage[metric] ?? 0,
                updated_at: new Date().toISOString(),
              } as unknown as T,
            ],
            rowCount: 1,
          };
        }
        if (sql.includes("FROM public.usage_counters")) {
          return {
            rows: Object.entries(usage).map(([metric, value]) => ({
              workspace_id: String(params[0]),
              metric,
              value,
              updated_at: new Date().toISOString(),
            })) as unknown as T[],
            rowCount: Object.keys(usage).length,
          };
        }
        if (sql.includes("record_workspace_quota_alert")) {
          const alertKey = String(params[2]);
          const severity = String(params[3]);
          const value = Number(params[5]);
          const limit = Number(params[6]);
          alerts.push({ alertKey, severity, value, limit });
          return {
            rows: [{ id: "alert-1" } as unknown as T],
            rowCount: 1,
          };
        }
        if (sql.includes("UPDATE public.workspaces")) {
          currentPlan = String(params[1]);
          status = String(params[2]) as "active" | "read_only" | "suspended";
          return { rows: [], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
    };

    return { db, alerts, getState: () => ({ currentPlan, status }) };
  }

  it("matches exact free-tier limits: 1 board, 25 stories, 25 media, 25 MB storage, 5 seats, 1 active invite link", () => {
    expect(FREE_TIER_LIMITS).toEqual({
      boards: 1,
      stories: 25,
      media: 25,
      storage_bytes: 26_214_400,
      seats: 5,
      active_invite_links: 1,
    });
  });

  it("allows below 80%, records 80% warning alert, and blocks + records 100% critical alert at limit", async () => {
    // 19 -> 20 out of 25 stories = 80% warning, allowed
    const mock80 = createMockEntitlementsDb({ usage: { stories: 19 } });
    const res80 = await withinLimit(mock80.db, "ws-1", "stories", 1);
    expect(res80.allowed).toBe(true);
    expect(res80.reached80).toBe(true);
    expect(res80.reached100).toBe(false);
    expect(res80.alertSeverity).toBe("warning");
    expect(res80.alertKey).toBe("workspace_stories_80");
    expect(res80.alertRecorded).toBe(true);
    expect(mock80.alerts).toHaveLength(1);

    // 25 -> 26 out of 25 stories = 100% critical, blocked
    const mock100 = createMockEntitlementsDb({ usage: { stories: 25 } });
    const res100 = await withinLimit(mock100.db, "ws-1", "stories", 1);
    expect(res100.allowed).toBe(false);
    expect(res100.reached100).toBe(true);
    expect(res100.alertSeverity).toBe("critical");
    expect(res100.alertKey).toBe("workspace_stories_100");
    expect(res100.reason).toBe("LIMIT_EXCEEDED");

    await expect(
      assertWithinLimit(mock100.db, "ws-1", "stories", 1)
    ).rejects.toMatchObject({
      status: 403,
      code: "QUOTA_EXCEEDED",
    });
  });

  it("transitions over-limit downgraded workspaces to read_only without deleting data", async () => {
    const mock = createMockEntitlementsDb({
      planKey: "plus",
      usage: { boards: 3, stories: 40, seats: 8 },
    });
    const out = await applyWorkspaceDowngrade(mock.db, "ws-1", "free", 14);
    expect(out.status).toBe("read_only");
    expect(out.graceUntil).toBeTruthy();
    expect(out.overLimitMetrics).toEqual(["boards", "stories", "seats"]);

    const blocked = await withinLimit(mock.db, "ws-1", "stories", 1);
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toBe("WORKSPACE_READ_ONLY");
  });
});

const devDbUrl = loadDevDatabaseUrl();
const describeDev = devDbUrl ? describe : describe.skip;

async function withAppRole<T>(
  pool: Pool,
  userId: string | null,
  fn: (client: DbClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE corkfolk_app");
    await client.query("SELECT set_config('app.current_user_id', $1, true)", [
      userId ?? "",
    ]);
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

describeDev("C1 & C3: Neon dev DB schema, RLS, triggers, and withinLimit()", () => {
  const suffix = crypto.randomBytes(5).toString("hex");
  const ownerId = `rbac-owner-${suffix}`;
  const adminId = `rbac-admin-${suffix}`;
  const contribId = `rbac-contrib-${suffix}`;
  const viewerId = `rbac-viewer-${suffix}`;
  const outsiderId = `rbac-outsider-${suffix}`;
  const staffId = `rbac-staff-${suffix}`;

  let pool: Pool;
  let workspaceId: string;
  let boardId: string;

  beforeAll(async () => {
    pool = new Pool({ connectionString: devDbUrl! });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      await client.query(
        `INSERT INTO public.accounts (user_id, email, display_name, plan_tier, status)
         VALUES
           ($1, $2, 'RBAC Owner', 'free', 'active'),
           ($3, $4, 'RBAC Admin', 'free', 'active'),
           ($5, $6, 'RBAC Contrib', 'free', 'active'),
           ($7, $8, 'RBAC Viewer', 'free', 'active'),
           ($9, $10, 'RBAC Outsider', 'free', 'active')`,
        [
          ownerId, `${ownerId}@test.local`,
          adminId, `${adminId}@test.local`,
          contribId, `${contribId}@test.local`,
          viewerId, `${viewerId}@test.local`,
          outsiderId, `${outsiderId}@test.local`,
        ]
      );

      // Personal workspace is auto-created by trg_accounts_personal_workspace
      const wsRes = await client.query<{ id: string }>(
        `SELECT id FROM public.workspaces WHERE owner_user_id = $1 AND is_personal = true`,
        [ownerId]
      );
      workspaceId = wsRes.rows[0].id;

      await client.query(
        `INSERT INTO public.workspace_members (workspace_id, user_id, role, invited_by)
         VALUES
           ($1::uuid, $2, 'admin', $5),
           ($1::uuid, $3, 'contributor', $5),
           ($1::uuid, $4, 'viewer', $5)`,
        [workspaceId, adminId, contribId, viewerId, ownerId]
      );

      boardId = crypto.randomUUID();
      await client.query(
        `INSERT INTO public.boards (
           id, slug, title, visibility, status, created_by, workspace_id
         )
         VALUES ($1::uuid, $2, 'RBAC Private Board', 'private', 'active', $3, $4::uuid)`,
        [boardId, `rbac-priv-${suffix}`, ownerId, workspaceId]
      );

      await client.query(
        `INSERT INTO public.staff_users (user_id, role, notes)
         VALUES ($1, 'support', 'integration test staff')`,
        [staffId]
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
    if (pool) {
      const client = await pool.connect().catch(() => null);
      if (client) {
        try {
          await client.query(
            `DELETE FROM public.staff_users WHERE user_id = $1`,
            [staffId]
          );
          await client.query(
            `DELETE FROM public.boards WHERE id = $1::uuid`,
            [boardId]
          );
          await client.query(
            `DELETE FROM public.accounts WHERE user_id = ANY($1::text[])`,
            [[ownerId, adminId, contribId, viewerId, outsiderId]]
          );
        } finally {
          client.release();
        }
      }
      await pool.end().catch(() => {});
    }
  }, 30_000);

  it("enforces ENABLE + FORCE ROW LEVEL SECURITY across all public tables including new RBAC & plan tables", async () => {
    const res = await pool.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(`
      SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
      ORDER BY c.relname
    `);

    const names = res.rows.map((r) => r.relname);
    for (const required of [
      "workspaces",
      "workspace_members",
      "board_grants",
      "staff_users",
      "plans",
      "plan_entitlements",
      "usage_counters",
    ]) {
      expect(names).toContain(required);
    }

    for (const row of res.rows) {
      expect(row.relrowsecurity).toBe(true);
      expect(row.relforcerowsecurity).toBe(true);
    }
  }, 20_000);

  it("enforces has_workspace_role() RLS, admin boundaries, board_grants <= admin, staff_users isolation, and single-owner constraint", async () => {
    // Outsider cannot read workspace, workspace_members, private board, or usage_counters
    const outsiderRes = await withAppRole(pool, outsiderId, async (db) => {
      const ws = await db.query(
        `SELECT id FROM public.workspaces WHERE id = $1::uuid`,
        [workspaceId]
      );
      const priv = await db.query(
        `SELECT id FROM public.boards WHERE id = $1::uuid`,
        [boardId]
      );
      const uc = await db.query(
        `SELECT metric FROM public.usage_counters WHERE workspace_id = $1::uuid`,
        [workspaceId]
      );
      return { ws: ws.rows.length, priv: priv.rows.length, uc: uc.rows.length };
    });
    expect(outsiderRes).toEqual({ ws: 0, priv: 0, uc: 0 });

    // Viewer can read workspace & private board, cannot mutate workspace or read staff_users
    const viewerSeen = await withAppRole(pool, viewerId, async (db) => {
      const priv = await db.query(
        `SELECT id FROM public.boards WHERE id = $1::uuid`,
        [boardId]
      );
      return priv.rows.length;
    });
    expect(viewerSeen).toBe(1);

    await expect(
      withAppRole(pool, viewerId, async (db) => {
        await db.query(`SELECT * FROM public.staff_users`);
      })
    ).rejects.toThrow();

    // Admin CANNOT promote contributor to admin via RLS
    await expect(
      withAppRole(pool, adminId, async (db) => {
        await db.query(
          `UPDATE public.workspace_members
           SET role = 'admin'
           WHERE workspace_id = $1::uuid AND user_id = $2`,
          [workspaceId, contribId]
        );
      })
    ).rejects.toThrow();

    // board_grants CHECK constraint rejects 'owner'
    await expect(
      pool.query(
        `INSERT INTO public.board_grants (board_id, user_id, role, granted_by)
         VALUES ($1::uuid, $2, 'owner', $3)`,
        [boardId, contribId, ownerId]
      )
    ).rejects.toThrow();

    // Trigger prevents removing or demoting the last workspace owner
    await expect(
      pool.query(
        `DELETE FROM public.workspace_members
         WHERE workspace_id = $1::uuid AND user_id = $2`,
        [workspaceId, ownerId]
      )
    ).rejects.toThrow();
    await expect(
      pool.query(
        `UPDATE public.workspace_members SET role = 'admin'
         WHERE workspace_id = $1::uuid AND user_id = $2`,
        [workspaceId, ownerId]
      )
    ).rejects.toThrow();
  }, 30_000);

  it("keeps usage_counters in sync via triggers and records deduplicated 80%/100% platform_alerts via withinLimit()", async () => {
    const summary = await withAppRole(pool, ownerId, async (db) =>
      getWorkspaceUsageSummary(db, workspaceId)
    );
    expect(summary.planKey).toBe("free");
    expect(summary.metrics.boards).toMatchObject({ used: 1, limit: 1, atLimit: true });
    expect(summary.metrics.seats).toMatchObject({ used: 4, limit: 5, warning80: true });
    expect(summary.metrics.stories.limit).toBe(25);
    expect(summary.metrics.media.limit).toBe(25);
    expect(summary.metrics.storage_bytes.limit).toBe(26_214_400);
    expect(summary.metrics.active_invite_links.limit).toBe(1);
    expect(await withAppRole(pool, ownerId, (db) => hasFeature(db, workspaceId, "private_boards"))).toBe(false);

    // Free tier has 1 board already -> withinLimit('boards') returns allowed: false and records critical 100% alert
    const boardCheck = await withAppRole(pool, ownerId, (db) =>
      withinLimit(db, workspaceId, "boards", 1)
    );
    expect(boardCheck.allowed).toBe(false);
    expect(boardCheck.reached100).toBe(true);
    expect(boardCheck.alertKey).toBe("workspace_boards_100");
    expect(boardCheck.alertRecorded).toBe(true);

    // Adding 5th seat (4 -> 5 of 5) hits 100% limit and is allowed, while 6th is blocked
    const seatCheck = await withAppRole(pool, ownerId, (db) =>
      withinLimit(db, workspaceId, "seats", 1)
    );
    expect(seatCheck.allowed).toBe(true);
    expect(seatCheck.projected).toBe(5);
    expect(seatCheck.reached100).toBe(true);
    expect(seatCheck.alertKey).toBe("workspace_seats_100");
    expect(seatCheck.alertSeverity).toBe("critical");

    // Set board story_count = 20 -> trigger updates usage_counters('stories') = 20 -> 80% warning alert
    await pool.query(
      `UPDATE public.boards SET story_count = 20 WHERE id = $1::uuid`,
      [boardId]
    );
    const storyCheck80 = await withAppRole(pool, ownerId, (db) =>
      withinLimit(db, workspaceId, "stories", 1)
    );
    expect(storyCheck80.allowed).toBe(true);
    expect(storyCheck80.used).toBe(20);
    expect(storyCheck80.reached80).toBe(true);
    expect(storyCheck80.alertSeverity).toBe("warning");
    expect(storyCheck80.alertRecorded).toBe(true);

    // Second check at same 80% threshold deduplicates (alertRecorded: false)
    const storyCheck80Repeat = await withAppRole(pool, ownerId, (db) =>
      withinLimit(db, workspaceId, "stories", 1)
    );
    expect(storyCheck80Repeat.alertRecorded).toBe(false);

    const alertsRes = await pool.query<{ alert_key: string; severity: string }>(
      `SELECT alert_key, severity FROM public.platform_alerts WHERE workspace_id = $1::uuid ORDER BY alert_key`,
      [workspaceId]
    );
    expect(alertsRes.rows).toEqual([
      { alert_key: "workspace_boards_100", severity: "critical" },
      { alert_key: "workspace_seats_100", severity: "critical" },
      { alert_key: "workspace_stories_80", severity: "warning" },
    ]);
  }, 30_000);
});
