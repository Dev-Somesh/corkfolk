import { withServiceContext, type DbClient } from "./db";

/** Optional emails a person can switch off. Takedowns and invites are always sent. */
export type NotificationPrefKey = "story_review" | "story_updates";

export interface AccountNotificationPrefs {
  story_review: boolean;
  story_updates: boolean;
}

export const DEFAULT_ACCOUNT_PREFS: AccountNotificationPrefs = {
  story_review: true,
  story_updates: true,
};

/** Read one person's prefs inside an existing (RLS) transaction. Missing row = defaults. */
export async function loadAccountPrefs(db: DbClient, userId: string): Promise<AccountNotificationPrefs> {
  const res = await db.query<AccountNotificationPrefs & Record<string, unknown>>(
    `SELECT story_review, story_updates
     FROM public.account_notification_prefs WHERE user_id = $1 LIMIT 1`,
    [userId]
  );
  const row = res.rows[0];
  return row
    ? { story_review: Boolean(row.story_review), story_updates: Boolean(row.story_updates) }
    : { ...DEFAULT_ACCOUNT_PREFS };
}

/**
 * Of the given email addresses, return the ones whose owner has not switched this email off.
 * Addresses with no account, and any lookup failure, keep the email (fail open: these are
 * workflow emails people rely on).
 */
export async function filterRecipientsByPref(
  emails: string[],
  key: NotificationPrefKey
): Promise<string[]> {
  const list = emails.map((e) => e.trim()).filter(Boolean);
  if (list.length === 0) return [];
  try {
    const optedOut = await withServiceContext(async (db) => {
      const res = await db.query<{ email: string; allowed: boolean }>(
        `SELECT lower(a.email) AS email, p.${key} AS allowed
         FROM public.accounts a
         JOIN public.account_notification_prefs p ON p.user_id = a.user_id
         WHERE lower(a.email) = ANY($1::text[])`,
        [list.map((e) => e.toLowerCase())]
      );
      // Only an explicit false switches the email off.
      return new Set(res.rows.filter((r) => r.allowed === false).map((r) => String(r.email)));
    });
    return list.filter((e) => !optedOut.has(e.toLowerCase()));
  } catch {
    return list;
  }
}
