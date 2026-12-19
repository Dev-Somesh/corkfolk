import type { DbClient } from "./db";
import { ApiError } from "./http";

export type WorkspaceRole =
  | "owner"
  | "admin"
  | "editor"
  | "contributor"
  | "viewer";

export type StaffRole = "super_admin" | "support";
export type BoardVisibility = "public" | "unlisted" | "private";
export type WorkspaceStatus = "active" | "read_only" | "suspended";

export type PolicyAction =
  | "board.view_public"
  | "board.view_unlisted"
  | "board.view_private"
  | "story.submit"
  | "story.publish"
  | "story.edit"
  | "story.delete"
  | "consent.view"
  | "board.create"
  | "board.delete"
  | "board.manage_settings"
  | "board.grant_role"
  | "invite.create"
  | "invite.revoke"
  | "member.invite"
  | "member.remove"
  | "member.change_role"
  | "billing.manage"
  | "workspace.delete"
  | "workspace.transfer_ownership"
  | "workspace.export";

export interface PolicyStaffGrant {
  role: StaffRole;
  expiresAt?: string | Date | null;
}

export interface PolicyUser {
  userId?: string | null;
  accountStatus?: "active" | "suspended" | "banned";
  staff?: PolicyStaffGrant | null;
  workspaceRole?: WorkspaceRole | null;
  boardGrantRole?: Exclude<WorkspaceRole, "owner"> | null;
  isGuestWithInvite?: boolean;
  isUnlistedLinkHolder?: boolean;
}

export interface PolicyResource {
  workspaceId?: string;
  workspaceStatus?: WorkspaceStatus;
  boardId?: string;
  visibility?: BoardVisibility;
  namedMemberIds?: string[];
  targetUserId?: string;
  targetCurrentRole?: WorkspaceRole | null;
  targetNewRole?: WorkspaceRole | null;
  grantRole?: WorkspaceRole | null;
}

const ROLE_RANK: Record<WorkspaceRole, number> = {
  viewer: 1,
  contributor: 2,
  editor: 3,
  admin: 4,
  owner: 5,
};

const READ_ONLY_ACTIONS = new Set<PolicyAction>([
  "board.view_public",
  "board.view_unlisted",
  "board.view_private",
  "consent.view",
  "workspace.export",
]);

const BOARD_SCOPED_ACTIONS = new Set<PolicyAction>([
  "board.view_public",
  "board.view_unlisted",
  "board.view_private",
  "story.submit",
  "story.publish",
  "story.edit",
  "story.delete",
  "consent.view",
  "board.delete",
  "board.manage_settings",
  "board.grant_role",
  "invite.create",
  "invite.revoke",
]);

export function roleRank(role: WorkspaceRole | null | undefined): number {
  if (!role) return 0;
  return ROLE_RANK[role] ?? 0;
}

export function maxWorkspaceRole(
  a: WorkspaceRole | null | undefined,
  b: WorkspaceRole | null | undefined
): WorkspaceRole | null {
  if (!a && !b) return null;
  if (!a) return b ?? null;
  if (!b) return a;
  return roleRank(a) >= roleRank(b) ? a : b;
}

export function isActiveStaffGrant(
  staff: PolicyStaffGrant | null | undefined,
  now = Date.now()
): staff is PolicyStaffGrant {
  if (!staff) return false;
  if (!staff.expiresAt) return true;
  const ts =
    staff.expiresAt instanceof Date
      ? staff.expiresAt.getTime()
      : Date.parse(staff.expiresAt);
  if (Number.isNaN(ts)) return false;
  return ts > now;
}

/**
 * Pure policy check matching every row & rule of docs/RBAC-AND-PLANS.md Section 2 & 3.
 */
