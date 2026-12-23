import type { Config } from "@netlify/functions";
import { withServiceContext, type DbClient } from "./_lib/db";
import { withErrorHandling } from "./_lib/http";
import { getStorageAdapter, type StorageAdapter } from "./_lib/storage";
import { pruneExpiredRateLimits } from "./_lib/turnstile";

export const config: Config = {
  schedule: "@daily",
};

interface StaleMediaRow extends Record<string, unknown> {
  id: string;
  board_id: string;
  status: string;
  processed_bytes: number | string | null;
  raw_key: string | null;
  display_key: string | null;
  thumb_key: string | null;
}

export async function runCleanupMedia(
  db: DbClient,
  storage: StorageAdapter
): Promise<{ cleaned: number }> {
  await db.query(
    `UPDATE public.consent_records
     SET ip_hash = NULL
     WHERE recorded_at < now() - interval '12 months'
       AND ip_hash IS NOT NULL`
  );

  try {
    await db.query(
      `UPDATE public.early_access_signups
       SET ip_hash = NULL
       WHERE created_at < now() - interval '12 months'
         AND ip_hash IS NOT NULL`
    );
  } catch {
    /* ignore if table or mock doesn't support early_access_signups */
  }

  try {
    await db.query(
      `UPDATE public.takedown_requests
       SET ip_hash = NULL
       WHERE created_at < now() - interval '12 months'
         AND ip_hash IS NOT NULL`
    );
  } catch {
    /* ignore if table not yet migrated */
  }

  await pruneExpiredRateLimits(db);

  const res = await db.query<StaleMediaRow>(
    `SELECT sm.id, sm.board_id, sm.status, sm.processed_bytes,
            sm.raw_key, sm.display_key, sm.thumb_key
     FROM public.story_media sm
     WHERE sm.created_at < now() - interval '24 hours'
       AND (
         sm.status = 'pending'
         OR (
           sm.status = 'ready'
           AND NOT EXISTS (
             SELECT 1 FROM public.stories s WHERE s.media_id = sm.id
           )
         )
       )
     FOR UPDATE OF sm SKIP LOCKED`
  );

  if (res.rows.length === 0) {
    return { cleaned: 0 };
  }

  const keysToDelete: string[] = [];
  const ids: string[] = [];
  const boardDeltas = new Map<string, { count: number; bytes: number }>();

  for (const row of res.rows) {
    ids.push(row.id);
    if (row.raw_key) keysToDelete.push(row.raw_key);
    if (row.display_key) keysToDelete.push(row.display_key);
    if (row.thumb_key) keysToDelete.push(row.thumb_key);

    if (row.status === "ready") {
      const prev = boardDeltas.get(row.board_id) || { count: 0, bytes: 0 };
      prev.count += 1;
      prev.bytes += Number(row.processed_bytes ?? 0);
      boardDeltas.set(row.board_id, prev);
    }
  }

  if (keysToDelete.length > 0) {
    await storage.deleteObjects(keysToDelete);
  }

  const updateRes = await db.query<{ id: string }>(
    `UPDATE public.story_media
     SET status = 'deleted'
     WHERE id = ANY($1::uuid[])
       AND status IN ('pending', 'ready')
     RETURNING id`,
    [ids]
  );

  for (const [boardId, delta] of boardDeltas.entries()) {
    await db.query(
      `UPDATE public.boards
       SET media_count = GREATEST(0, media_count - $2),
           storage_bytes_used = GREATEST(0, storage_bytes_used - $3)
       WHERE id = $1`,
      [boardId, delta.count, delta.bytes]
    );
  }

  return { cleaned: updateRes.rowCount ?? updateRes.rows.length };
}

export default withErrorHandling(async function handler(): Promise<Response> {
  const result = await withServiceContext((db) =>
    runCleanupMedia(db, getStorageAdapter())
  );
  return new Response(JSON.stringify(result), {
    status: 200,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
});
