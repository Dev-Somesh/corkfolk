import type { Config, Context } from "@netlify/functions";
import { requireBoardRole, withRequestAuth } from "./_lib/auth";
import { purgeBoardCache } from "./_lib/cache";
import {
  ApiError,
  errorResponse,
  extractRouteParams,
  json,
  requireMethod,
} from "./_lib/http";
import { getStorageAdapter } from "./_lib/storage";

export const config: Config = {
  path: "/api/stories/:id",
  method: "DELETE",
};

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface StoryDeleteRow extends Record<string, unknown> {
  id: string;
  board_id: string;
  media_id: string | null;
}

interface MediaDeleteRow extends Record<string, unknown> {
  id: string;
  raw_key: string;
  display_key: string | null;
  thumb_key: string | null;
  processed_bytes: number | null;
  status: "pending" | "ready" | "deleted";
}

export default async function handler(
  req: Request,
  context: Context
): Promise<Response> {
  try {
    requireMethod(req, ["DELETE"]);
    const { id: storyId } = extractRouteParams(
      req,
      context,
      /^\/api\/stories\/([^/]+)\/?$/,
      ["id"]
    );
    if (!UUID_REGEX.test(storyId)) {
      throw new ApiError(400, "BAD_REQUEST", "Invalid story ID.");
    }

    const { boardId, s3Keys: keysToPurge } = await withRequestAuth(
      req,
      { requireActive: true },
      async (db, user) => {
        const storyRes = await db.query<StoryDeleteRow>(
          `SELECT id, board_id, media_id
           FROM public.stories
           WHERE id = $1
           FOR UPDATE`,
          [storyId]
        );
        const story = storyRes.rows[0];
        if (!story) {
          throw new ApiError(404, "NOT_FOUND", "Story not found.");
        }

        await requireBoardRole(
          db,
          story.board_id,
          user.userId,
          ["owner", "editor"],
          false
        );

        let media: MediaDeleteRow | null = null;
        if (story.media_id) {
          const mediaRes = await db.query<MediaDeleteRow>(
            `SELECT id, raw_key, display_key, thumb_key, processed_bytes, status
             FROM public.story_media
             WHERE id = $1 AND board_id = $2
             FOR UPDATE`,
            [story.media_id, story.board_id]
          );
          media = mediaRes.rows[0] ?? null;
        }

        const delRes = await db.query<{ id: string }>(
          `DELETE FROM public.stories WHERE id = $1 RETURNING id`,
          [story.id]
        );
        if ((delRes.rowCount ?? delRes.rows.length) === 0) {
          throw new ApiError(404, "NOT_FOUND", "Story not found.");
        }

        await db.query(
          `UPDATE public.boards
           SET story_count = GREATEST(0, story_count - 1)
           WHERE id = $1`,
          [story.board_id]
        );

        const s3Keys: string[] = [];
        if (media && media.status !== "deleted") {
          await db.query(
            `UPDATE public.story_media
             SET status = 'deleted'
             WHERE id = $1`,
            [media.id]
          );

          if (media.status === "ready") {
            const bytesToFree = Math.max(0, Number(media.processed_bytes ?? 0));
            await db.query(
              `UPDATE public.boards
               SET media_count = GREATEST(0, media_count - 1),
                   storage_bytes_used = GREATEST(0, storage_bytes_used - $2)
               WHERE id = $1`,
              [story.board_id, bytesToFree]
            );
          }

          if (media.raw_key) s3Keys.push(media.raw_key);
          if (media.display_key) s3Keys.push(media.display_key);
          if (media.thumb_key) s3Keys.push(media.thumb_key);
        }

        await db.query(
          `INSERT INTO public.audit_log (board_id, actor_id, action, target_id, meta)
           VALUES ($1, $2, 'story.deleted', $3, $4::jsonb)`,
          [
            story.board_id,
            user.userId,
            story.id,
            JSON.stringify({
              mediaId: story.media_id,
              purgedKeys: s3Keys.length,
            }),
          ]
        );

        return { boardId: story.board_id, s3Keys };
      }
    );

    await purgeBoardCache(boardId, { req, source: "stories-delete" });

    if (keysToPurge.length > 0) {
      const storage = getStorageAdapter();
      let lastErr: unknown;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          await storage.deleteObjects(keysToPurge);
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (attempt < 3) {
            await new Promise((r) => setTimeout(r, attempt * 150));
          }
        }
      }
      if (lastErr) {
        console.error(
          `[stories-delete] Failed to purge S3 objects for story ${storyId} after 3 attempts:`,
          lastErr
        );
      }
    }

    return json({ ok: true, deletedStoryId: storyId }, 200);
  } catch (err) {
    return errorResponse(err);
  }
}