export function can(
  user: PolicyUser,
  action: PolicyAction,
  resource: PolicyResource = {}
): boolean {
  if (user.accountStatus === "banned" || user.accountStatus === "suspended") {
    return false;
  }

  // Staff access comes from staff_users keyed by userId (sub), never by email.
  if (user.userId && isActiveStaffGrant(user.staff)) {
    if (user.staff.role === "super_admin") {
      return true;
    }
    if (user.staff.role === "support" && READ_ONLY_ACTIONS.has(action)) {
      return true;
    }
  }

  const wsStatus = resource.workspaceStatus ?? "active";
  if (wsStatus === "suspended") {
    return false;
  }
  if (
    wsStatus === "read_only" &&
    !READ_ONLY_ACTIONS.has(action) &&
    action !== "billing.manage" &&
    action !== "workspace.delete"
  ) {
    return false;
  }

  const wsRole = user.workspaceRole ?? null;
  const cappedGrantRole =
    user.boardGrantRole && (user.boardGrantRole as string) !== "owner"
      ? user.boardGrantRole
      : null;

  const effectiveRole = BOARD_SCOPED_ACTIONS.has(action)
    ? maxWorkspaceRole(wsRole, cappedGrantRole)
    : wsRole;

  // Private boards can be restricted to named members (plus explicit board grants or workspace owner).
  if (
    resource.visibility === "private" &&
    Array.isArray(resource.namedMemberIds) &&
    BOARD_SCOPED_ACTIONS.has(action) &&
    wsRole !== "owner" &&
    !cappedGrantRole
  ) {
    const isNamed = Boolean(
      user.userId && resource.namedMemberIds.includes(user.userId)
    );
    if (!isNamed) {
      return false;
    }
  }

  const rank = roleRank(effectiveRole);
  const wsRank = roleRank(wsRole);

  switch (action) {
    case "board.view_public": {
      if (resource.visibility === "private") {
        return rank >= ROLE_RANK.viewer;
      }
      if (resource.visibility === "unlisted") {
        return (
          rank >= ROLE_RANK.viewer ||
          Boolean(user.isUnlistedLinkHolder) ||
          Boolean(user.isGuestWithInvite)
        );
      }
      return true;
    }

    case "board.view_unlisted":
      return (
        rank >= ROLE_RANK.viewer ||
        Boolean(user.isUnlistedLinkHolder) ||
        Boolean(user.isGuestWithInvite)
      );

    case "board.view_private":
      return rank >= ROLE_RANK.viewer;

    case "story.submit":
      return rank >= ROLE_RANK.contributor || Boolean(user.isGuestWithInvite);

    case "story.publish":
    case "story.edit":
    case "story.delete":
    case "consent.view":
    case "invite.create":
    case "invite.revoke":
      return rank >= ROLE_RANK.editor;

    case "board.create":
      return wsRank >= ROLE_RANK.admin;

    case "board.delete":
    case "board.manage_settings":
      return rank >= ROLE_RANK.admin;

    case "board.grant_role": {
      if (rank < ROLE_RANK.admin) return false;
      if (resource.grantRole === "owner") return false;
      if (
        resource.targetUserId &&
        user.userId &&
        resource.targetUserId === user.userId
      ) {
        // Nobody can raise their own role via a board grant.
        if (
          resource.grantRole &&
          roleRank(resource.grantRole) > roleRank(effectiveRole)
        ) {
          return false;
        }
      }
      return true;
    }

    case "member.invite": {
      if (wsRank < ROLE_RANK.admin) return false;
      if (resource.targetNewRole === "owner") return false;
      if (wsRole === "admin" && resource.targetNewRole === "admin") {
        return false;
      }
      return true;
    }

    case "member.remove": {
      if (wsRank < ROLE_RANK.admin) return false;
      if (resource.targetCurrentRole === "owner") return false;
      if (wsRole === "admin" && resource.targetCurrentRole === "admin") {
        return false;
      }
      return true;
    }

    case "member.change_role": {
      if (wsRank < ROLE_RANK.admin) return false;
      if (resource.targetCurrentRole === "owner") return false;
      if (resource.targetNewRole === "owner") return false;

      // Nobody can raise their own role.
      if (
        resource.targetUserId &&
        user.userId &&
        resource.targetUserId === user.userId
      ) {
        if (
          !resource.targetNewRole ||
          roleRank(resource.targetNewRole) > wsRank ||
          wsRole === "owner"
        ) {
          return false;
        }
      }

      // Admins cannot promote anyone to admin/owner or change another admin's role.
      if (wsRole === "admin") {
        if (resource.targetCurrentRole === "admin") return false;
        if (resource.targetNewRole === "admin") return false;
      }
      return true;
    }

    case "billing.manage":
    case "workspace.delete":
      return wsRole === "owner";

    case "workspace.transfer_ownership":
      if (wsRole !== "owner") return false;
      if (
        resource.targetUserId &&
        user.userId &&
        resource.targetUserId === user.userId
      ) {
        return false;
      }
      return true;

    case "workspace.export":
      return wsRank >= ROLE_RANK.admin;

    default:
      return false;
  }
}

