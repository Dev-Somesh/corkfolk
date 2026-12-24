import { createRemoteJWKSet, jwtVerify } from "jose";
import { withServiceContext, withUserContext, type DbClient } from "./db";
import type { WorkspaceRole } from "./policy";
import { ApiError } from "./http";
import { assertTermsAccepted } from "./terms";

export type AccountPlan = "free" | "pro" | "custom";
export type AccountStatus = "active" | "suspended" | "banned";
export type MemberRole = "owner" | "editor";

export interface AccountRow extends Record<string, unknown> {
  user_id: string;
  email: string;
  display_name: string | null;
  company_name: string | null;
  plan_tier: AccountPlan;
  status: AccountStatus;
  billing_ref: string | null;
  max_boards: number | null;
  max_stories_per_board: number | null;
  max_media_per_board: number | null;
  max_storage_bytes: number | string | null;
  max_editors_per_board: number | null;
  last_active_at: string | null;
  terms_version?: string | null;
  privacy_version?: string | null;
  created_at: string;
  updated_at: string;
}

export interface AuthUser {
  userId: string;
  email: string;
  displayName: string | null;
  account: AccountRow;
  isSuperAdmin: boolean;
  isBanned: boolean;
}

export interface BearerClaims {
  userId: string;
  email: string;
  emailVerified: boolean;
  displayName: string | null;
}

export type JwtVerifier = (
  token: string
) => Promise<{
  sub: string;
  email: string;
  email_verified?: boolean;
  name?: string | null;
}>;

let testJwtVerifier: JwtVerifier | null = null;
let cachedJwksUrl: string | null = null;
let cachedJwks: ReturnType<typeof createRemoteJWKSet> | null = null;

export function setJwtVerifierForTests(verifier: JwtVerifier | null): void {
  testJwtVerifier = verifier;
}

