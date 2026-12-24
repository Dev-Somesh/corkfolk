import { isSuperAdminUser, type AccountPlan, type AccountRow } from "./auth";
import { withServiceContext, type DbClient } from "./db";
import { sendUsageAlertEmail } from "./email";
import { notifySuperAdmins } from "./superadmin-notify";
import { ApiError } from "./http";

export interface EffectiveLimits {
  maxBoards: number;
  maxStoriesPerBoard: number;
  maxMediaPerBoard: number;
  maxStorageBytes: number;
  maxEditorsPerBoard: number;
}

export const PLAN_DEFAULTS: Record<AccountPlan, EffectiveLimits> = {
  free: {
    maxBoards: 1,
    maxStoriesPerBoard: 25,
    maxMediaPerBoard: 25,
    maxStorageBytes: 26214400, // 25 MB
    maxEditorsPerBoard: 2,
  },
  pro: {
    maxBoards: 10,
    maxStoriesPerBoard: 500,
    maxMediaPerBoard: 500,
    maxStorageBytes: 1073741824, // 1 GB
    maxEditorsPerBoard: 10,
  },
  custom: {
    maxBoards: 10,
    maxStoriesPerBoard: 500,
    maxMediaPerBoard: 500,
    maxStorageBytes: 1073741824, // 1 GB
    maxEditorsPerBoard: 10,
  },
};

export const PLATFORM_STORAGE_CAP_BYTES = Number(
  process.env.PLATFORM_STORAGE_CAP_BYTES || 5368709120
);
export const PLATFORM_EGRESS_CAP_BYTES = Number(
  process.env.PLATFORM_EGRESS_CAP_BYTES || 5368709120
);
export const PLATFORM_DB_CAP_BYTES = Number(
  process.env.PLATFORM_DB_CAP_BYTES || 1073741824
);
export const ALERT_THRESHOLD_RATIO = 0.8;

function getPlatformCaps(): {
  storageCap: number;
  egressCap: number;
  dbCap: number;
} {
  return {
    storageCap: Number(
      process.env.PLATFORM_STORAGE_CAP_BYTES || PLATFORM_STORAGE_CAP_BYTES
    ),
    egressCap: Number(
      process.env.PLATFORM_EGRESS_CAP_BYTES || PLATFORM_EGRESS_CAP_BYTES
    ),
    dbCap: Number(process.env.PLATFORM_DB_CAP_BYTES || PLATFORM_DB_CAP_BYTES),
  };
}

export interface BoardQuotaRow extends Record<string, unknown> {
  id: string;
  slug: string;
  title: string;
  created_by: string;
  story_count: number;
  media_count: number;
  storage_bytes_used: number | string;
  egress_bytes_month?: number | string;
}

export interface BoardQuotaMetric {
  used: number;
  limit: number;
  pct: number;
}

export interface BoardQuotaSummary {
  stories: BoardQuotaMetric;
  media: BoardQuotaMetric;
  storageBytes: BoardQuotaMetric;
  editors: BoardQuotaMetric;
  warning80: boolean;
}

export interface PlatformAlertRow extends Record<string, unknown> {
  id: string;
  scope: "board" | "platform";
  board_id: string | null;
  alert_key: string;
  severity: "warning" | "critical";
  message: string;
  metric_value: number | string;
  metric_limit: number | string;
  acknowledged_at: string | null;
  acknowledged_by: string | null;
  created_at: string;
}

/** Sentinel for "no cap" (matches the -1 convention in plan_entitlements). */
export const UNLIMITED = -1;

/** Super Admins are on the unlimited plan: their own workspaces have no caps. */
export const UNLIMITED_LIMITS: EffectiveLimits = Object.freeze({
  maxBoards: UNLIMITED,
  maxStoriesPerBoard: UNLIMITED,
  maxMediaPerBoard: UNLIMITED,
  maxStorageBytes: UNLIMITED,
  maxEditorsPerBoard: UNLIMITED,
});

export function isUnlimited(limit: number): boolean {
  return limit === UNLIMITED;
}