export function requirePolicy(
  user: PolicyUser,
  action: PolicyAction,
  resource: PolicyResource = {}
): void {
  if (!can(user, action, resource)) {
    throw new ApiError(
      403,
      "FORBIDDEN",
      "You do not have permission to perform this action."
    );
  }
}

interface StaffUserRow extends Record<string, unknown> {
  user_id: string;
  role: StaffRole;
  expires_at: string | null;
}

interface WorkspaceMemberRoleRow extends Record<string, unknown> {
  role: WorkspaceRole;
  workspace_status: WorkspaceStatus;
}

interface BoardGrantRow extends Record<string, unknown> {
  role: Exclude<WorkspaceRole, "owner">;
}

/**
 * Loads active staff grant (keyed by userId / sub) using table-owner/service context
 * or the current user's SECURITY DEFINER helper.
 */
export async function loadStaffGrant(
  db: DbClient,
  userId: string
): Promise<PolicyStaffGrant | null> {
  const cleanId = String(userId || "").trim();
  if (!cleanId) return null;

  const res = await db.query<StaffUserRow>(
    `SELECT user_id, role, expires_at
     FROM public.staff_users
     WHERE user_id = $1
       AND (expires_at IS NULL OR expires_at > now())
     LIMIT 1`,
    [cleanId]
  );

  const row = res.rows[0];
  if (!row) return null;
  return { role: row.role, expiresAt: row.expires_at };
}

/**
 * Loads workspace role, optional board grant, and workspace status from Postgres.
 */
export async function loadWorkspacePolicyContext(
  db: DbClient,
  params: {
    userId: string;
    workspaceId: string;
    boardId?: string;
    accountStatus?: "active" | "suspended" | "banned";
    staff?: PolicyStaffGrant | null;
  }
): Promise<{ user: PolicyUser; workspaceStatus: WorkspaceStatus }> {
  const wsRes = await db.query<{ status: WorkspaceStatus }>(
    `SELECT status FROM public.workspaces WHERE id = $1 LIMIT 1`,
    [params.workspaceId]
  );
  const workspace = wsRes.rows[0];
  if (!workspace) {
    throw new ApiError(404, "NOT_FOUND", "Workspace not found.");
  }

  const memberRes = await db.query<WorkspaceMemberRoleRow>(
    `SELECT wm.role, w.status AS workspace_status
     FROM public.workspace_members wm
     JOIN public.workspaces w ON w.id = wm.workspace_id
     WHERE wm.workspace_id = $1 AND wm.user_id = $2
     LIMIT 1`,
    [params.workspaceId, params.userId]
  );

  let boardGrantRole: Exclude<WorkspaceRole, "owner"> | null = null;
  if (params.boardId) {
    const grantRes = await db.query<BoardGrantRow>(
      `SELECT role
       FROM public.board_grants
       WHERE board_id = $1 AND user_id = $2
       LIMIT 1`,
      [params.boardId, params.userId]
    );
    boardGrantRole = grantRes.rows[0]?.role ?? null;
  }

  return {
    workspaceStatus: workspace.status,
    user: {
      userId: params.userId,
      accountStatus: params.accountStatus ?? "active",
      staff: params.staff ?? null,
      workspaceRole: memberRes.rows[0]?.role ?? null,
      boardGrantRole,
    },
  };
}
