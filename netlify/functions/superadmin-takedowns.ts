import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import {
  isSuperAdminUser,
  syncAndLoadAccount,
  verifyBearerToken,
} from "./_lib/auth";
import { withServiceContext } from "./_lib/db";
import { purgeBoardCache } from "./_lib/cache";
import { sendTakedownConfirmationEmail } from "./_lib/email";
import {
  ApiError,
  json,
  parseJson,
  requireMethod,
  withErrorHandling,
} from "./_lib/http";

export const config: Config = {
  path: [
    "/api/superadmin/takedowns",
    "/api/superadmin/takedowns/:id/decide",
  ],
  method: ["GET", "POST"],
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const decideSchema = z.object({
  decision: z.enum(["remove", "keep"]),
  reason: z.string().trim().max(2000).optional(),
});

interface SuperAdminTakedownRow extends Record<string, unknown> {
  id: string;
  board_id: string;
  board_slug: string;
  board_title: string;
  story_id: string | null;
  story_quote: string | null;
  story_byline: string | null;
  story_status: string | null;
  requester_email: string;
  requester_name: string | null;
  about_person: string | null;
  story_link: string | null;
  request_type: "edit" | "removal";
  reason: string;
  status: "open" | "resolved" | "dismissed";
  owner_decision: string | null;
  resolution_note: string | null;
  resolved_role: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  due_at: string | null;
  created_at: string;
}

export default withErrorHandling(async function handler(
  req: Request,
  _context?: Context
): Promise<Response> {
  requireMethod(req, ["GET", "POST"]);
  const pathname = new URL(req.url).pathname.replace(/\/+$/, "");
  const method = req.method.toUpperCase();

  const claims = await verifyBearerToken(req);
  if (!claims) {
    throw new ApiError(401, "UNAUTHORIZED", "Authentication required.");
  }
  if (!isSuperAdminUser(claims.userId)) {
    throw new ApiError(403, "FORBIDDEN", "Super admin access required.");
  }

  // 1. GET /api/superadmin/takedowns
  if (pathname === "/api/superadmin/takedowns" && method === "GET") {
    const data = await withServiceContext(async (db) => {
      const actor = await syncAndLoadAccount(db, claims);
      if (actor.status !== "active") {
        throw new ApiError(403, "FORBIDDEN", "Account is not active.");
      }

      const res = await db.query<SuperAdminTakedownRow>(
        `SELECT tr.id, tr.board_id, b.slug AS board_slug, b.title AS board_title,
                tr.story_id, s.quote AS story_quote, s.byline AS story_byline, s.status AS story_status,
                tr.requester_email, tr.requester_name, tr.about_person, tr.story_link,
                tr.request_type, tr.reason, tr.status, tr.owner_decision,
                tr.resolution_note, tr.resolved_role, tr.resolved_by, tr.resolved_at,
                COALESCE(tr.due_at, tr.created_at + interval '48 hours') AS due_at,
                tr.created_at
         FROM public.takedown_requests tr
         JOIN public.boards b ON b.id = tr.board_id
         LEFT JOIN public.stories s ON s.id = tr.story_id
         WHERE tr.status = 'open'
            OR (tr.status = 'dismissed' AND tr.owner_decision = 'kept' AND COALESCE(tr.resolved_role, '') <> 'superadmin')
         ORDER BY COALESCE(tr.due_at, tr.created_at + interval '48 hours') ASC, tr.created_at ASC
         LIMIT 200`
      );
      return {
        takedowns: res.rows,
        queueCount: res.rows.length,
      };
    });
    return json(data, 200);
  }

  // 2. POST /api/superadmin/takedowns/:id/decide
  const decideMatch = pathname.match(/^\/api\/superadmin\/takedowns\/([^/]+)\/decide$/);
  if (decideMatch && method === "POST") {
    const takedownId = decodeURIComponent(decideMatch[1]);
    if (!UUID_RE.test(takedownId)) {
      throw new ApiError(400, "BAD_REQUEST", "Invalid takedown request ID.");
    }
    const body = await parseJson(req, decideSchema);
    const reasonText = String(body.reason || "").trim();
    if (body.decision === "keep" && reasonText.length < 5) {
      throw new ApiError(400, "BAD_REQUEST", "Please write a reason (at least 5 characters) when keeping a story.");
    }

    const result = await withServiceContext(async (db) => {
      const actor = await syncAndLoadAccount(db, claims);
      if (actor.status !== "active") {
        throw new ApiError(403, "FORBIDDEN", "Account is not active.");
      }

      const existingRes = await db.query<{
        id: string;
        board_id: string;
        story_id: string | null;
        requester_email: string;
        status: string;
        resolved_role: string | null;
        board_title: string;
        board_slug: string;
      }>(
        `SELECT tr.id, tr.board_id, tr.story_id, tr.requester_email,
                tr.status, tr.resolved_role,
                b.title AS board_title, b.slug AS board_slug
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
      if (
        existing.status === "resolved" ||
        (existing.status === "dismissed" && existing.resolved_role === "superadmin")
      ) {
        throw new ApiError(409, "CONFLICT", "This takedown request has already been decided.");
      }

      const nextStatus = body.decision === "remove" ? "resolved" : "dismissed";
      const nextDecision = body.decision === "remove" ? "removed" : "kept";
      const note = reasonText || (body.decision === "remove" ? "Removed by Super Admin" : null);

      const upd = await db.query(
        `UPDATE public.takedown_requests
         SET status = $2,
             owner_decision = $3,
             resolution_note = $4,
             resolved_role = 'superadmin',
             resolved_by = $5,
             resolved_at = now()
         WHERE id = $1::uuid
           AND status <> 'resolved'
           AND NOT (status = 'dismissed' AND COALESCE(resolved_role, '') = 'superadmin')
         RETURNING id, board_id, story_id, status, owner_decision, resolution_note, resolved_role, resolved_by, resolved_at`,
        [takedownId, nextStatus, nextDecision, note, actor.user_id]
      );
      // Conditional UPDATE: a parallel decision that won first leaves nothing to update.
      if (upd.rows.length === 0) {
        throw new ApiError(409, "CONFLICT", "This takedown request has already been decided.");
      }

      if (body.decision === "remove" && existing.story_id) {
        await db.query(
          `UPDATE public.stories
           SET status = 'archived', updated_at = now()
           WHERE id = $1::uuid AND board_id = $2::uuid`,
          [existing.story_id, existing.board_id]
        );
      }

      await db.query(
        `INSERT INTO public.platform_audit_log (actor_user_id, actor_email, action, target_type, target_id, meta)
         VALUES ($1, $2, $3, 'takedown_request', $4, $5::jsonb)`,
        [
          actor.user_id,
          actor.email,
          body.decision === "remove" ? "superadmin.takedown.remove" : "superadmin.takedown.keep",
          takedownId,
          JSON.stringify({
            boardId: existing.board_id,
            storyId: existing.story_id,
            reason: note || "Super Admin takedown decision",
          }),
        ]
      );

      return {
        boardId: existing.board_id,
        takedown: upd.rows[0],
        boardTitle: existing.board_title,
        requesterEmail: existing.requester_email,
        note,
      };
    });

    if (body.decision === "remove") {
      await purgeBoardCache(result.boardId, {
        req,
        source: "superadmin-takedown-remove",
      });
    }

    await sendTakedownConfirmationEmail({
      to: result.requesterEmail,
      boardTitle: result.boardTitle,
      status: "completed",
      decision: body.decision === "remove" ? "removed" : "kept",
      note: body.decision === "keep" ? result.note : null,
    }).catch(() => {});

    return json({ takedown: result.takedown }, 200);
  }

  throw new ApiError(404, "NOT_FOUND", "Super Admin takedown endpoint not found.");
});