/** True when one more item would go past a capped limit. Never true for UNLIMITED. */
export function exceedsLimit(used: number, limit: number): boolean {
  if (isUnlimited(limit)) return false;
  return used >= limit;
}

export function resolveEffectiveLimits(account: AccountRow): EffectiveLimits {
  if (isSuperAdminUser(account.user_id)) return { ...UNLIMITED_LIMITS };
  const base = PLAN_DEFAULTS[account.plan_tier] ?? PLAN_DEFAULTS.free;
  return {
    maxBoards: account.max_boards ?? base.maxBoards,
    maxStoriesPerBoard:
      account.max_stories_per_board ?? base.maxStoriesPerBoard,
    maxMediaPerBoard: account.max_media_per_board ?? base.maxMediaPerBoard,
    maxStorageBytes:
      account.max_storage_bytes !== null &&
      account.max_storage_bytes !== undefined
        ? Number(account.max_storage_bytes)
        : base.maxStorageBytes,
    maxEditorsPerBoard:
      account.max_editors_per_board ?? base.maxEditorsPerBoard,
  };
}

export async function assertBoardCreationQuota(
  db: DbClient,
  ownerUserId: string
): Promise<EffectiveLimits> {
  const accRes = await db.query<AccountRow>(
    `SELECT * FROM public.accounts WHERE user_id = $1 FOR UPDATE`,
    [ownerUserId]
  );
  const account = accRes.rows[0];
  if (!account) {
    throw new ApiError(404, "NOT_FOUND", "Account not found.");
  }

  const limits = resolveEffectiveLimits(account);
  const countRes = await db.query<{ count: number | string }>(
    `SELECT COUNT(*)::int AS count FROM public.boards WHERE created_by = $1`,
    [ownerUserId]
  );
  const used = Number(countRes.rows[0]?.count ?? 0);

  if (exceedsLimit(used, limits.maxBoards)) {
    throw new ApiError(
      403,
      "QUOTA_EXCEEDED",
      `Board limit reached (${used}/${limits.maxBoards}). Upgrade your plan to create more boards.`,
      { metric: "boards", used, limit: limits.maxBoards }
    );
  }

  return limits;
}

async function runScopedService<T>(
  fallbackDb: DbClient,
  fn: (svc: DbClient) => Promise<T>
): Promise<T> {
  try {
    return await withServiceContext(fn);
  } catch (err) {
    if (err instanceof ApiError && err.code === "SERVICE_UNAVAILABLE") {
      return fn(fallbackDb);
    }
    throw err;
  }
}

async function loadOwnerAccountForQuota(
  fallbackDb: DbClient,
  ownerUserId: string
): Promise<AccountRow | null> {
  return runScopedService(fallbackDb, async (svc) => {
    const accRes = await svc.query<AccountRow>(
      `SELECT * FROM public.accounts WHERE user_id = $1`,
      [ownerUserId]
    );
    return accRes.rows[0] ?? null;
  });
}

export async function assertStoryQuota(
  db: DbClient,
  boardId: string
): Promise<{ board: BoardQuotaRow; limits: EffectiveLimits }> {
  const boardRes = await db.query<BoardQuotaRow>(
    `SELECT * FROM public.boards WHERE id = $1 FOR UPDATE`,
    [boardId]
  );
  const board = boardRes.rows[0];
  if (!board) {
    throw new ApiError(404, "NOT_FOUND", "Board not found.");
  }

  const account = await loadOwnerAccountForQuota(db, board.created_by);
  if (!account) {
    throw new ApiError(404, "NOT_FOUND", "Board owner account not found.");
  }

  const limits = resolveEffectiveLimits(account);
  const used = Number(board.story_count ?? 0);

  if (exceedsLimit(used, limits.maxStoriesPerBoard)) {
    throw new ApiError(
      403,
      "QUOTA_EXCEEDED",
      `Story limit reached (${used}/${limits.maxStoriesPerBoard}). Upgrade or remove older stories.`,
      { metric: "stories", used, limit: limits.maxStoriesPerBoard }
    );
  }

  return { board, limits };
}

