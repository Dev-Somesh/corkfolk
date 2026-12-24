import { isSuperAdminUser } from "./auth";
import type { DbClient } from "./db";
import { ApiError } from "./http";
import type { WorkspaceStatus } from "./policy";
import { ALERT_THRESHOLD_RATIO, type PlatformAlertRow } from "./quotas";

export type PlanKey = "free" | "plus" | "team" | "org";

export type UsageMetric =
  | "boards"
  | "stories"
  | "media"
  | "storage_bytes"
  | "seats"
  | "active_invite_links";

export type FeatureMetric =
  | "private_boards"
  | "per_board_grants"
  | "remove_badge"
  | "audit_log_days";

export type EntitlementMetric = UsageMetric | FeatureMetric;

export const USAGE_METRICS: readonly UsageMetric[] = [
  "boards",
  "stories",
  "media",
  "storage_bytes",
  "seats",
  "active_invite_links",
] as const;

export const FREE_TIER_LIMITS: Record<UsageMetric, number> = {
  boards: 1,
  stories: 25,
  media: 25,
  storage_bytes: 26_214_400, // 25 MB
  seats: 5,
  active_invite_links: 1,
};

export interface WorkspaceRow extends Record<string, unknown> {
  id: string;
  name: string;
  slug: string;
  owner_user_id: string;
  plan_key: string;
  status: WorkspaceStatus;
  is_personal: boolean;
  grace_until: string | null;
}

export interface EntitlementRow extends Record<string, unknown> {
  plan_key: string;
  metric: EntitlementMetric;
  limit_value: number | string;
}

export interface UsageCounterRow extends Record<string, unknown> {
  workspace_id: string;
  metric: UsageMetric;
  value: number | string;
  updated_at: string;
}

export interface LimitCheckOptions {
  boardId?: string | null;
  recordAlerts?: boolean;
  lockWorkspace?: boolean;
}

export interface LimitCheckResult {
  allowed: boolean;
  workspaceId: string;
  planKey: string;
  workspaceStatus: WorkspaceStatus;
  metric: UsageMetric;
  used: number;
  delta: number;
  projected: number;
  limit: number; // -1 = unlimited, 0 = disabled
  pct: number;
  reached80: boolean;
  reached100: boolean;
  alertSeverity: "warning" | "critical" | null;
  alertKey: string | null;
  alertRecorded: boolean;
  reason?: "WORKSPACE_READ_ONLY" | "WORKSPACE_SUSPENDED" | "LIMIT_EXCEEDED";
}

export interface WorkspaceMetricSummary {
  metric: UsageMetric;
  used: number;
  limit: number;
  pct: number;
  warning80: boolean;
  atLimit: boolean;
}

export interface WorkspaceUsageSummary {
  workspaceId: string;
  planKey: string;
  status: WorkspaceStatus;
  graceUntil: string | null;
  metrics: Record<UsageMetric, WorkspaceMetricSummary>;
  features: Record<FeatureMetric, number>;
  anyWarning80: boolean;
  anyAtLimit: boolean;
  /** True for workspaces owned by a Super Admin (unlimited plan). */
  unlimited: boolean;
}

export type AlertRow = PlatformAlertRow;

function computePct(used: number, limit: number): number {
  if (limit <= 0) return 0;
  return Math.round((used / limit) * 1000) / 10;
}

function formatMetricMessage(
  workspaceSlug: string,
  metric: UsageMetric,
  value: number,
  limit: number,
  level: 80 | 100
): string {
  const pct = limit > 0 ? Math.round((value / limit) * 100) : 100;
  return `Workspace "${workspaceSlug}" reached ${pct}% (${value}/${limit}) of ${metric} limit (${level}% threshold).`;
}

async function loadWorkspace(
  db: DbClient,
  workspaceId: string,
  lock = false
): Promise<WorkspaceRow> {
  const res = await db.query<WorkspaceRow>(
    `SELECT id, name, slug, owner_user_id, plan_key, status, is_personal, grace_until
     FROM public.workspaces
     WHERE id = $1${lock ? " FOR UPDATE" : ""}`,
    [workspaceId]
  );
  const ws = res.rows[0];
  if (!ws) {
    throw new ApiError(404, "NOT_FOUND", "Workspace not found.");
  }
  return ws;
}

