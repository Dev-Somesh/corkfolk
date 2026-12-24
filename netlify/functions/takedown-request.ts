import { notifySuperAdmins } from "./_lib/superadmin-notify";
import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import { requireBoardRole, verifyBearerToken, withRequestAuth } from "./_lib/auth";
import { purgeBoardCache } from "./_lib/cache";
import { withServiceContext, type DbClient } from "./_lib/db";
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
  boardSlug: z.string().trim().max(64).optional().default(""),
  storyLink: z.string().trim().max(500).optional().nullable(),
  storyId: z.string().trim().uuid().optional().nullable(),
  requesterEmail: z.string().trim().email().max(254),
  requesterName: z.string().trim().max(120).optional().nullable(),
  aboutPerson: z.string().trim().max(160).optional().nullable(),
  requestType: z.enum(["edit", "removal"]).default("removal"),
  reason: z.string().trim().min(5, "Please describe what should be edited or removed.").max(2000),
  confirmed: z.boolean().optional(),
  turnstileToken: z.string().trim().max(4096).optional(),
});

const resolveTakedownSchema = z.object({
  status: z.enum(["resolved", "dismissed"]).optional(),
  action: z.enum(["hide", "keep", "reply"]).optional(),
  reason: z.string().trim().max(2000).optional(),
}).refine(
  (data) => Boolean(data.action || data.status),
  { message: "Either action or status is required." }
);

function parseStoryLink(rawLink?: string | null): { boardSlug?: string; storyId?: string } {
  const raw = String(rawLink || "").trim();
  if (!raw) return {};
  try {
    const url = raw.startsWith("http://") || raw.startsWith("https://")
      ? new URL(raw)
      : new URL(raw, "https://corkfolk.local");
    const qBoard = (url.searchParams.get("b") || url.searchParams.get("board") || "").trim();
    const qStory = (url.searchParams.get("story") || "").trim();
    const pathMatch = url.pathname.match(/^\/b\/([^/]+)/);
    const boardSlug = qBoard || (pathMatch ? decodeURIComponent(pathMatch[1]).trim() : "");
    const storyId = UUID_RE.test(qStory) ? qStory : undefined;
    if (boardSlug || storyId) {
      return { ...(boardSlug ? { boardSlug } : {}), ...(storyId ? { storyId } : {}) };
    }
  } catch {
    // Fall back to treating a simple token as a board slug if it looks like one.
  }
  if (/^[a-z0-9][a-z0-9-]{1,62}$/i.test(raw)) {
    return { boardSlug: raw.toLowerCase() };
  }
  return {};
}

interface TakedownRow extends Record<string, unknown> {
  id: string;
  board_id: string;
  story_id: string | null;
  requester_email: string;
  requester_name: string | null;
  about_person?: string | null;
  story_link?: string | null;
  request_type: "edit" | "removal";
  reason: string;
  status: "open" | "resolved" | "dismissed";
  owner_decision?: "hidden" | "kept" | "replied" | "removed" | null;
  resolution_note?: string | null;
  resolved_role?: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  due_at?: string | null;
  created_at: string;
}

/**
 * Only board Owners and workspace Owners/Admins (or an Admin board grant) see the
 * requester's email and decide takedowns. Editors can see the list, not decide.
 */