export async function assertMediaQuota(
  db: DbClient,
  boardId: string,
  incomingBytes: number,
  options?: { excludeMediaId?: string }
): Promise<{ board: BoardQuotaRow; limits: EffectiveLimits }> {
  const boardRes = await db.query<BoardQuotaRow>(
    `SELECT * FROM public.boards WHERE id = $1 FOR UPDATE`,
    [boardId]
  );
  const board = boardRes.rows[0];
  if (!board) {
    throw new ApiError(404, "NOT_FOUND", "Board not found.");
  }

  const account = await loadOwnerAccountForQuota(db, board.created_by);
  if (!account) {
    throw new ApiError(404, "NOT_FOUND", "Board owner account not found.");
  }

  const limits = resolveEffectiveLimits(account);
  const pendingRes = await db.query<{
    pending_count: number | string;
    pending_bytes: number | string;
  }>(
    `SELECT COUNT(*)::int AS pending_count,
            COALESCE(SUM(byte_size), 0)::bigint AS pending_bytes
     FROM public.story_media
     WHERE board_id = $1
       AND status = 'pending'
       AND created_at >= now() - interval '30 minutes'
       AND ($2::uuid IS NULL OR id <> $2::uuid)`,
    [boardId, options?.excludeMediaId ?? null]
  );

  const pendingCount = Number(pendingRes.rows[0]?.pending_count ?? 0);
  const pendingBytes = Number(pendingRes.rows[0]?.pending_bytes ?? 0);

  const mediaUsed = Number(board.media_count ?? 0) + pendingCount;
  if (exceedsLimit(mediaUsed, limits.maxMediaPerBoard)) {
    throw new ApiError(
      403,
      "QUOTA_EXCEEDED",
      `Media limit reached (${mediaUsed}/${limits.maxMediaPerBoard}). Upgrade or remove existing media.`,
      { metric: "media", used: mediaUsed, limit: limits.maxMediaPerBoard }
    );
  }

  const storageUsed = Number(board.storage_bytes_used ?? 0) + pendingBytes;
  if (
    !isUnlimited(limits.maxStorageBytes) &&
    storageUsed + incomingBytes > limits.maxStorageBytes
  ) {
    throw new ApiError(
      403,
      "QUOTA_EXCEEDED",
      "Board storage quota exceeded.",
      {
        metric: "storage_bytes",
        used: storageUsed,
        incoming: incomingBytes,
        limit: limits.maxStorageBytes,
      }
    );
  }

  return { board, limits };
}

export async function assertEditorQuota(
  db: DbClient,
  boardId: string
): Promise<EffectiveLimits> {
  const boardRes = await db.query<BoardQuotaRow>(
    `SELECT * FROM public.boards WHERE id = $1 FOR UPDATE`,
    [boardId]
  );
  const board = boardRes.rows[0];
  if (!board) {
    throw new ApiError(404, "NOT_FOUND", "Board not found.");
  }

  const account = await loadOwnerAccountForQuota(db, board.created_by);
  if (!account) {
    throw new ApiError(404, "NOT_FOUND", "Board owner account not found.");
  }

  const limits = resolveEffectiveLimits(account);
  const countRes = await db.query<{ count: number | string }>(
    `SELECT COUNT(*)::int AS count
     FROM public.board_members
     WHERE board_id = $1 AND role = 'editor'`,
    [boardId]
  );
  const used = Number(countRes.rows[0]?.count ?? 0);

  if (exceedsLimit(used, limits.maxEditorsPerBoard)) {
    throw new ApiError(
      403,
      "QUOTA_EXCEEDED",
      `Editor limit reached (${used}/${limits.maxEditorsPerBoard}). Upgrade your plan to invite more editors.`,
      { metric: "editors", used, limit: limits.maxEditorsPerBoard }
    );
  }

  return limits;
}

function buildMetric(used: number, limit: number): BoardQuotaMetric {
  const pct = limit > 0 ? Math.round((used / limit) * 1000) / 10 : 0;
  return { used, limit, pct };
}

