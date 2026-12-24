import { isSuperAdminUser } from "./auth";
import { withServiceContext, type DbClient } from "./db";
import { escapeHtml as esc, getAppBaseUrl, sendTransactionalEmail } from "./email";

export type SuperAdminAlertKind =
  | "takedown_requests"
  | "early_access_signups"
  | "capacity_alerts";

export const SUPERADMIN_ALERT_KINDS: readonly SuperAdminAlertKind[] = [
  "takedown_requests",
  "early_access_signups",
  "capacity_alerts",
] as const;

export interface SuperAdminNotificationPrefs {
  takedown_requests: boolean;
  early_access_signups: boolean;
  capacity_alerts: boolean;
}

/** A missing row means every alert is on. */
export const DEFAULT_SUPERADMIN_PREFS: SuperAdminNotificationPrefs = Object.freeze({
  takedown_requests: true,
  early_access_signups: true,
  capacity_alerts: true,
});

export function superAdminUserIds(): string[] {
  return (process.env.SUPERADMIN_USER_IDS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function loadSuperAdminPrefs(
  db: DbClient,
  userId: string
): Promise<SuperAdminNotificationPrefs> {
  const res = await db.query<SuperAdminNotificationPrefs & Record<string, unknown>>(
    `SELECT takedown_requests, early_access_signups, capacity_alerts
     FROM public.superadmin_notification_prefs WHERE user_id = $1`,
    [userId]
  );
  const row = res.rows[0];
  return row
    ? {
        takedown_requests: Boolean(row.takedown_requests),
        early_access_signups: Boolean(row.early_access_signups),
        capacity_alerts: Boolean(row.capacity_alerts),
      }
    : { ...DEFAULT_SUPERADMIN_PREFS };
}

/** Emails of Super Admins who have `kind` switched on. */
export async function superAdminRecipients(
  db: DbClient,
  kind: SuperAdminAlertKind
): Promise<string[]> {
  const ids = superAdminUserIds().filter(isSuperAdminUser);
  if (!ids.length) return [];
  const res = await db.query<{ email: string; enabled: boolean | null }>(
    `SELECT a.email, p.${kind} AS enabled
     FROM public.accounts a
     LEFT JOIN public.superadmin_notification_prefs p ON p.user_id = a.user_id
     WHERE a.user_id = ANY($1::text[]) AND a.status = 'active'`,
    [ids]
  );
  return res.rows
    .filter((r) => r.email && r.enabled !== false)
    .map((r) => r.email);
}

const COPY: Record<SuperAdminAlertKind, { subject: string; section: string }> = {
  takedown_requests: { subject: "New takedown request on Corkfolk", section: "takedowns" },
  early_access_signups: { subject: "Someone asked for early access to Corkfolk", section: "early-access" },
  capacity_alerts: { subject: "Corkfolk platform capacity alert", section: "overview" },
};

/**
 * Best-effort alert to Super Admins who opted in. Never throws: a failed email
 * must not fail the request that triggered it.
 */
export async function notifySuperAdmins(
  kind: SuperAdminAlertKind,
  message: string,
  db?: DbClient
): Promise<number> {
  try {
    const recipients = db
      ? await superAdminRecipients(db, kind)
      : await withServiceContext((svc) => superAdminRecipients(svc, kind));
    const { subject, section } = COPY[kind];
    const url = `${getAppBaseUrl()}/superadmin.html#${section}`;
    for (const to of recipients) {
      await sendTransactionalEmail({
        to,
        subject,
        text: `${message}\n\nOpen Super Admin: ${url}\n\nYou can change which alerts you get under Notifications in Super Admin.`,
        html: `<p>${esc(message)}</p><p><a href="${esc(url)}">Open Super Admin</a></p><p style="color:#5b6b73;font-size:13px">You can change which alerts you get under Notifications in Super Admin.</p>`,
        template: `superadmin-${kind}`,
      }).catch(() => {});
    }
    return recipients.length;
  } catch {
    return 0;
  }
}