export function isSuperAdminUser(userId: string): boolean {
  const cleanId = String(userId || "").trim();
  if (!cleanId) return false;
  const allowedIds = (process.env.SUPERADMIN_USER_IDS || "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  return allowedIds.includes(cleanId);
}

function getRemoteJwks(jwksUrl: string): ReturnType<typeof createRemoteJWKSet> {
  if (!cachedJwks || cachedJwksUrl !== jwksUrl) {
    cachedJwks = createRemoteJWKSet(new URL(jwksUrl));
    cachedJwksUrl = jwksUrl;
  }
  return cachedJwks;
}

/**
 * Accepted token issuers. Sign-in goes through the same-origin /auth proxy on the
 * live site, so Neon Auth may name that address as issuer. The signature is still
 * checked against Neon's JWKS, so this only widens which issuer name is accepted.
 */
function issuerOptions(): { issuer: string[] } | undefined {
  const list = [
    process.env.NEON_AUTH_URL,
    process.env.NEON_AUTH_BASE_URL,
    ...[process.env.URL, process.env.ALLOWED_ORIGIN, "https://corkfolk.com"].map((o) =>
      o ? `${o.trim().replace(/\/+$/, "")}/auth` : ""
    ),
  ]
    .map((v) => String(v || "").trim().replace(/\/+$/, ""))
    .filter(Boolean)
    // Neon Auth sets iss to the bare origin of the auth URL (no /neondb/auth path).
    .flatMap((v) => {
      try {
        return [v, new URL(v).origin];
      } catch {
        return [v];
      }
    });
  const unique = [...new Set(list.flatMap((v) => [v, `${v}/`]))];
  return unique.length ? { issuer: unique } : undefined;
}

export async function verifyBearerToken(
  req: Request
): Promise<BearerClaims | null> {
  const authHeader = req.headers.get("authorization");
  if (!authHeader || !authHeader.trim()) {
    return null;
  }

  const match = authHeader.trim().match(/^Bearer\s+(\S+)$/i);
  if (!match || !match[1]) {
    throw new ApiError(401, "UNAUTHORIZED", "Invalid Authorization header.");
  }

  const token = match[1];

  if (testJwtVerifier) {
    let verified: {
      sub: string;
      email: string;
      email_verified?: boolean;
      name?: string | null;
    };
    try {
      verified = await testJwtVerifier(token);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError(401, "UNAUTHORIZED", "Invalid or expired token.");
    }
    const sub = typeof verified?.sub === "string" ? verified.sub.trim() : "";
    const email =
      typeof verified?.email === "string" ? verified.email.trim() : "";
    if (!sub || !email) {
      throw new ApiError(401, "UNAUTHORIZED", "Token missing required claims.");
    }
    const emailVerified = verified.email_verified === true;
    const displayName =
      typeof verified.name === "string" && verified.name.trim()
        ? verified.name.trim()
        : null;
    return { userId: sub, email, emailVerified, displayName };
  }

  const jwksUrl = process.env.NEON_AUTH_JWKS_URL?.trim();
  if (!jwksUrl) {
    throw new ApiError(
      503,
      "SERVICE_UNAVAILABLE",
      "Authentication JWKS endpoint is not configured."
    );
  }

  try {
    const jwks = getRemoteJwks(jwksUrl);
    const { payload } = await jwtVerify(token, jwks, issuerOptions());

    const sub = typeof payload.sub === "string" ? payload.sub.trim() : "";
    const email =
      typeof payload.email === "string" ? payload.email.trim() : "";
    if (!sub || !email) {
      throw new ApiError(401, "UNAUTHORIZED", "Token missing required claims.");
    }
    const emailVerified = payload.email_verified === true;
    const displayName =
      typeof payload.name === "string" && payload.name.trim()
        ? payload.name.trim()
        : null;

    return { userId: sub, email, emailVerified, displayName };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    // Log why (never the token) so sign-in problems can be traced.
    const e = err as { code?: string; claim?: string; message?: string };
    let iss = "";
    try {
      iss = String(JSON.parse(Buffer.from(token.split(".")[1] || "", "base64url").toString()).iss || "");
    } catch {
      iss = "unreadable";
    }
    console.warn("[auth] token rejected", { code: e?.code, claim: e?.claim, reason: e?.message, iss });
    throw new ApiError(401, "UNAUTHORIZED", "Invalid or expired token.");
  }
}

let testInviteOnlyOverride: boolean | null = null;

/** Explicit test switch for the invite-only gate. null = default behaviour. */
export function setInviteOnlyForTests(enabled: boolean | null): void {
  testInviteOnlyOverride = enabled;
}

function shouldEnforceInviteOnly(): boolean {
  if (testInviteOnlyOverride !== null) return testInviteOnlyOverride;
  // Unit tests mock the DB and create accounts freely; they opt in with
  // setInviteOnlyForTests(true). Everywhere else the gate is always on.
  return process.env.VITEST !== "true";
}

/**
 * Invite-only gate (beta). Runs before any accounts INSERT so no endpoint can
 * create an account for someone who wasn't invited. Allowed: existing accounts,
 * Super Admins, early access signups with invited_at set, and emails with an
 * open (unaccepted, unexpired) workspace invite.
 */
export async function assertInviteAllowed(claims: BearerClaims): Promise<void> {
  if (!shouldEnforceInviteOnly()) return;
  if (isSuperAdminUser(claims.userId)) return;

  const allowed = await withServiceContext(async (db) => {
    const existing = await db.query<{ user_id: string }>(
      `SELECT user_id FROM public.accounts WHERE user_id = $1 LIMIT 1`,
      [claims.userId]
    );
    if (existing.rows.length > 0) return true;
    if (!claims.email) return false;

    const ea = await db.query<{ id: string }>(
      `SELECT id FROM public.early_access_signups
       WHERE lower(email) = lower($1) AND invited_at IS NOT NULL
       LIMIT 1`,
      [claims.email]
    );
    if (ea.rows.length > 0) return true;

    const inv = await db.query<{ id: string }>(
      `SELECT id FROM public.workspace_pending_invites
       WHERE lower(email) = lower($1) AND accepted_at IS NULL AND expires_at > now()
       LIMIT 1`,
      [claims.email]
    );
    return inv.rows.length > 0;
  });

  if (!allowed) {
    throw new ApiError(
      403,
      "INVITE_ONLY",
      "Corkfolk is invite only for now. Ask for early access."
    );
  }
}

export async function syncAndLoadAccount(
  db: DbClient,
  claims: BearerClaims
): Promise<AccountRow> {
  await assertInviteAllowed(claims);
  const res = await db.query<AccountRow>(
    `INSERT INTO public.accounts (user_id, email, display_name, last_active_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (user_id) DO UPDATE
       SET email = EXCLUDED.email,
           display_name = COALESCE(public.accounts.display_name, EXCLUDED.display_name),
           last_active_at = now()
     RETURNING *`,
    [claims.userId, claims.email, claims.displayName]
  );

  const account = res.rows[0];
  if (!account) {
    throw new ApiError(500, "INTERNAL_ERROR", "Unable to load user account.");
  }
  return account;
}

function buildAuthUser(account: AccountRow): AuthUser {
  return {
    userId: account.user_id,
    email: account.email,
    displayName: account.display_name,
    account,
    isSuperAdmin: isSuperAdminUser(account.user_id),
    isBanned: account.status === "banned",
  };
}

/** Methods that change data. These need the current Terms and Privacy accepted. */
export function isWriteMethod(req: Request): boolean {
  const m = String(req.method || "GET").toUpperCase();
  return m !== "GET" && m !== "HEAD" && m !== "OPTIONS";
}

export async function withRequestAuth<T>(
  req: Request,
  options: {
    requireActive?: boolean;
    requireSuperAdmin?: boolean;
    /** Skip the terms check (only GET /api/me, accept-terms and account deletion). */
    allowWithoutTerms?: boolean;
  },
  fn: (db: DbClient, user: AuthUser) => Promise<T>
): Promise<T> {
  const claims = await verifyBearerToken(req);
  if (!claims) {
    throw new ApiError(401, "UNAUTHORIZED", "Authentication required.");
  }

  const runWithContext = options.requireSuperAdmin
    ? withServiceContext
    : (cb: (db: DbClient) => Promise<T>) => withUserContext(claims.userId, cb);

  return runWithContext(async (db) => {
    const account = await syncAndLoadAccount(db, claims);
    const user = buildAuthUser(account);

    if (user.isBanned) {
      throw new ApiError(403, "FORBIDDEN", "This account has been banned.");
    }

    if (
      (options.requireActive || options.requireSuperAdmin) &&
      account.status !== "active"
    ) {
      throw new ApiError(403, "FORBIDDEN", "This account is suspended.");
    }

    if (options.requireSuperAdmin && !user.isSuperAdmin) {
      throw new ApiError(403, "FORBIDDEN", "Super admin access required.");
    }

    // Server-side terms gate for every write. Super Admins are not exempt.
    if (isWriteMethod(req) && !options.allowWithoutTerms) {
      assertTermsAccepted(account);
    }

    return fn(db, user);
  });
}

export async function withOptionalRequestAuth<T>(
  req: Request,
  fn: (db: DbClient, user: AuthUser | null) => Promise<T>
): Promise<T> {
  const claims = await verifyBearerToken(req);

  return withUserContext(claims?.userId ?? null, async (db) => {
    if (!claims) {
      return fn(db, null);
    }

    const account = await syncAndLoadAccount(db, claims);
    const user = buildAuthUser(account);

    if (user.isBanned) {
      throw new ApiError(403, "FORBIDDEN", "This account has been banned.");
    }

    return fn(db, user);
  });
}

export async function getOptionalUser(
  req: Request,
  db: DbClient
): Promise<AuthUser | null> {
  const claims = await verifyBearerToken(req);
  if (!claims) return null;

  const account = await syncAndLoadAccount(db, claims);
  const user = buildAuthUser(account);
  if (user.isBanned) {
    throw new ApiError(403, "FORBIDDEN", "This account has been banned.");
  }
  return user;
}

export async function requireAuth(
  req: Request,
  db: DbClient
): Promise<AuthUser> {
  const user = await getOptionalUser(req, db);
  if (!user) {
    throw new ApiError(401, "UNAUTHORIZED", "Authentication required.");
  }
  return user;
}

export async function requireActiveUser(
  req: Request,
  db: DbClient
): Promise<AuthUser> {
  const user = await requireAuth(req, db);
  if (user.account.status !== "active") {
    throw new ApiError(403, "FORBIDDEN", "This account is suspended.");
  }
  return user;
}

export async function requireSuperAdmin(
  req: Request,
  db: DbClient
): Promise<AuthUser> {
  const user = await requireActiveUser(req, db);
  if (!user.isSuperAdmin) {
    throw new ApiError(403, "FORBIDDEN", "Super admin access required.");
  }
  return user;
}

/**
 * Board capability, derived from the strongest of: workspace role, per-board grant,
 * and legacy board_members row. Matches has_board_role()/is_board_member() in SQL:
 *   workspace Owner/Admin (or board owner)  -> "owner"  (full board admin)
 *   workspace Editor (or board editor)      -> "editor" (review and edit stories)
 *   workspace Contributor/Viewer            -> "viewer" (read-only admin views)
 */
export type BoardCapability = MemberRole | "viewer";

export interface BoardRoleAccess extends Record<string, unknown> {
  id: string;
  slug: string;
  title: string;
  status: "active" | "suspended";
  visibility: "public" | "unlisted" | "private";
  created_by: string;
  workspace_id?: string | null;
  story_count: number;
  media_count: number;
  storage_bytes_used: number | string;
  egress_bytes_month: number | string;
  member_role: MemberRole | null;
  ws_role?: WorkspaceRole | null;
  grant_role?: WorkspaceRole | null;
  owner_status?: AccountStatus;
}

const BOARD_ROLE_RANK: Record<WorkspaceRole, number> = {
  viewer: 1,
  contributor: 2,
  editor: 3,
  admin: 4,
  owner: 5,
};

/** Effective workspace-style role on a board (max of workspace role, grant, board_members). */
export function effectiveBoardRole(row: {
  member_role?: MemberRole | null;
  ws_role?: WorkspaceRole | null;
  grant_role?: WorkspaceRole | null;
}): WorkspaceRole | null {
  const candidates: WorkspaceRole[] = [];
  if (row.member_role === "owner") candidates.push("owner");
  else if (row.member_role === "editor") candidates.push("editor");
  if (row.ws_role && BOARD_ROLE_RANK[row.ws_role]) candidates.push(row.ws_role);
  // Board grants never reach owner (DB check), so cap at admin to be safe.
  if (row.grant_role && BOARD_ROLE_RANK[row.grant_role]) {
    candidates.push(row.grant_role === "owner" ? "admin" : row.grant_role);
  }
  let best: WorkspaceRole | null = null;
  for (const c of candidates) {
    if (!best || BOARD_ROLE_RANK[c] > BOARD_ROLE_RANK[best]) best = c;
  }
  return best;
}

export function boardRoleRank(role: WorkspaceRole | null | undefined): number {
  return role ? BOARD_ROLE_RANK[role] ?? 0 : 0;
}

export function capabilityForRole(role: WorkspaceRole | null): BoardCapability | null {
  const rank = boardRoleRank(role);
  if (rank >= BOARD_ROLE_RANK.admin) return "owner";
  if (rank >= BOARD_ROLE_RANK.editor) return "editor";
  if (rank >= BOARD_ROLE_RANK.viewer) return "viewer";
  return null;
}

/**
 * Load a board with the caller's workspace role, board grant and board_members role.
 * Never joins accounts (RLS hides other people's rows); owner ban status is checked
 * separately in a scoped service lookup.
 */
export async function loadBoardAccess(
  db: DbClient,
  boardIdOrSlug: string,
  userId: string,
  bySlug = false
): Promise<{ board: BoardRoleAccess; role: WorkspaceRole | null } | null> {
  const res = await db.query<BoardRoleAccess>(
    `SELECT b.id, b.slug, b.title, b.status, b.visibility, b.created_by, b.workspace_id,
            b.story_count, b.media_count, b.storage_bytes_used, b.egress_bytes_month,
            bm.role AS member_role,
            (SELECT wm.role FROM public.workspace_members wm
              WHERE wm.workspace_id = b.workspace_id AND wm.user_id = $2 LIMIT 1) AS ws_role,
            (SELECT bg.role FROM public.board_grants bg
              WHERE bg.board_id = b.id AND bg.user_id = $2 LIMIT 1) AS grant_role
     FROM public.boards b
     LEFT JOIN public.board_members bm
       ON bm.board_id = b.id AND bm.user_id = $2
     WHERE ${bySlug ? "b.slug = $1" : "b.id = $1"}`,
    [boardIdOrSlug, userId]
  );
  const board = res.rows[0];
  if (!board) return null;
  return { board, role: effectiveBoardRole(board) };
}

/** Throws 403 BOARD_SUSPENDED if the board or its owner is suspended/banned. */
export async function assertBoardNotSuspended(board: BoardRoleAccess): Promise<void> {
  if (board.status === "suspended" || board.owner_status === "banned") {
    throw new ApiError(403, "FORBIDDEN", "This board is currently suspended.", {
      reason: "BOARD_SUSPENDED",
    });
  }

  // Under corkfolk_app RLS, accounts_self_select hides the board owner's row from editors.
  // Verify owner ban status via service context without relaxing accounts RLS.
  if (!board.owner_status) {
    const ownerStatus = await withServiceContext(async (svcDb) => {
      const ownerRes = await svcDb.query<{ status: AccountStatus }>(
        `SELECT status FROM public.accounts WHERE user_id = $1`,
        [board.created_by]
      );
      return ownerRes.rows[0]?.status;
    });
    if (ownerStatus === "banned") {
      throw new ApiError(403, "FORBIDDEN", "This board is currently suspended.", {
        reason: "BOARD_SUSPENDED",
      });
    }
    board.owner_status = ownerStatus;
  }
}

/**
 * Require a board capability. Pass "viewer" in allowedRoles to let read-only roles in
 * (workspace Viewer/Contributor); check `readOnly` before doing anything that writes.
 */
export async function requireBoardRole(
  db: DbClient,
  boardIdOrSlug: string,
  userId: string,
  allowedRoles: BoardCapability[] = ["owner", "editor"],
  bySlug = false
): Promise<{
  board: BoardRoleAccess;
  role: BoardCapability;
  effectiveRole: WorkspaceRole | null;
  readOnly: boolean;
}> {
  const access = await loadBoardAccess(db, boardIdOrSlug, userId, bySlug);
  if (!access) {
    throw new ApiError(404, "NOT_FOUND", "Board not found.");
  }
  const { board, role: effectiveRole } = access;
  const capability = capabilityForRole(effectiveRole);

  if (!capability || !allowedRoles.includes(capability)) {
    throw new ApiError(
      403,
      "FORBIDDEN",
      "You do not have permission to perform this action on this board."
    );
  }

  await assertBoardNotSuspended(board);

  return { board, role: capability, effectiveRole, readOnly: capability === "viewer" };
}
