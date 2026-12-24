import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import {
  isSuperAdminUser,
  isWriteMethod,
  syncAndLoadAccount,
  verifyBearerToken,
} from "./_lib/auth";
import { assertTermsAccepted } from "./_lib/terms";
import { purgeBoardCache } from "./_lib/cache";
import { withServiceContext } from "./_lib/db";
import {
  ApiError,
  errorResponse,
  extractRouteParams,
  json,
  requireMethod,
} from "./_lib/http";
import { getStorageAdapter } from "./_lib/storage";

export const config: Config = {
  path: "/api/superadmin/stories/:storyId",
  method: "DELETE",
};

const storyIdSchema = z.string().uuid();
const deleteBodySchema = z.object({
  confirm: z.literal(true),
  reason: z.string().trim().min(5, "Reason must be at least 5 characters.").max(500),
});

interface StoryRow extends Record<string, unknown> {
  id: string;
  board_id: string;
  byline: string;
  quote: string;
  status: string;
  media_id: string | null;
}

interface StoryMediaRow extends Record<string, unknown> {
  id: string;
  board_id: string;
  raw_key: string;
  display_key: string | null;
  thumb_key: string | null;
  byte_size: number;
  processed_bytes: number | null;
  status: "pending" | "ready" | "deleted";
}

async function parseDeleteConfirmation(req: Request): Promise<string> {
  const maxBytes = 65536;
  const contentLength = req.headers.get("content-length");
  if (contentLength) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new ApiError(
        413,
        "PAYLOAD_TOO_LARGE",
        `Request body exceeds ${maxBytes} bytes.`
      );
    }
  }

  let buf: ArrayBuffer;
  try {
    buf = await req.arrayBuffer();
  } catch {
    throw new ApiError(400, "BAD_REQUEST", "Confirmation and reason are required.");
  }

  if (buf.byteLength === 0) {
    throw new ApiError(
      400,
      "BAD_REQUEST",
      "Hard deleting a story requires confirm: true and a reason (at least 5 characters)."
    );
  }
  if (buf.byteLength > maxBytes) {
    throw new ApiError(
      413,
      "PAYLOAD_TOO_LARGE",
      `Request body exceeds ${maxBytes} bytes.`
    );
  }

  const rawText = new TextDecoder("utf-8", { fatal: false }).decode(buf).trim();
  if (!rawText) {
    throw new ApiError(
      400,
      "BAD_REQUEST",
      "Hard deleting a story requires confirm: true and a reason (at least 5 characters)."
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new ApiError(400, "BAD_REQUEST", "Malformed JSON request body.");
  }

  const validated = deleteBodySchema.parse(parsed);
  return validated.reason;
}

export default async function handler(
  req: Request,
  context?: Context
): Promise<Response> {
  try {
    requireMethod(req, ["DELETE"]);

    const claims = await verifyBearerToken(req);
    if (!claims) {
      throw new ApiError(401, "UNAUTHORIZED", "Authentication required.");
    }
    if (!isSuperAdminUser(claims.userId)) {
      throw new ApiError(403, "FORBIDDEN", "Super admin access required.");
    }

    const { storyId } = extractRouteParams(
      req,
      context,
      /^\/(?:api\/superadmin\/stories|superadmin-story-delete|\.netlify\/functions\/superadmin-story-delete)\/([^/]+)\/?$/,
      ["storyId"]
    );
    storyIdSchema.parse(storyId);

    const reason = await parseDeleteConfirmation(req);

    const deleted = await withServiceContext(async (db) => {
      const actorAccount = await syncAndLoadAccount(db, claims);
      // Super Admins are not exempt from the terms gate on writes.
      if (isWriteMethod(req)) assertTermsAccepted(actorAccount);
      if (actorAccount.status === "banned") {
        throw new ApiError(403, "FORBIDDEN", "This account has been banned.");
      }
      if (actorAccount.status !== "active") {
        throw new ApiError(403, "FORBIDDEN", "This account is suspended.");
      }
      const actor = {
        userId: actorAccount.user_id,
        email: actorAccount.email,
      };

      const storyRes = await db.query<StoryRow>(
          `SELECT id, board_id, byline, quote, status, media_id
           FROM public.stories
           WHERE id = $1
           FOR UPDATE`,
          [storyId]
        );
        const story = storyRes.rows[0];
        if (!story) {
          throw new ApiError(404, "NOT_FOUND", "Story not found.");
        }

        await db.query(
          `SELECT id FROM public.boards WHERE id = $1 FOR UPDATE`,
          [story.board_id]
        );

        let media: StoryMediaRow | null = null;
        if (story.media_id) {
          const mediaRes = await db.query<StoryMediaRow>(
            `SELECT id, board_id, raw_key, display_key, thumb_key, byte_size, processed_bytes, status
             FROM public.story_media
             WHERE id = $1
             FOR UPDATE`,
            [story.media_id]
          );
          media = mediaRes.rows[0] ?? null;
        }

        await db.query(`DELETE FROM public.stories WHERE id = $1`, [storyId]);

        const keysToPurge: string[] = [];
        let decrementMediaCount = 0;
        let decrementStorageBytes = 0;

        if (media && media.status !== "deleted") {
          for (const key of [
            media.raw_key,
            media.display_key,
            media.thumb_key,
          ]) {
            if (typeof key === "string" && key.trim()) {
              keysToPurge.push(key.trim());
            }
          }

          if (media.status === "ready") {
            decrementMediaCount = 1;
            decrementStorageBytes = Number(
              media.processed_bytes ?? media.byte_size ?? 0
            );
          }

          await db.query(
            `UPDATE public.story_media
             SET status = 'deleted'
             WHERE id = $1`,
            [media.id]
          );
        }

        await db.query(
          `UPDATE public.boards
           SET story_count = GREATEST(0, story_count - 1),
               media_count = GREATEST(0, media_count - $2),
               storage_bytes_used = GREATEST(0, storage_bytes_used - $3)
           WHERE id = $1`,
          [story.board_id, decrementMediaCount, decrementStorageBytes]
        );

        if (keysToPurge.length > 0) {
          await getStorageAdapter().deleteObjects(keysToPurge);
        }

        await db.query(
          `INSERT INTO public.platform_audit_log (
             actor_user_id, actor_email, action, target_type, target_id, meta
           )
           VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
          [
            actor.userId,
            actor.email,
            "story.emergency_delete",
            "story",
            storyId,
            JSON.stringify({
              boardId: story.board_id,
              mediaId: story.media_id,
              previousStatus: story.status,
              byline: story.byline,
              reason,
              purgedKeys: keysToPurge,
              decrementedStorageBytes: decrementStorageBytes,
            }),
          ]
        );

        return {
          boardId: story.board_id,
          deletedStoryId: storyId,
        };
    });

    await purgeBoardCache(deleted.boardId, {
      req,
      source: "superadmin-story-delete",
    });

    return json({
      ok: true,
      deletedStoryId: deleted.deletedStoryId,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
