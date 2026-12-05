import type { Config } from "@netlify/functions";
import { withServiceContext, type DbClient } from "./_lib/db";
import { getStorageAdapter, type StorageAdapter } from "./_lib/storage";

export const config: Config = {
  schedule: "0 3 * * *",
};

interface StaleMediaRow extends Record<string, unknown> {
  id: string;
  raw_key: string | null;
  display_key: string | null;
  thumb_key: string | null;
}

export async function runCleanupMedia(
  db: DbClient,
  storage: StorageAdapter
): Promise<{ cleaned: number }> {
  const res = await db.query<StaleMediaRow>(
    `SELECT id, raw_key, display_key, thumb_key
     FROM public.story_media
     WHERE status = 'pending'
       AND created_at < now() - interval '24 hours'
     FOR UPDATE SKIP LOCKED`
  );

  if (res.rows.length === 0) {
    return { cleaned: 0 };
  }

  const keysToDelete: string[] = [];
  const ids: string[] = [];

  for (const row of res.rows) {
    ids.push(row.id);
    if (row.raw_key) keysToDelete.push(row.raw_key);
    if (row.display_key) keysToDelete.push(row.display_key);
    if (row.thumb_key) keysToDelete.push(row.thumb_key);
  }

  if (keysToDelete.length > 0) {
    await storage.deleteObjects(keysToDelete);
  }

  const updateRes = await db.query<{ id: string }>(
    `UPDATE public.story_media
     SET status = 'deleted'
     WHERE id = ANY($1::uuid[])
       AND status = 'pending'
     RETURNING id`,
    [ids]
  );

  return { cleaned: updateRes.rowCount ?? updateRes.rows.length };
}

export default async function handler(): Promise<Response> {
  const result = await withServiceContext((db) =>
    runCleanupMedia(db, getStorageAdapter())
  );
  return new Response(JSON.stringify(result), {
    status: 200,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}
