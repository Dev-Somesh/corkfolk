import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import {
  requireBoardRole,
  withRequestAuth,
  type AccountRow,
  type MemberRole,
} from "./_lib/auth";
import {
  ApiError,
  errorResponse,
  extractRouteParams,
  json,
  parseJson,
  requireMethod,
} from "./_lib/http";
import {
  assertEditorQuota,
  checkAndRecord80PercentAlerts,
  resolveEffectiveLimits,
} from "./_lib/quotas";

export const config: Config = {
  path: ["/api/boards/:slug/members", "/api/boards/:slug/members/:userId"],
  method: ["GET", "POST", "DELETE"],
};

const addMemberSchema = z.object({
  email: z.string().trim().email().max(254),
  role: z.enum(["editor", "owner"]).optional().default("editor"),
});

interface MemberJoinRow extends Record<string, unknown> {
  user_id: string;
  role: MemberRole;
  invited_by: string | null;
  created_at: string;
  email: string;
  display_name: string | null;
  status: string;
}

interface TargetAccountRow extends Record<string, unknown> {
  user_id: string;
  email: string;
  display_name: string | null;
  status: string;
}

interface InsertedMemberRow extends Record<string, unknown> {
  board_id: string;
  user_id: string;
  role: MemberRole;
  invited_by: string | null;
  created_at: string;
}

export default async function handler(
  req: Request,
  context: Context
): Promise<Response> {
  try {
    requireMethod(req, ["GET", "POST", "DELETE"]);
    const method = req.method.toUpperCase();

    if (method === "GET") {
      const { slug } = extractRouteParams(
        req,
        context,
        /^\/api\/boards\/([^/]+)\/members\/?$/,
        ["slug"]
      );

      const data = await withRequestAuth(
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

          const ownerRes = await db.query<AccountRow>(
            `SELECT * FROM public.accounts WHERE user_id = $1`,
            [board.created_by]
          );
          const ownerAccount = ownerRes.rows[0];
          if (!ownerAccount) {
            throw new ApiError(
              404,
              "NOT_FOUND",
              "Board owner account not found."
            );
          }
          const limits = resolveEffectiveLimits(ownerAccount);

          const membersRes = await db.query<MemberJoinRow>(
            `SELECT bm.user_id, bm.role, bm.invited_by, bm.created_at,
                    a.email, a.display_name, a.status
             FROM public.board_members bm
             JOIN public.accounts a ON a.user_id = bm.user_id
             WHERE bm.board_id = $1
             ORDER BY CASE WHEN bm.role = 'owner' THEN 0 ELSE 1 END, bm.created_at ASC`,
            [board.id]
          );

          const members = membersRes.rows.map((m) => ({
            userId: m.user_id,
            email: m.email,
            displayName: m.display_name,
            role: m.role,
            status: m.status,
            invitedBy: m.invited_by,
            createdAt: m.created_at,
          }));
          const editorCount = members.filter((m) => m.role === "editor").length;

          return {
            members,
            editorCount,
            maxEditors: limits.maxEditorsPerBoard,
          };
        }
      );

      return json(data, 200);
    }

    if (method === "POST") {
      const { slug } = extractRouteParams(
        req,
        context,
        /^\/api\/boards\/([^/]+)\/members\/?$/,
        ["slug"]
      );
      const body = await parseJson(req, addMemberSchema);

      const member = await withRequestAuth(
        req,
        { requireActive: true },
        async (db, user) => {
          const { board } = await requireBoardRole(
            db,
            slug,
            user.userId,
            ["owner"],
            true
          );

          const targetRes = await db.query<TargetAccountRow>(
            `SELECT user_id, email, display_name, status
             FROM public.accounts
             WHERE lower(email) = lower($1)
             LIMIT 1`,
            [body.email]
          );
          const target = targetRes.rows[0];
          if (!target) {
            throw new ApiError(
              404,
              "NOT_FOUND",
              "No Corkfolk account found for that email. Ask them to sign in once first."
            );
          }

          if (target.status === "banned") {
            throw new ApiError(
              400,
              "BAD_REQUEST",
              "Cannot add a banned account to a board."
            );
          }

          const existingRes = await db.query<{ role: MemberRole }>(
            `SELECT role
             FROM public.board_members
             WHERE board_id = $1 AND user_id = $2`,
            [board.id, target.user_id]
          );
          if (existingRes.rows.length > 0) {
            throw new ApiError(
              409,
              "CONFLICT",
              "This user is already a member of this board."
            );
          }

          if (body.role === "editor") {
            await assertEditorQuota(db, board.id);
          }

          const insertRes = await db.query<InsertedMemberRow>(
            `INSERT INTO public.board_members (board_id, user_id, role, invited_by)
             VALUES ($1, $2, $3, $4)
             RETURNING board_id, user_id, role, invited_by, created_at`,
            [board.id, target.user_id, body.role, user.userId]
          );
          const inserted = insertRes.rows[0];

          await checkAndRecord80PercentAlerts(db, board.id);

          await db.query(
            `INSERT INTO public.audit_log (board_id, actor_id, action, target_id, meta)
             VALUES ($1, $2, 'member.added', NULL, $3::jsonb)`,
            [
              board.id,
              user.userId,
              JSON.stringify({
                targetUserId: target.user_id,
                email: target.email,
                role: body.role,
              }),
            ]
          );

          return {
            userId: target.user_id,
            email: target.email,
            displayName: target.display_name,
            role: inserted?.role ?? body.role,
            invitedBy: inserted?.invited_by ?? user.userId,
            createdAt: inserted?.created_at ?? new Date().toISOString(),
          };
        }
      );

      return json({ member }, 201);
    }

    // DELETE /api/boards/:slug/members/:userId
    const { slug, userId: targetUserId } = extractRouteParams(
      req,
      context,
      /^\/api\/boards\/([^/]+)\/members\/([^/]+)\/?$/,
      ["slug", "userId"]
    );

    await withRequestAuth(req, { requireActive: true }, async (db, user) => {
      const { board } = await requireBoardRole(
        db,
        slug,
        user.userId,
        ["owner"],
        true
      );

      const memberRes = await db.query<{ user_id: string; role: MemberRole }>(
        `SELECT user_id, role
         FROM public.board_members
         WHERE board_id = $1 AND user_id = $2`,
        [board.id, targetUserId]
      );
      const targetMember = memberRes.rows[0];
      if (!targetMember) {
        throw new ApiError(
          404,
          "NOT_FOUND",
          "Member not found on this board."
        );
      }

      if (targetMember.role === "owner") {
        const ownerCountRes = await db.query<{ count: number | string }>(
          `SELECT COUNT(*)::int AS count
           FROM public.board_members
           WHERE board_id = $1 AND role = 'owner'`,
          [board.id]
        );
        const ownerCount = Number(ownerCountRes.rows[0]?.count ?? 0);
        if (ownerCount <= 1) {
          throw new ApiError(
            400,
            "BAD_REQUEST",
            "Cannot remove the last owner of a board."
          );
        }
      }

      await db.query(
        `DELETE FROM public.board_members
         WHERE board_id = $1 AND user_id = $2`,
        [board.id, targetUserId]
      );

      await db.query(
        `INSERT INTO public.audit_log (board_id, actor_id, action, target_id, meta)
         VALUES ($1, $2, 'member.removed', NULL, $3::jsonb)`,
        [
          board.id,
          user.userId,
          JSON.stringify({
            targetUserId,
            previousRole: targetMember.role,
          }),
        ]
      );
    });

    return json({ ok: true }, 200);
  } catch (err) {
    return errorResponse(err);
  }
}
