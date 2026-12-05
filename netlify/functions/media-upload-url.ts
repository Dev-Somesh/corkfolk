import crypto from "node:crypto";
import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import {
  syncAndLoadAccount,
  verifyBearerToken,
} from "./_lib/auth";
import { withUserContext, type DbClient } from "./_lib/db";
import {
  ApiError,
  errorResponse,
  getClientIp,
  hashIp,
  json,
  parseJson,
  requireMethod,
  sha256Hex,
  signMediaFinalizeToken,
} from "./_lib/http";
import { assertMediaQuota } from "./_lib/quotas";
import { getStorageAdapter } from "./_lib/storage";
import { enforceRateLimit, verifyTurnstile } from "./_lib/turnstile";

export const config: Config = {
  path: "/api/media/upload-url",
  method: "POST",
};

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const FINALIZE_TOKEN_TTL_SECONDS = 30 * 60;

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

const uploadUrlSchema = z.object({
  boardSlug: z.string().trim().min(1).max(64),
  mimeType: z.string().trim().toLowerCase(),
  byteSize: z.number().int().positive(),
  inviteToken: z.string().trim().min(1).optional(),
  turnstileToken: z.string().trim().optional(),
});

interface InviteBoardRow extends Record<string, unknown> {
  id: string;
  slug: string;
  status: "active" | "suspended";
  created_by: string;
  owner_status: string | null;
}

interface InviteLinkRow extends Record<string, unknown> {
  id: string;
  board_id: string;
  is_active: boolean;
  max_submissions: number | null;
  submission_count: number;
  expires_at: string | null;
}

async function validateActiveInvite(
  db: DbClient,
  boardId: string,
  inviteToken: string
): Promise<InviteLinkRow> {
  const tokenHash = sha256Hex(inviteToken);
  const inviteRes = await db.query<InviteLinkRow>(
    `SELECT id, board_id, is_active, max_submissions, submission_count, expires_at
     FROM public.invite_links
     WHERE board_id = $1 AND token_hash = $2
     LIMIT 1`,
    [boardId, tokenHash]
  );
  const invite = inviteRes.rows[0];
  if (!invite) {
    throw new ApiError(403, "FORBIDDEN", "Invalid contributor invite link.");
  }
  if (!invite.is_active) {
    throw new ApiError(
      403,
      "FORBIDDEN",
      "This contributor invite link has been deactivated."
    );
  }
  if (invite.expires_at && new Date(invite.expires_at).getTime() <= Date.now()) {
    throw new ApiError(
      403,
      "FORBIDDEN",
      "This contributor invite link has expired."
    );
  }
  if (
    invite.max_submissions !== null &&
    Number(invite.submission_count) >= Number(invite.max_submissions)
  ) {
    throw new ApiError(
      403,
      "FORBIDDEN",
      "This contributor invite link has reached its submission limit."
    );
  }
  return invite;
}

export default async function handler(
  req: Request,
  _context: Context
): Promise<Response> {
  try {
    requireMethod(req, ["POST"]);
    const body = await parseJson(req, uploadUrlSchema);

    if (body.byteSize > MAX_UPLOAD_BYTES) {
      throw new ApiError(
        413,
        "PAYLOAD_TOO_LARGE",
        "Image must be 5 MB (5,242,880 bytes) or smaller."
      );
    }

    if (!ALLOWED_MIME_TYPES.has(body.mimeType)) {
      throw new ApiError(
        400,
        "BAD_REQUEST",
        "Unsupported image type. Allowed: JPEG, PNG, WebP, or GIF."
      );
    }

    const clientIp = getClientIp(req);

    // Always verify Bearer JWT before opening a DB transaction.
    const claims = await verifyBearerToken(req);

    if (!claims) {
      if (!body.inviteToken) {
        throw new ApiError(
          401,
          "UNAUTHORIZED",
          "Authentication or a valid contributor invite token is required."
        );
      }

      enforceRateLimit(`media-upload:${hashIp(clientIp)}:${body.boardSlug}`, 20, 600);
      await verifyTurnstile(body.turnstileToken, clientIp);
    }

    const result = await withUserContext(claims?.userId ?? null, async (db) => {
      if (claims) {
        const account = await syncAndLoadAccount(db, claims);
        if (account.status === "banned") {
          throw new ApiError(403, "FORBIDDEN", "This account has been banned.");
        }
        if (account.status !== "active") {
          throw new ApiError(403, "FORBIDDEN", "This account is suspended.");
        }
      }

      const boardRes = await db.query<InviteBoardRow>(
        `SELECT b.id, b.slug, b.status, b.created_by, a.status AS owner_status
         FROM public.boards b
         JOIN public.accounts a ON a.user_id = b.created_by
         WHERE b.slug = $1`,
        [body.boardSlug]
      );
      const board = boardRes.rows[0];
      if (!board) {
        throw new ApiError(404, "NOT_FOUND", "Board not found.");
      }

      if (board.status !== "active" || board.owner_status === "banned") {
        throw new ApiError(
          403,
          "FORBIDDEN",
          "This board is currently suspended.",
          { reason: "BOARD_SUSPENDED" }
        );
      }

      let boardId: string;
      let uploadedBy: string | null = null;
      let inviteId: string | null = null;

      if (claims) {
        const memberRes = await db.query<{ role: string }>(
          `SELECT role
           FROM public.board_members
           WHERE board_id = $1 AND user_id = $2`,
          [board.id, claims.userId]
        );
        const role = memberRes.rows[0]?.role;

        if (role === "owner" || role === "editor") {
          boardId = board.id;
          uploadedBy = claims.userId;
          inviteId = null;
        } else if (body.inviteToken) {
          enforceRateLimit(
            `media-upload:${hashIp(clientIp)}:${body.boardSlug}`,
            20,
            600
          );
          await verifyTurnstile(body.turnstileToken, clientIp);
          const invite = await validateActiveInvite(
            db,
            board.id,
            body.inviteToken
          );
          boardId = board.id;
          inviteId = invite.id;
          uploadedBy = null;
        } else {
          throw new ApiError(
            403,
            "FORBIDDEN",
            "You do not have permission to perform this action on this board."
          );
        }
      } else {
        const invite = await validateActiveInvite(
          db,
          board.id,
          body.inviteToken!
        );
        boardId = board.id;
        inviteId = invite.id;
        uploadedBy = null;
      }

      await assertMediaQuota(db, boardId, body.byteSize);

      const mediaId = crypto.randomUUID();
      const rawKey = `raw/${boardId}/${mediaId}`;

      await db.query(
        `INSERT INTO public.story_media (
           id, board_id, raw_key, mime_type, byte_size, status, uploaded_by
         )
         VALUES ($1, $2, $3, $4, $5, 'pending', $6)`,
        [mediaId, boardId, rawKey, body.mimeType, body.byteSize, uploadedBy]
      );

      const storage = getStorageAdapter();
      const { url: uploadUrl, expiresAt } =
        await storage.createSignedUploadUrl(rawKey, body.mimeType, body.byteSize);

      const finalizeToken = signMediaFinalizeToken({
        mediaId,
        boardId,
        inviteId,
        exp: Math.floor(Date.now() / 1000) + FINALIZE_TOKEN_TTL_SECONDS,
      });

      return { mediaId, uploadUrl, expiresAt, finalizeToken };
    });

    return json(result, 201);
  } catch (err) {
    return errorResponse(err);
  }
}
