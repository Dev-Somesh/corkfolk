import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import { requireBoardRole, verifyBearerToken, withRequestAuth } from "./_lib/auth";
import { withServiceContext } from "./_lib/db";
import {
  getAppBaseUrl,
  sendTakedownConfirmationEmail,
  sendTakedownNoticeToOwnerEmail,
} from "./_lib/email";
import {
  ApiError,
  getClientIp,
  hashIp,
  json,
  parseJson,
  requireMethod,
  sha256Hex,
  withErrorHandling,
} from "./_lib/http";
import { consumeRateLimit, verifyTurnstile } from "./_lib/turnstile";

export const config: Config = {
  path: [
    "/api/takedown-request",
    "/api/boards/:slug/takedowns",
    "/api/takedowns/:id/resolve",
  ],
  method: ["GET", "POST"],
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const createTakedownSchema = z.object({
  boardSlug: z.string().trim().min(1).max(64),
  storyId: z.string().trim().uuid().optional().nullable(),
  requesterEmail: z.string().trim().email().max(254),
  requesterName: z.string().trim().max(120).optional().nullable(),
  requestType: z.enum(["edit", "removal"]).default("removal"),
  reason: z.string().trim().min(5, "Please describe what should be edited or removed.").max(2000),
  turnstileToken: z.string().trim().max(4096).optional(),
});

const resolveTakedownSchema = z.object({
  status: z.enum(["resolved", "dismissed"]),
});

interface TakedownRow extends Record<string, unknown> {
  id: string;
  board_id: string;
  story_id: string | null;
  requester_email: string;
  requester_name: string | null;
  request_type: "edit" | "removal";
  reason: string;
  status: "open" | "resolved" | "dismissed";
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
}

export default withErrorHandling(async function handler(
  req: Request,
  _context?: Context
): Promise<Response> {
  requireMethod(req, ["GET", "POST"]);
  const pathname = new URL(req.url).pathname.replace(/\/+$/, "");
  const method = req.method.toUpperCase();

  // 1. Public anonymous POST /api/takedown-request
  if (pathname === "/api/takedown-request" && method === "POST") {
    const body = await parseJson(req, createTakedownSchema);
    const clientIp = getClientIp(req);
    const ipHash = hashIp(clientIp);
    const normalizedEmail = body.requesterEmail.toLowerCase();

    await consumeRateLimit(`takedown:ip:${ipHash}`, 5, 3600);
    await consumeRateLimit(`takedown:email:${sha256Hex(normalizedEmail)}`, 3, 3600);
    await verifyTurnstile(body.turnstileToken, clientIp);

    const created = await withServiceContext(async (db) => {
      const boardRes = await db.query<{
        id: string;
        slug: string;
        title: string;
        status: string;
        owner_email: string | null;
      }>(
        `SELECT b.id, b.slug, b.title, b.status, a.email AS owner_email
         FROM public.boards b
         JOIN public.accounts a ON a.user_id = b.created_by
         WHERE b.slug = $1 AND b.status = 'active'
         LIMIT 1`,
        [body.boardSlug]
      );
      const board = boardRes.rows[0];
      if (!board) {
        throw new ApiError(404, "NOT_FOUND", "Board not found.");
      }

      if (body.storyId) {
        const storyRes = await db.query<{ id: string }>(
          `SELECT id FROM public.stories WHERE id = $1::uuid AND board_id = $2::uuid LIMIT 1`,
          [body.storyId, board.id]
        );
        if (storyRes.rows.length === 0) {
          throw new ApiError(404, "NOT_FOUND", "Story not found on this board.");
        }
      }

      const ins = await db.query<TakedownRow>(
        `INSERT INTO public.takedown_requests (
           board_id, story_id, requester_email, requester_name, request_type, reason, ip_hash
         )
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7)
         RETURNING id, board_id, story_id, requester_email, requester_name,
                   request_type, reason, status, resolved_by, resolved_at, created_at`,
        [
          board.id,
          body.storyId ?? null,
          normalizedEmail,
          body.requesterName?.trim() || null,
          body.requestType,
          body.reason,
          ipHash,
        ]
      );

      return {
        request: ins.rows[0],
        boardTitle: board.title,
        boardSlug: board.slug,
        ownerEmail: board.owner_email,
      };
    });

    await sendTakedownConfirmationEmail({
      to: normalizedEmail,
      boardTitle: created.boardTitle,
      status: "received",
    }).catch(() => {});

    if (created.ownerEmail) {
      await sendTakedownNoticeToOwnerEmail({
        to: created.ownerEmail,
        boardTitle: created.boardTitle,
        adminUrl: `${getAppBaseUrl()}/b/${encodeURIComponent(created.boardSlug)}/admin`,
        reason: body.reason,
      }).catch(() => {});
    }

    return json({ ok: true, id: created.request.id, status: created.request.status }, 201);
  }

  // 2. Authenticated GET /api/boards/:slug/takedowns
  const listMatch = pathname.match(/^\/api\/boards\/([^/]+)\/takedowns$/);
  if (listMatch && method === "GET") {
    const claims = await verifyBearerToken(req);
    if (!claims) {
      throw new ApiError(401, "UNAUTHORIZED", "Authentication required.");
    }
    const slug = decodeURIComponent(listMatch[1]);
    const data = await withRequestAuth(req, { requireActive: true }, async (db, user) => {
      const { board } = await requireBoardRole(db, slug, user.userId, ["owner", "editor"], true);
      const res = await db.query<TakedownRow>(
        `SELECT id, board_id, story_id, requester_email, requester_name,
                request_type, reason, status, resolved_by, resolved_at, created_at
         FROM public.takedown_requests
         WHERE board_id = $1::uuid
         ORDER BY CASE WHEN status = 'open' THEN 0 ELSE 1 END, created_at DESC
         LIMIT 100`,
        [board.id]
      );
      return { takedowns: res.rows };
    });
    return json(data, 200);
  }

  // 3. Authenticated POST /api/takedowns/:id/resolve
  const resolveMatch = pathname.match(/^\/api\/takedowns\/([^/]+)\/resolve$/);
  if (resolveMatch && method === "POST") {
    const claims = await verifyBearerToken(req);
    if (!claims) {
      throw new ApiError(401, "UNAUTHORIZED", "Authentication required.");
    }
    const takedownId = decodeURIComponent(resolveMatch[1]);
    if (!UUID_RE.test(takedownId)) {
      throw new ApiError(400, "BAD_REQUEST", "Invalid takedown request ID.");
    }
    const body = await parseJson(req, resolveTakedownSchema);

    const updated = await withRequestAuth(req, { requireActive: true }, async (db, user) => {
      const existingRes = await db.query<TakedownRow & { board_title: string }>(
        `SELECT tr.*, b.title AS board_title
         FROM public.takedown_requests tr
         JOIN public.boards b ON b.id = tr.board_id
         WHERE tr.id = $1::uuid
         LIMIT 1`,
        [takedownId]
      );
      const existing = existingRes.rows[0];
      if (!existing) {
        throw new ApiError(404, "NOT_FOUND", "Takedown request not found.");
      }

      await requireBoardRole(db, existing.board_id, user.userId, ["owner", "editor"], false);

      const upd = await db.query<TakedownRow>(
        `UPDATE public.takedown_requests
         SET status = $2, resolved_by = $3, resolved_at = now()
         WHERE id = $1::uuid
         RETURNING id, board_id, story_id, requester_email, requester_name,
                   request_type, reason, status, resolved_by, resolved_at, created_at`,
        [takedownId, body.status, user.userId]
      );

      await db.query(
        `INSERT INTO public.audit_log (board_id, actor_id, action, target_id, meta)
         VALUES ($1::uuid, $2, $3, $4::uuid, $5::jsonb)`,
        [
          existing.board_id,
          user.userId,
          `takedown.${body.status}`,
          takedownId,
          JSON.stringify({ storyId: existing.story_id }),
        ]
      );

      return {
        takedown: upd.rows[0],
        boardTitle: existing.board_title,
        requesterEmail: existing.requester_email,
      };
    });

    if (body.status === "resolved") {
      await sendTakedownConfirmationEmail({
        to: updated.requesterEmail,
        boardTitle: updated.boardTitle,
        status: "completed",
      }).catch(() => {});
    }

    return json({ takedown: updated.takedown }, 200);
  }

  throw new ApiError(404, "NOT_FOUND", "Takedown endpoint not found.");
});