async function loadEntitlementLimit(
  db: DbClient,
  planKey: string,
  metric: EntitlementMetric
): Promise<number> {
  const res = await db.query<EntitlementRow>(
    `SELECT plan_key, metric, limit_value
     FROM public.plan_entitlements
     WHERE plan_key = $1 AND metric = $2
     LIMIT 1`,
    [planKey, metric]
  );
  const row = res.rows[0];
  if (row) {
    return Number(row.limit_value);
  }
  if (planKey === "free" && metric in FREE_TIER_LIMITS) {
    return FREE_TIER_LIMITS[metric as UsageMetric];
  }
  throw new ApiError(
    500,
    "INTERNAL_ERROR",
    `Missing entitlement definition for plan "${planKey}" metric "${metric}".`
  );
}

/** -1 means unlimited in plan_entitlements. */
export const UNLIMITED_ENTITLEMENT = -1;

/**
 * Super Admins (SUPERADMIN_USER_IDS) are on the unlimited plan: workspaces they
 * own have no usage caps and every feature switched on. Platform capacity caps
 * (database, photo storage) are separate and unaffected.
 */
export function isUnlimitedWorkspace(ws: Pick<WorkspaceRow, "owner_user_id">): boolean {
  return isSuperAdminUser(String(ws.owner_user_id || ""));
}

async function loadUsageValue(
  db: DbClient,
  workspaceId: string,
  metric: UsageMetric
): Promise<number> {
  const res = await db.query<UsageCounterRow>(
    `SELECT workspace_id, metric, value, updated_at
     FROM public.usage_counters
     WHERE workspace_id = $1 AND metric = $2
     LIMIT 1`,
    [workspaceId, metric]
  );
  return Number(res.rows[0]?.value ?? 0);
}

/**
 * Checks whether a workspace is within its plan entitlement for `metric`
 * when adding `delta` units, and records 80% warning / 100% critical alerts
 * in `platform_alerts` when thresholds are crossed.
 */
export async function withinLimit(
  db: DbClient,
  workspaceId: string,
  metric: UsageMetric,
  delta = 1,
  options: LimitCheckOptions = {}
): Promise<LimitCheckResult> {
  const ws = await loadWorkspace(db, workspaceId, options.lockWorkspace ?? false);
  const unlimited = isUnlimitedWorkspace(ws);
  const limit = unlimited
    ? UNLIMITED_ENTITLEMENT
    : await loadEntitlementLimit(db, ws.plan_key, metric);
  const used = await loadUsageValue(db, workspaceId, metric);
  const safeDelta = Number.isFinite(delta) ? Math.max(0, Math.trunc(delta)) : 1;
  const projected = used + safeDelta;

  if (ws.status === "suspended") {
    return {
      allowed: false,
      workspaceId,
      planKey: ws.plan_key,
      workspaceStatus: ws.status,
      metric,
      used,
      delta: safeDelta,
      projected,
      limit,
      pct: computePct(used, limit),
      reached80: limit > 0 && used >= limit * ALERT_THRESHOLD_RATIO,
      reached100: limit >= 0 && used >= limit,
      alertSeverity: null,
      alertKey: null,
      alertRecorded: false,
      reason: "WORKSPACE_SUSPENDED",
    };
  }

  if (ws.status === "read_only" && safeDelta > 0 && !unlimited) {
    return {
      allowed: false,
      workspaceId,
      planKey: ws.plan_key,
      workspaceStatus: ws.status,
      metric,
      used,
      delta: safeDelta,
      projected,
      limit,
      pct: computePct(used, limit),
      reached80: limit > 0 && used >= limit * ALERT_THRESHOLD_RATIO,
      reached100: limit >= 0 && used >= limit,
      alertSeverity: null,
      alertKey: null,
      alertRecorded: false,
      reason: "WORKSPACE_READ_ONLY",
    };
  }

  // -1 means unlimited
  if (limit === -1) {
    return {
      allowed: true,
      workspaceId,
      planKey: ws.plan_key,
      workspaceStatus: ws.status,
      metric,
      used,
      delta: safeDelta,
      projected,
      limit,
      pct: 0,
      reached80: false,
      reached100: false,
      alertSeverity: null,
      alertKey: null,
      alertRecorded: false,
    };
  }

  const allowed =
    limit > 0 &&
    (safeDelta === 0 ? used < limit : projected <= limit);

  const evalValue = allowed ? projected : Math.max(used, limit);
  const reached100 = limit === 0 || evalValue >= limit;
  const reached80 =
    limit > 0 && evalValue >= limit * ALERT_THRESHOLD_RATIO;

  let alertSeverity: "warning" | "critical" | null = null;
  let alertKey: string | null = null;
  let alertRecorded = false;

  if (limit > 0 && (reached100 || reached80)) {
    const level: 80 | 100 = reached100 ? 100 : 80;
    alertSeverity = reached100 ? "critical" : "warning";
    alertKey = `workspace_${metric}_${level}`;

    if (options.recordAlerts !== false) {
      const msg = formatMetricMessage(ws.slug, metric, evalValue, limit, level);
      const alertRes = await db.query<{ id: string | null }>(
        `SELECT public.record_workspace_quota_alert(
           $1::uuid, $2::uuid, $3::text, $4::public.alert_severity, $5::text, $6::bigint, $7::bigint
         ) AS id`,
        [
          workspaceId,
          options.boardId ?? null,
          alertKey,
          alertSeverity,
          msg,
          Math.round(evalValue),
          Math.round(limit),
        ]
      );
      alertRecorded = Boolean(alertRes.rows[0]?.id);
    }
  }

  return {
    allowed,
    workspaceId,
    planKey: ws.plan_key,
    workspaceStatus: ws.status,
    metric,
    used,
    delta: safeDelta,
    projected,
    limit,
    pct: computePct(used, limit),
    reached80,
    reached100,
    alertSeverity,
    alertKey,
    alertRecorded,
    ...(allowed ? {} : { reason: "LIMIT_EXCEEDED" as const }),
  };
}