async function canDecideTakedowns(
  db: DbClient,
  boardId: string,
  userId: string,
  boardRole: string
): Promise<boolean> {
  if (boardRole === "owner") return true;
  const res = await db.query<{ ok: number }>(
    `SELECT 1 AS ok
     FROM public.boards b
     LEFT JOIN public.workspace_members wm
       ON wm.workspace_id = b.workspace_id AND wm.user_id = $2
     LEFT JOIN public.board_grants bg
       ON bg.board_id = b.id AND bg.user_id = $2
     WHERE b.id = $1::uuid
       AND (wm.role IN ('owner', 'admin') OR bg.role = 'admin')
     LIMIT 1`,
    [boardId, userId]
  );
  return res.rows.length > 0;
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
    const parsedLink = parseStoryLink(body.storyLink);
    const boardSlug = (body.boardSlug || parsedLink.boardSlug || "").trim();
    const storyId = body.storyId ?? parsedLink.storyId ?? null;
    if (!boardSlug) {
      throw new ApiError(400, "BAD_REQUEST", "Please provide a valid story link or board slug.");
    }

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
        [boardSlug]
      );
      const board = boardRes.rows[0];
      if (!board) {
        throw new ApiError(404, "NOT_FOUND", "Board not found.");
      }

      if (storyId) {
        const storyRes = await db.query<{ id: string }>(
          `SELECT id FROM public.stories WHERE id = $1::uuid AND board_id = $2::uuid LIMIT 1`,
          [storyId, board.id]
        );
        if (storyRes.rows.length === 0) {
          throw new ApiError(404, "NOT_FOUND", "Story not found on this board.");
        }
      }

      const ins = await db.query<TakedownRow>(
        `INSERT INTO public.takedown_requests (
           board_id, story_id, requester_email, requester_name, request_type, reason, ip_hash,
           about_person, story_link
         )
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id, board_id, story_id, requester_email, requester_name, about_person, story_link,
                   request_type, reason, status, owner_decision, resolution_note, resolved_role,
                   resolved_by, resolved_at, COALESCE(due_at, created_at + interval '48 hours') AS due_at, created_at`,
        [
          board.id,
          storyId,
          normalizedEmail,
          body.requesterName?.trim() || body.aboutPerson?.trim() || null,
          body.requestType,
          body.reason,
          ipHash,
          body.aboutPerson?.trim() || null,
          body.storyLink?.trim() || null,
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

    await notifySuperAdmins(
      "takedown_requests",
      `Someone asked for a story on "${created.boardTitle}" to be taken down. Every request needs a decision within 48 hours.`
    );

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
      const { board, role } = await requireBoardRole(db, slug, user.userId, ["owner", "editor"], true);
      const canDecide = await canDecideTakedowns(db, board.id, user.userId, role);
      const res = await db.query<TakedownRow>(
        `SELECT id, board_id, story_id, requester_email, requester_name, about_person, story_link,
                request_type, reason, status, owner_decision, resolution_note, resolved_role,
                resolved_by, resolved_at, COALESCE(due_at, created_at + interval '48 hours') AS due_at, created_at
         FROM public.takedown_requests
         WHERE board_id = $1::uuid
         ORDER BY CASE WHEN status = 'open' THEN 0 ELSE 1 END, created_at DESC
         LIMIT 100`,
        [board.id]
      );
      const storyIds = Array.from(
        new Set(res.rows.map((r) => r.story_id).filter((id): id is string => Boolean(id)))
      );
      const storyMap = new Map<string, { quote: string; byline: string; status: string }>();
      if (storyIds.length > 0) {
        const storiesRes = await db.query<{
          id: string;
          quote: string;
          byline: string;
          status: string;
        }>(
          `SELECT id, quote, byline, status FROM public.stories WHERE id = ANY($1::uuid[]) AND board_id = $2::uuid`,
          [storyIds, board.id]
        );
        for (const s of storiesRes.rows) {
          storyMap.set(s.id, { quote: s.quote, byline: s.byline, status: s.status });
        }
      }
      const takedowns = res.rows.map((raw) => {
        // Editors never see who asked.
        const row = canDecide ? raw : { ...raw, requester_email: null, requester_name: null };
        const story = row.story_id ? storyMap.get(row.story_id) : undefined;
        return story
          ? { ...row, story_quote: story.quote, story_byline: story.byline, story_status: story.status }
          : row;
      });
      return { takedowns, canDecide };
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
    const reasonText = String(body.reason || "").trim();
    if ((body.action === "keep" || body.action === "reply") && reasonText.length < 5) {
      throw new ApiError(400, "BAD_REQUEST", "Please write a message (at least 5 characters).");
    }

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

      const { role } = await requireBoardRole(db, existing.board_id, user.userId, ["owner", "editor"], false);
      if (!(await canDecideTakedowns(db, existing.board_id, user.userId, role))) {
        throw new ApiError(403, "FORBIDDEN", "Only board Owners and Admins can decide takedown requests.");
      }

      if (existing.status !== "open") {
        throw new ApiError(409, "CONFLICT", "This takedown request has already been decided.");
      }

      let nextStatus: "open" | "resolved" | "dismissed" = body.status || "resolved";
      let nextDecision: "hidden" | "kept" | "replied" | null = null;
      let auditAction = `takedown.${nextStatus}`;

      if (body.action === "hide") {
        nextStatus = "resolved";
        nextDecision = "hidden";
        auditAction = "takedown.hide";
      } else if (body.action === "keep") {
        nextStatus = "dismissed";
        nextDecision = "kept";
        auditAction = "takedown.keep";
      } else if (body.action === "reply") {
        nextStatus = "open";
        nextDecision = "replied";
        auditAction = "takedown.reply";
      }

      const upd = body.action
        ? await db.query<TakedownRow>(
            `UPDATE public.takedown_requests
             SET status = $2,
                 owner_decision = $3,
                 resolution_note = $4,
                 resolved_role = CASE WHEN $2 = 'open' THEN resolved_role ELSE $5 END,
                 resolved_by = CASE WHEN $2 = 'open' THEN resolved_by ELSE $6 END,
                 resolved_at = CASE WHEN $2 = 'open' THEN resolved_at ELSE now() END
             WHERE id = $1::uuid AND status = 'open'
             RETURNING id, board_id, story_id, requester_email, requester_name, about_person, story_link,
                       request_type, reason, status, owner_decision, resolution_note, resolved_role,
                       resolved_by, resolved_at, COALESCE(due_at, created_at + interval '48 hours') AS due_at, created_at`,
            [takedownId, nextStatus, nextDecision, reasonText || null, role, user.userId]
          )
        : await db.query<TakedownRow>(
            `UPDATE public.takedown_requests
             SET status = $2,
                 resolved_by = CASE WHEN $2 = 'open' THEN NULL ELSE $3 END,
                 resolved_at = CASE WHEN $2 = 'open' THEN NULL ELSE now() END
             WHERE id = $1::uuid AND status = 'open'
             RETURNING id, board_id, story_id, requester_email, requester_name,
                       request_type, reason, status, resolved_by, resolved_at, created_at`,
            [takedownId, nextStatus, user.userId]
          );

      // Conditional UPDATE: if someone else decided first, nothing comes back.
      if (upd.rows.length === 0) {
        throw new ApiError(409, "CONFLICT", "This takedown request has already been decided.");
      }

      if (body.action === "hide" && existing.story_id) {
        await db.query(
          `UPDATE public.stories
           SET status = 'archived', updated_at = now()
           WHERE id = $1::uuid AND board_id = $2::uuid`,
          [existing.story_id, existing.board_id]
        );
      }

      await db.query(
        `INSERT INTO public.audit_log (board_id, actor_id, action, target_id, meta)
         VALUES ($1::uuid, $2, $3, $4::uuid, $5::jsonb)`,
        [
          existing.board_id,
          user.userId,
          auditAction,
          takedownId,
          JSON.stringify({
            storyId: existing.story_id,
            action: body.action || nextStatus,
            ...(reasonText ? { reason: reasonText } : {}),
          }),
        ]
      );

      return {
        boardId: existing.board_id,
        takedown: upd.rows[0],
        boardTitle: existing.board_title,
        requesterEmail: existing.requester_email,
        decision: nextDecision,
        note: reasonText || null,
      };
    });

    if (body.action === "hide" || (!body.action && body.status === "resolved")) {
      await purgeBoardCache(updated.boardId, {
        req,
        source: "takedown-resolve",
      });
      await sendTakedownConfirmationEmail({
        to: updated.requesterEmail,
        boardTitle: updated.boardTitle,
        status: "completed",
        decision: updated.decision ?? undefined,
      }).catch(() => {});
    } else if (body.action === "keep" || body.action === "reply") {
      await sendTakedownConfirmationEmail({
        to: updated.requesterEmail,
        boardTitle: updated.boardTitle,
        status: body.action === "keep" ? "completed" : "received",
        decision: body.action === "keep" ? "kept" : "replied",
        note: updated.note,
      }).catch(() => {});
    }

    return json({ takedown: updated.takedown }, 200);
  }

  throw new ApiError(404, "NOT_FOUND", "Takedown endpoint not found.");
});
