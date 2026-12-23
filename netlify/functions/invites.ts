import crypto from "node:crypto";
import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import { requireBoardRole, verifyBearerToken, withRequestAuth } from "./_lib/auth";
import {
  ApiError,
  errorResponse,
  extractRouteParams,
  json,
  parseJson,
  requireMethod,
  sha256Hex,
} from "./_lib/http";

export const config: Config = {
  path: ["/api/boards/:slug/invites", "/api/boards/:slug/invites/:inviteId"],
  method: ["POST", "DELETE"],
};

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const createInviteSchema = z.object({
  label: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .default("Contributor invite"),
  maxSubmissions: z.number().int().min(1).max(10000).nullable().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
  expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
});

interface InviteRow extends Record<string, unknown> {
  id: string;
  board_id: string;
  label: string;
  is_active: boolean;
  max_submissions: number | null;
  submission_count: number;
  expires_at: string | null;
  created_by: string;
  created_at: string;
}

export default async function handler(
  req: Request,
  context: Context
): Promise<Response> {
  try {
    requireMethod(req, ["POST", "DELETE"]);
    const claims = await verifyBearerToken(req);
    if (!claims) {
      throw new ApiError(401, "UNAUTHORIZED", "Authentication required.");
    }
    const method = req.method.toUpperCase();

    if (method === "POST") {
      const { slug } = extractRouteParams(
        req,
        context,
        /^\/api\/boards\/([^/]+)\/invites\/?$/,
        ["slug"]
      );
      const body = await parseJson(req, createInviteSchema);

      let expiresAt: string | null = null;
      if (body.expiresAt) {
        expiresAt = body.expiresAt;
      } else if (body.expiresInDays) {
        expiresAt = new Date(
          Date.now() + body.expiresInDays * 24 * 60 * 60 * 1000
        ).toISOString();
      }

      const token = crypto.randomBytes(32).toString("base64url");
      const tokenHash = sha256Hex(token);

      const invite = await withRequestAuth(
        req,
        { requireActive: true },
        async (db, user) => {
          const { board } = await requireBoardRole(
            db,
            slug,
            user.userId,
            ["owner", "editor"],
            true
          );

          const insertRes = await db.query<InviteRow>(
            `INSERT INTO public.invite_links (
               board_id, label, token_hash, max_submissions, expires_at, created_by
             )
             VALUES ($1, $2, $3, $4, $5, $6)
             RETURNING id, board_id, label, is_active, max_submissions,
                       submission_count, expires_at, created_by, created_at`,
            [
              board.id,
              body.label,
              tokenHash,
              body.maxSubmissions ?? null,
              expiresAt,
              user.userId,
            ]
          );
          const row = insertRes.rows[0];

          await db.query(
            `INSERT INTO public.audit_log (board_id, actor_id, action, target_id, meta)
             VALUES ($1, $2, 'invite.created', $3, $4::jsonb)`,
            [
              board.id,
              user.userId,
              row.id,
              JSON.stringify({
                label: row.label,
                maxSubmissions: row.max_submissions,
                expiresAt: row.expires_at,
              }),
            ]
          );

          return {
            boardSlug: board.slug,
            invite: {
              id: row.id,
              boardId: row.board_id,
              label: row.label,
              isActive: Boolean(row.is_active),
              maxSubmissions: row.max_submissions,
              submissionCount: Number(row.submission_count ?? 0),
              expiresAt: row.expires_at,
              createdBy: row.created_by,
              createdAt: row.created_at,
            },
          };
        }
      );

      let origin = "";
      try {
        origin = new URL(req.url).origin;
      } catch {
        origin = "";
      }
      const submitPath = `/b/${encodeURIComponent(invite.boardSlug)}/submit/${encodeURIComponent(token)}`;
      const submitUrl = origin ? `${origin}${submitPath}` : submitPath;

      return json(
        {
          invite: invite.invite,
          token,
          submitUrl,
        },
        201
      );
    }

    // DELETE /api/boards/:slug/invites/:inviteId
    const { slug, inviteId } = extractRouteParams(
      req,
      context,
      /^\/api\/boards\/([^/]+)\/invites\/([^/]+)\/?$/,
      ["slug", "inviteId"]
    );
    if (!UUID_REGEX.test(inviteId)) {
      throw new ApiError(400, "BAD_REQUEST", "Invalid invite ID.");
    }

    await withRequestAuth(req, { requireActive: true }, async (db, user) => {
      const { board } = await requireBoardRole(
        db,
        slug,
        user.userId,
        ["owner", "editor"],
        true
      );

      const updateRes = await db.query<{ id: string }>(
        `UPDATE public.invite_links
         SET is_active = false
         WHERE id = $1 AND board_id = $2
         RETURNING id`,
        [inviteId, board.id]
      );

      if (updateRes.rows.length === 0) {
        throw new ApiError(
          404,
          "NOT_FOUND",
          "Invite link not found on this board."
        );
      }

      await db.query(
        `INSERT INTO public.audit_log (board_id, actor_id, action, target_id, meta)
         VALUES ($1, $2, 'invite.revoked', $3, $4::jsonb)`,
        [board.id, user.userId, inviteId, JSON.stringify({ inviteId })]
      );
    });

    return json({ ok: true }, 200);
  } catch (err) {
    return errorResponse(err);
  }
}
