import type { Config, Context } from "@netlify/functions";
import sharp from "sharp";
import { z } from "zod";
import { syncAndLoadAccount, verifyBearerToken } from "./_lib/auth";
import { withServiceContext, withUserContext } from "./_lib/db";
import {
  ApiError,
  errorResponse,
  json,
  parseJson,
  parseRawJson,
  requireMethod,
  sha256Hex,
  verifyMediaFinalizeToken,
} from "./_lib/http";
import { assertMediaQuota, checkAndRecord80PercentAlerts } from "./_lib/quotas";
import { getStorageAdapter } from "./_lib/storage";

export const config: Config = {
  path: "/api/media/finalize",
  method: "POST",
};

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

const finalizeSchema = z.object({
  mediaId: z.string().uuid(),
  finalizeToken: z.string().trim().min(1).optional(),
  inviteToken: z.string().trim().min(1).optional(),
});

interface MediaJoinRow extends Record<string, unknown> {
  id: string;
  board_id: string;
  raw_key: string;
  status: "pending" | "ready" | "deleted";
  uploaded_by: string | null;
  board_status: "active" | "suspended";
  owner_status: string | null;
}

interface InviteRow extends Record<string, unknown> {
  id: string;
  token_hash: string;
  is_active: boolean;
  max_submissions: number | null;
  submission_count: number;
  expires_at: string | null;
}

function detectImageMagicBytes(
  buf: Buffer
): "image/jpeg" | "image/png" | "image/gif" | "image/webp" | null {
  if (
    buf.byteLength >= 3 &&
    buf[0] === 0xff &&
    buf[1] === 0xd8 &&
    buf[2] === 0xff
  ) {
    return "image/jpeg";
  }

  if (
    buf.byteLength >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "image/png";
  }

  if (buf.byteLength >= 6) {
    const header6 = buf.subarray(0, 6).toString("ascii");
    if (header6 === "GIF87a" || header6 === "GIF89a") {
      return "image/gif";
    }
  }

  if (
    buf.byteLength >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }

  return null;
}