export function evaluateBoardQuotaStatus(
  board: BoardQuotaRow,
  limits: EffectiveLimits,
  editorCount = 0
): BoardQuotaSummary {
  const stories = buildMetric(
    Number(board.story_count ?? 0),
    limits.maxStoriesPerBoard
  );
  const media = buildMetric(
    Number(board.media_count ?? 0),
    limits.maxMediaPerBoard
  );
  const storageBytes = buildMetric(
    Number(board.storage_bytes_used ?? 0),
    limits.maxStorageBytes
  );
  const editors = buildMetric(editorCount, limits.maxEditorsPerBoard);

  const warning80 =
    (stories.limit > 0 && stories.used >= stories.limit * ALERT_THRESHOLD_RATIO) ||
    (media.limit > 0 && media.used >= media.limit * ALERT_THRESHOLD_RATIO) ||
    (storageBytes.limit > 0 &&
      storageBytes.used >= storageBytes.limit * ALERT_THRESHOLD_RATIO) ||
    (editors.limit > 0 && editors.used >= editors.limit * ALERT_THRESHOLD_RATIO);

  return {
    stories,
    media,
    storageBytes,
    editors,
    warning80,
  };
}

interface AlertCandidate {
  scope: "board" | "platform";
  boardId: string | null;
  alertKey: string;
  used: number;
  limit: number;
  message: string;
}