export async function assertWithinLimit(
  db: DbClient,
  workspaceId: string,
  metric: UsageMetric,
  delta = 1,
  options: LimitCheckOptions = {}
): Promise<LimitCheckResult> {
  const result = await withinLimit(db, workspaceId, metric, delta, {
    lockWorkspace: true,
    ...options,
  });

  if (!result.allowed) {
    if (result.reason === "WORKSPACE_SUSPENDED") {
      throw new ApiError(403, "FORBIDDEN", "This workspace is suspended.", {
        metric,
        workspaceStatus: result.workspaceStatus,
      });
    }
    if (result.reason === "WORKSPACE_READ_ONLY") {
      throw new ApiError(
        403,
        "QUOTA_EXCEEDED",
        "This workspace is in read-only mode because it exceeds its plan limits.",
        {
          metric,
          used: result.used,
          limit: result.limit,
          workspaceStatus: result.workspaceStatus,
        }
      );
    }
    throw new ApiError(
      403,
      "QUOTA_EXCEEDED",
      `Plan limit reached for ${metric} (${result.used}/${result.limit}).`,
      {
        metric,
        used: result.used,
        delta: result.delta,
        limit: result.limit,
        planKey: result.planKey,
      }
    );
  }

  return result;
}

export async function hasFeature(
  db: DbClient,
  workspaceId: string,
  feature: FeatureMetric
): Promise<boolean> {
  const ws = await loadWorkspace(db, workspaceId);
  if (isUnlimitedWorkspace(ws)) return true;
  const limit = await loadEntitlementLimit(db, ws.plan_key, feature);
  return limit !== 0;
}