export default async function handler(
  req: Request,
  _context: Context
): Promise<Response> {
  try {
    requireMethod(req, ["POST"]);

    // Verify Bearer JWT or guest finalizeToken BEFORE schema validation or DB access.
    const claims = await verifyBearerToken(req);
    let body: z.infer<typeof finalizeSchema>;
    if (claims) {
      body = await parseJson(req, finalizeSchema);
    } else {
      const raw = await parseRawJson(req);
      const tokenVal =
        raw && typeof raw === "object" && "finalizeToken" in raw
          ? (raw as { finalizeToken?: unknown }).finalizeToken
          : undefined;
      if (typeof tokenVal !== "string" || !tokenVal.trim()) {
        throw new ApiError(
          403,
          "FORBIDDEN",
          "Authentication or a valid finalize token is required."
        );
      }
      body = finalizeSchema.parse(raw);
    }

    // Phase 0: Verify caller identity or guest HMAC finalizeToken BEFORE service DB access.
    if (claims) {
      await withUserContext(claims.userId, async (db) => {
        const account = await syncAndLoadAccount(db, claims);
        if (account.status === "banned") {
          throw new ApiError(403, "FORBIDDEN", "This account has been banned.");
        }
        if (account.status !== "active") {
          throw new ApiError(403, "FORBIDDEN", "This account is suspended.");
        }
      });
    } else {
      if (!body.finalizeToken) {
        throw new ApiError(
          403,
          "FORBIDDEN",
          "Media finalize token is required."
        );
      }
      verifyMediaFinalizeToken(body.finalizeToken);
    }

    // Phase 1: Load media metadata and enforce authorization before touching S3 or Sharp.
    // Scoped service context is used after identity/token check so non-owner editors,
    // admins, and invite-link guests can read board owner status and pending media rows.
    const media = await withServiceContext(async (db) => {
      const res = await db.query<MediaJoinRow>(
        `SELECT m.id, m.board_id, m.raw_key, m.status, m.uploaded_by,
                b.status AS board_status, a.status AS owner_status
         FROM public.story_media m
         JOIN public.boards b ON b.id = m.board_id
         JOIN public.accounts a ON a.user_id = b.created_by
         WHERE m.id = $1`,
        [body.mediaId]
      );

      const row = res.rows[0];
      if (!row || row.status === "deleted") {
        throw new ApiError(404, "NOT_FOUND", "Media item not found.");
      }
      if (row.status === "ready") {
        throw new ApiError(
          409,
          "CONFLICT",
          "Media item has already been finalized."
        );
      }

      if (row.board_status !== "active" || row.owner_status === "banned") {
        throw new ApiError(
          403,
          "FORBIDDEN",
          "This board is currently suspended.",
          { reason: "BOARD_SUSPENDED" }
        );
      }

      if (row.uploaded_by !== null) {
        if (!claims) {
          throw new ApiError(401, "UNAUTHORIZED", "Authentication required.");
        }
        if (claims.userId !== row.uploaded_by) {
          const memberRes = await db.query<{ role: string }>(
            `SELECT role
             FROM public.board_members
             WHERE board_id = $1 AND user_id = $2`,
            [row.board_id, claims.userId]
          );
          const role = memberRes.rows[0]?.role;
          if (role !== "owner" && role !== "editor") {
            throw new ApiError(
              403,
              "FORBIDDEN",
              "You do not have permission to finalize this media item."
            );
          }
        }
      } else {
        if (!body.finalizeToken) {
          throw new ApiError(
            403,
            "FORBIDDEN",
            "Media finalize token is required."
          );
        }

        const tokenPayload = verifyMediaFinalizeToken(body.finalizeToken);
        if (
          tokenPayload.mediaId !== row.id ||
          tokenPayload.boardId !== row.board_id
        ) {
          throw new ApiError(
            403,
            "FORBIDDEN",
            "Media finalize token does not match this media item."
          );
        }

        if (tokenPayload.inviteId) {
          const inviteRes = await db.query<InviteRow>(
            `SELECT id, token_hash, is_active, max_submissions, submission_count, expires_at
             FROM public.invite_links
             WHERE id = $1 AND board_id = $2`,
            [tokenPayload.inviteId, row.board_id]
          );
          const invite = inviteRes.rows[0];
          if (!invite || !invite.is_active) {
            throw new ApiError(
              403,
              "FORBIDDEN",
              "Contributor invite link is no longer active."
            );
          }
          if (
            invite.expires_at &&
            new Date(invite.expires_at).getTime() <= Date.now()
          ) {
            throw new ApiError(
              403,
              "FORBIDDEN",
              "Contributor invite link has expired."
            );
          }
          if (
            invite.max_submissions !== null &&
            Number(invite.submission_count) >= Number(invite.max_submissions)
          ) {
            throw new ApiError(
              403,
              "FORBIDDEN",
              "Contributor invite link has reached its submission limit."
            );
          }
          if (
            body.inviteToken &&
            sha256Hex(body.inviteToken) !== invite.token_hash
          ) {
            throw new ApiError(
              403,
              "FORBIDDEN",
              "Contributor invite token mismatch."
            );
          }
        }
      }

      return row;
    });

    const storage = getStorageAdapter();
    const rawBuf = await storage.getObjectBuffer(media.raw_key);

    try {
      if (rawBuf.byteLength <= 0 || rawBuf.byteLength > MAX_UPLOAD_BYTES) {
        throw new ApiError(
          413,
          "PAYLOAD_TOO_LARGE",
          "Uploaded image exceeds the 5 MB limit."
        );
      }

      const detectedMime = detectImageMagicBytes(rawBuf);
      if (!detectedMime) {
        throw new ApiError(
          400,
          "BAD_REQUEST",
          "Invalid image file: unrecognized image format.",
          { reason: "INVALID_IMAGE" }
        );
      }

      let displayBuf: Buffer;
      let thumbBuf: Buffer;
      let width: number;
      let height: number;

      try {
        // Auto-orient pixels once with a 40MP limit before encoding to static WebP, stripping EXIF/GPS/XMP.
        const base = sharp(rawBuf, {
          animated: false,
          limitInputPixels: 40_000_000,
        }).rotate();

        const displayOut = await base
          .clone()
          .resize({
            width: 1400,
            height: 1400,
            fit: "inside",
            withoutEnlargement: true,
          })
          .webp({ quality: 82 })
          .toBuffer({ resolveWithObject: true });

        displayBuf = displayOut.data;
        width = displayOut.info.width;
        height = displayOut.info.height;

        thumbBuf = await base
          .clone()
          .resize({
            width: 640,
            height: 640,
            fit: "inside",
            withoutEnlargement: true,
          })
          .webp({ quality: 78 })
          .toBuffer();
      } catch {
        throw new ApiError(
          400,
          "BAD_REQUEST",
          "Unable to decode image file.",
          { reason: "INVALID_IMAGE" }
        );
      }

      const processedBytes = displayBuf.byteLength + thumbBuf.byteLength;
      const displayKey = `public/${media.board_id}/${media.id}/display.webp`;
      const thumbKey = `public/${media.board_id}/${media.id}/thumb.webp`;
      const uploadedKeys: string[] = [];

      // Phase 2: Lock board FOR UPDATE, re-verify quota BEFORE uploading public objects,
      // and roll back uploaded S3 keys if DB update or commit fails.
      let finalized: {
        mediaId: string;
        displayUrl: string;
        thumbUrl: string;
        width: number;
        height: number;
        processedBytes: number;
      };

      try {
        finalized = await withServiceContext(
          async (db) => {
            const lockMediaRes = await db.query<{ status: string }>(
              `SELECT status FROM public.story_media WHERE id = $1 FOR UPDATE`,
              [media.id]
            );
            const currentStatus = lockMediaRes.rows[0]?.status;
            if (!currentStatus || currentStatus === "deleted") {
              throw new ApiError(404, "NOT_FOUND", "Media item not found.");
            }
            if (currentStatus === "ready") {
              throw new ApiError(
                409,
                "CONFLICT",
                "Media item has already been finalized."
              );
            }

            await assertMediaQuota(db, media.board_id, processedBytes, {
              excludeMediaId: media.id,
            });

            const cacheControl = "public, max-age=300, must-revalidate";
            const displayUrl = await storage.putPublicObject(
              displayKey,
              displayBuf,
              "image/webp",
              cacheControl
            );
            uploadedKeys.push(displayKey);

            const thumbUrl = await storage.putPublicObject(
              thumbKey,
              thumbBuf,
              "image/webp",
              cacheControl
            );
            uploadedKeys.push(thumbKey);

            const updateMediaRes = await db.query<{ id: string }>(
              `UPDATE public.story_media
               SET status = 'ready',
                   mime_type = 'image/webp',
                   processed_bytes = $2,
                   width = $3,
                   height = $4,
                   display_key = $5,
                   thumb_key = $6,
                   display_url = $7,
                   thumb_url = $8
               WHERE id = $1 AND status = 'pending'
               RETURNING id`,
              [
                media.id,
                processedBytes,
                width,
                height,
                displayKey,
                thumbKey,
                displayUrl,
                thumbUrl,
              ]
            );

            if ((updateMediaRes.rowCount ?? updateMediaRes.rows.length) === 0) {
              throw new ApiError(
                409,
                "CONFLICT",
                "Media item has already been finalized."
              );
            }

            await db.query(
              `UPDATE public.boards
               SET media_count = media_count + 1,
                   storage_bytes_used = storage_bytes_used + $2
               WHERE id = $1`,
              [media.board_id, processedBytes]
            );

            return {
              mediaId: media.id,
              displayUrl,
              thumbUrl,
              width,
              height,
              processedBytes,
            };
          }
        );

        await withServiceContext((svc) =>
          checkAndRecord80PercentAlerts(svc, media.board_id)
        );
      } catch (err) {
        if (uploadedKeys.length > 0) {
          await storage.deleteObjects(uploadedKeys).catch(() => {});
        }
        throw err;
      }

      return json(finalized, 200);
    } finally {
      await storage.deleteObjects([media.raw_key]).catch(() => {});
    }
  } catch (err) {
    return errorResponse(err);
  }
}