async function insertAlertIfNeeded(
  db: DbClient,
  candidate: AlertCandidate
): Promise<PlatformAlertRow | null> {
  if (candidate.limit <= 0) return null;
  if (candidate.used < candidate.limit * ALERT_THRESHOLD_RATIO) {
    return null;
  }

  const existing = await db.query<{ id: string }>(
    `SELECT id
     FROM public.platform_alerts
     WHERE scope = $1
       AND alert_key = $2
       AND board_id IS NOT DISTINCT FROM $3
       AND acknowledged_at IS NULL
     LIMIT 1`,
    [candidate.scope, candidate.alertKey, candidate.boardId]
  );

  if (existing.rows.length > 0) {
    return null;
  }

  const severity: "warning" | "critical" =
    candidate.used >= candidate.limit * 0.95 ? "critical" : "warning";

  const inserted = await db.query<PlatformAlertRow>(
    `INSERT INTO public.platform_alerts (
       scope, board_id, alert_key, severity, message, metric_value, metric_limit
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [
      candidate.scope,
      candidate.boardId,
      candidate.alertKey,
      severity,
      candidate.message,
      Math.round(candidate.used),
      Math.round(candidate.limit),
    ]
  );

  const createdAlert = inserted.rows[0] ?? null;
  if (createdAlert && candidate.scope === "platform") {
    await notifySuperAdmins("capacity_alerts", candidate.message, db);
  }
  if (createdAlert && candidate.boardId) {
    try {
      const ownerRes = await db.query<{ email: string; title: string }>(
        `SELECT a.email, b.title
         FROM public.boards b
         JOIN public.accounts a ON a.user_id = b.created_by
         WHERE b.id = $1
         LIMIT 1`,
        [candidate.boardId]
      );
      const owner = ownerRes.rows[0];
      if (owner?.email) {
        const pct = Math.round((candidate.used / candidate.limit) * 100);
        await sendUsageAlertEmail({
          to: owner.email,
          scopeLabel: owner.title || "Your Corkfolk board",
          metric: candidate.alertKey.replace(/^board_/, ""),
          thresholdPct: pct >= 100 ? 100 : 80,
          currentValue: Math.round(candidate.used),
          limitValue: Math.round(candidate.limit),
        });
      }
    } catch {
      /* best-effort email alert */
    }
  }

  return createdAlert;
}

export async function checkAndRecord80PercentAlerts(
  db: DbClient,
  boardId?: string
): Promise<PlatformAlertRow[]> {
  return runScopedService(db, async (svc) => {
    const candidates: AlertCandidate[] = [];

    if (boardId) {
      const boardRes = await svc.query<BoardQuotaRow>(
        `SELECT id, slug, title, created_by, story_count, media_count, storage_bytes_used
         FROM public.boards
         WHERE id = $1`,
        [boardId]
      );
      const board = boardRes.rows[0];
      if (board) {
        const accRes = await svc.query<AccountRow>(
          `SELECT * FROM public.accounts WHERE user_id = $1`,
          [board.created_by]
        );
        const account = accRes.rows[0];
        if (account) {
          const limits = resolveEffectiveLimits(account);
          const edRes = await svc.query<{ count: number | string }>(
            `SELECT COUNT(*)::int AS count
             FROM public.board_members
             WHERE board_id = $1 AND role = 'editor'`,
            [board.id]
          );
          const editorCount = Number(edRes.rows[0]?.count ?? 0);

          const storyCount = Number(board.story_count ?? 0);
          const mediaCount = Number(board.media_count ?? 0);
          const storageUsed = Number(board.storage_bytes_used ?? 0);

          candidates.push(
            {
              scope: "board",
              boardId: board.id,
              alertKey: "board_stories_80",
              used: storyCount,
              limit: limits.maxStoriesPerBoard,
              message: `Board "${board.slug}" reached ${storyCount}/${limits.maxStoriesPerBoard} stories.`,
            },
            {
              scope: "board",
              boardId: board.id,
              alertKey: "board_media_80",
              used: mediaCount,
              limit: limits.maxMediaPerBoard,
              message: `Board "${board.slug}" reached ${mediaCount}/${limits.maxMediaPerBoard} media items.`,
            },
            {
              scope: "board",
              boardId: board.id,
              alertKey: "board_storage_80",
              used: storageUsed,
              limit: limits.maxStorageBytes,
              message: `Board "${board.slug}" reached ${Math.round((storageUsed / Math.max(1, limits.maxStorageBytes)) * 100)}% of storage quota.`,
            },
            {
              scope: "board",
              boardId: board.id,
              alertKey: "board_editors_80",
              used: editorCount,
              limit: limits.maxEditorsPerBoard,
              message: `Board "${board.slug}" reached ${editorCount}/${limits.maxEditorsPerBoard} editors.`,
            }
          );
        }
      }
    }

    const { storageCap, egressCap, dbCap } = getPlatformCaps();
    const totalsRes = await svc.query<{
      total_storage: number | string;
      total_egress: number | string;
    }>(
      `SELECT COALESCE(SUM(storage_bytes_used), 0)::bigint AS total_storage,
              COALESCE(SUM(egress_bytes_month), 0)::bigint AS total_egress
       FROM public.boards`
    );
    const totalStorage = Number(totalsRes.rows[0]?.total_storage ?? 0);
    const totalEgress = Number(totalsRes.rows[0]?.total_egress ?? 0);

    let dbBytes = 0;
    try {
      const dbSizeRes = await svc.query<{ db_bytes: number | string }>(
        `SELECT pg_database_size(current_database())::bigint AS db_bytes`
      );
      dbBytes = Number(dbSizeRes.rows[0]?.db_bytes ?? 0);
    } catch {
      dbBytes = 0;
    }

    candidates.push(
      {
        scope: "platform",
        boardId: null,
        alertKey: "platform_storage_80",
        used: totalStorage,
        limit: storageCap,
        message: `Platform storage usage reached ${Math.round((totalStorage / Math.max(1, storageCap)) * 100)}% of cap.`,
      },
      {
        scope: "platform",
        boardId: null,
        alertKey: "platform_egress_80",
        used: totalEgress,
        limit: egressCap,
        message: `Platform monthly egress reached ${Math.round((totalEgress / Math.max(1, egressCap)) * 100)}% of cap.`,
      },
      {
        scope: "platform",
        boardId: null,
        alertKey: "platform_db_80",
        used: dbBytes,
        limit: dbCap,
        message: `Platform database size reached ${Math.round((dbBytes / Math.max(1, dbCap)) * 100)}% of cap.`,
      }
    );

    const inserted: PlatformAlertRow[] = [];
    for (const candidate of candidates) {
      const row = await insertAlertIfNeeded(svc, candidate);
      if (row) {
        inserted.push(row);
      }
    }

    return inserted;
  });
}