export async function getWorkspaceUsageSummary(
  db: DbClient,
  workspaceId: string
): Promise<WorkspaceUsageSummary> {
  const ws = await loadWorkspace(db, workspaceId);

  const entRes = await db.query<EntitlementRow>(
    `SELECT plan_key, metric, limit_value
     FROM public.plan_entitlements
     WHERE plan_key = $1`,
    [ws.plan_key]
  );

  const usageRes = await db.query<UsageCounterRow>(
    `SELECT workspace_id, metric, value, updated_at
     FROM public.usage_counters
     WHERE workspace_id = $1`,
    [workspaceId]
  );

  const unlimited = isUnlimitedWorkspace(ws);
  const entMap = new Map<string, number>();
  for (const row of entRes.rows) {
    entMap.set(row.metric, Number(row.limit_value));
  }
  if (unlimited) {
    for (const m of USAGE_METRICS) entMap.set(m, UNLIMITED_ENTITLEMENT);
  }

  const usageMap = new Map<string, number>();
  for (const row of usageRes.rows) {
    usageMap.set(row.metric, Number(row.value));
  }

  const metrics = {} as Record<UsageMetric, WorkspaceMetricSummary>;
  let anyWarning80 = false;
  let anyAtLimit = false;

  for (const m of USAGE_METRICS) {
    const used = usageMap.get(m) ?? 0;
    const limit = entMap.get(m) ?? FREE_TIER_LIMITS[m];
    const pct = computePct(used, limit);
    const warning80 = limit > 0 && used >= limit * ALERT_THRESHOLD_RATIO;
    const atLimit = limit !== UNLIMITED_ENTITLEMENT && limit >= 0 && used >= limit;
    if (warning80) anyWarning80 = true;
    if (atLimit) anyAtLimit = true;
    metrics[m] = { metric: m, used, limit, pct, warning80, atLimit };
  }

  const features: Record<FeatureMetric, number> = {
    private_boards: unlimited ? 1 : entMap.get("private_boards") ?? 0,
    per_board_grants: unlimited ? 1 : entMap.get("per_board_grants") ?? 0,
    remove_badge: unlimited ? 1 : entMap.get("remove_badge") ?? 0,
    audit_log_days: entMap.get("audit_log_days") ?? 7,
  };

  return {
    workspaceId: ws.id,
    planKey: ws.plan_key,
    status: ws.status,
    graceUntil: ws.grace_until,
    metrics,
    features,
    anyWarning80,
    anyAtLimit,
    unlimited,
  };
}

/**
 * Downgrades a workspace's plan without deleting any data.
 * If current usage exceeds the target plan limits, transitions the workspace
 * to `read_only` with a 14-day grace period (per RBAC-AND-PLANS.md Section 4).
 */
export async function applyWorkspaceDowngrade(
  db: DbClient,
  workspaceId: string,
  targetPlanKey: PlanKey,
  graceDays = 14
): Promise<{
  planKey: string;
  status: WorkspaceStatus;
  graceUntil: string | null;
  overLimitMetrics: UsageMetric[];
}> {
  await loadWorkspace(db, workspaceId, true);

  const entRes = await db.query<EntitlementRow>(
    `SELECT plan_key, metric, limit_value
     FROM public.plan_entitlements
     WHERE plan_key = $1`,
    [targetPlanKey]
  );
  if (entRes.rows.length === 0) {
    throw new ApiError(400, "BAD_REQUEST", `Unknown plan "${targetPlanKey}".`);
  }

  const usageRes = await db.query<UsageCounterRow>(
    `SELECT workspace_id, metric, value, updated_at
     FROM public.usage_counters
     WHERE workspace_id = $1`,
    [workspaceId]
  );

  const entMap = new Map<string, number>();
  for (const row of entRes.rows) {
    entMap.set(row.metric, Number(row.limit_value));
  }
  const usageMap = new Map<string, number>();
  for (const row of usageRes.rows) {
    usageMap.set(row.metric, Number(row.value));
  }

  const overLimitMetrics: UsageMetric[] = [];
  for (const m of USAGE_METRICS) {
    const used = usageMap.get(m) ?? 0;
    const limit = entMap.get(m) ?? -1;
    if (limit >= 0 && used > limit) {
      overLimitMetrics.push(m);
    }
  }

  const newStatus: WorkspaceStatus =
    overLimitMetrics.length > 0 ? "read_only" : "active";
  const graceUntil =
    overLimitMetrics.length > 0
      ? new Date(Date.now() + graceDays * 24 * 60 * 60 * 1000).toISOString()
      : null;

  await db.query(
    `UPDATE public.workspaces
     SET plan_key = $2,
         status = $3::public.workspace_status,
         grace_until = $4::timestamptz
     WHERE id = $1`,
    [workspaceId, targetPlanKey, newStatus, graceUntil]
  );

  return {
    planKey: targetPlanKey,
    status: newStatus,
    graceUntil,
    overLimitMetrics,
  };
}
