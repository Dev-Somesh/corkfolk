import type { Context } from "@netlify/functions";
import { z } from "zod";
import { requireBoardRole, verifyBearerToken, withRequestAuth } from "./_lib/auth";
import { purgeBoardCache } from "./_lib/cache";
import {
  ApiError,
  errorResponse,
  extractRouteParams,
  json,
  parseJson,
  requireMethod,
} from "./_lib/http";
import { withServiceContext } from "./_lib/db";
import { loadWorkspacePolicyContext, requirePolicy } from "./_lib/policy";

function isSuspensionError(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    err.status === 403 &&
    err.details?.reason === "BOARD_SUSPENDED"
  );
}

function suspendedError(): ApiError {
  return new ApiError(403, "FORBIDDEN", "This board is currently suspended.", {
    reason: "BOARD_SUSPENDED",
  });
}

/**
 * A suspended board (or one whose owner is banned) refuses every change
 * (status, settings, delete) unless the caller is a Super Admin.
 */
async function assertBoardChangeAllowed(
  isSuperAdmin: boolean,
  boardId: string
): Promise<void> {
  if (isSuperAdmin) return;
  const row = await withServiceContext(async (svcDb) => {
    const res = await svcDb.query<{ status: string; owner_status: string | null }>(
      `SELECT b.status, a.status AS owner_status
         FROM public.boards b
         LEFT JOIN public.accounts a ON a.user_id = b.created_by
        WHERE b.id = $1
        LIMIT 1`,
      [boardId]
    );
    return res.rows[0];
  });
  if (row && (row.status === "suspended" || row.owner_status === "banned")) {
    throw suspendedError();
  }
}

const ROLE_SLUG_REGEX = /^[a-z0-9][a-z0-9_-]{0,31}$/;

const roleInputSchema = z
  .object({
    slug: z.string().trim().optional(),
    id: z.string().trim().optional(),
    label: z.string().trim().min(1).max(32),
    plural: z.string().trim().min(1).max(36).optional(),
    formLabel: z.string().trim().max(64).nullable().optional(),
    icon: z.string().trim().min(1).max(16).optional(),
    tone: z.number().int().min(0).max(3).optional(),
  })
  .superRefine((val, ctx) => {
    const rawSlug = (val.slug ?? val.id ?? "").trim();
    if (!ROLE_SLUG_REGEX.test(rawSlug) || rawSlug === "all") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["slug"],
        message:
          "Role slug must be 1-32 lowercase ASCII characters (a-z, 0-9, _, -) and cannot be 'all'.",
      });
    }
  });

const deleteBoardSchema = z.object({
  confirmSlug: z.string().trim().min(1).optional(),
  confirm: z.string().trim().min(1).optional(),
});

const patchBoardSchema = z
  .object({
    title: z.string().trim().min(2).max(80).optional(),
    tagline: z.string().trim().max(200).optional(),
    storyNoun: z.string().trim().min(1).max(40).optional(),
    templateKey: z
      .enum(["community", "team", "family", "event"])
      .optional(),
    visibility: z.enum(["public", "unlisted", "private"]).optional(),
    status: z.enum(["active", "archived"]).optional(),
    allowIndexing: z.boolean().optional(),
    mapActiveLabel: z.string().trim().min(1).max(60).optional(),
    mapInactiveLabel: z.string().trim().min(1).max(60).optional(),
    contactEmail: z
      .union([z.string().trim().email().max(254), z.literal("")])
      .nullable()
      .optional(),
    roles: z.array(roleInputSchema).min(1).max(12).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.roles) {
      const seen = new Set<string>();
      for (const role of data.roles) {
        const s = (role.slug ?? role.id ?? "").trim();
        if (seen.has(s)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["roles"],
            message: `Duplicate role slug "${s}".`,
          });
          break;
        }
        seen.add(s);
      }
    }
  });

interface BoardRow extends Record<string, unknown> {
  id: string;
  slug: string;
  title: string;
  tagline: string;
  story_noun: string;
  template_key: string;
  visibility: "public" | "unlisted" | "private";
  status: "active" | "suspended" | "archived";
  allow_indexing: boolean;
  map_active_label: string;
  map_inactive_label: string;
  contact_email: string | null;
  created_at: string;
  updated_at: string;
}

interface RoleRow extends Record<string, unknown> {
  slug: string;
  label: string;
  plural: string;
  form_label: string | null;
  icon: string;
  tone: number;
  sort_order: number;
}

export default async function handler(
  req: Request,
  context: Context
): Promise<Response> {
  try {
    requireMethod(req, ["PATCH", "DELETE"]);
    const claims = await verifyBearerToken(req);
    if (!claims) {
      throw new ApiError(401, "UNAUTHORIZED", "Authentication required.");
    }
    const { slug } = extractRouteParams(
      req,
      context,
      /^\/api\/boards\/([^/]+)\/?$/,
      ["slug"]
    );

    if (req.method.toUpperCase() === "DELETE") {
      const body = await parseJson(req, deleteBoardSchema);
      const confirmation = (body.confirmSlug ?? body.confirm ?? "").trim();

      const deleted = await withRequestAuth(
        req,
        { requireActive: true },
        async (db, user) => {
          let board: { id: string; slug: string };
          try {
            const res = await requireBoardRole(
              db,
              slug,
              user.userId,
              ["owner"],
              true
            );
            board = res.board;
          } catch (err) {
            if (!(err instanceof ApiError) || err.status !== 403) {
              throw err;
            }
            // Only a plain role 403 may fall back; never a suspension.
            if (isSuspensionError(err) && !user.isSuperAdmin) {
              throw err;
            }
            const bRes = await db.query<{
              id: string;
              slug: string;
            }>(
              `SELECT id, slug FROM public.boards WHERE slug = $1 LIMIT 1`,
              [slug]
            );
            if (!bRes.rows[0]) {
              throw err;
            }
            board = bRes.rows[0];
          }
          await assertBoardChangeAllowed(user.isSuperAdmin, board.id);

          if (confirmation !== board.slug) {
            throw new ApiError(
              400,
              "BAD_REQUEST",
              "Confirmation slug does not match this board."
            );
          }

          const wsRowRes = await db.query<{ workspace_id: string | null }>(
            `SELECT workspace_id FROM public.boards WHERE id = $1 LIMIT 1`,
            [board.id]
          );
          const workspaceId = wsRowRes.rows[0]?.workspace_id ?? null;

          if (!user.isSuperAdmin) {
            if (workspaceId) {
              const wsRes = await db.query<{ role: string }>(
                `SELECT role FROM public.workspace_members WHERE workspace_id = $1 AND user_id = $2`,
                [workspaceId, user.userId]
              );
              if (wsRes.rows[0]?.role !== "owner") {
                throw new ApiError(
                  403,
                  "FORBIDDEN",
                  "Only the workspace owner can delete a board."
                );
              }
            } else {
              const bmRes = await db.query<{ role: string }>(
                `SELECT role FROM public.board_members WHERE board_id = $1 AND user_id = $2`,
                [board.id, user.userId]
              );
              if (bmRes.rows[0]?.role !== "owner") {
                throw new ApiError(
                  403,
                  "FORBIDDEN",
                  "Only the board owner can delete a board."
                );
              }
            }
          }

          await db.query(`DELETE FROM public.boards WHERE id = $1`, [board.id]);
          return { deleted: true, slug: board.slug };
        }
      );
      return json(deleted, 200);
    }

    const body = await parseJson(req, patchBoardSchema);

    const hasBoardFields =
      body.title !== undefined ||
      body.tagline !== undefined ||
      body.storyNoun !== undefined ||
      body.templateKey !== undefined ||
      body.visibility !== undefined ||
      body.status !== undefined ||
      body.allowIndexing !== undefined ||
      body.mapActiveLabel !== undefined ||
      body.mapInactiveLabel !== undefined ||
      body.contactEmail !== undefined;

    if (!hasBoardFields && body.roles === undefined) {
      throw new ApiError(
        400,
        "BAD_REQUEST",
        "No updatable board fields provided."
      );
    }

    const result = await withRequestAuth(
      req,
      { requireActive: true },
      async (db, user) => {
        let boardId: string;
        let currentStatus: string | null = null;
        try {
          const { board } = await requireBoardRole(
            db,
            slug,
            user.userId,
            ["owner"],
            true
          );
          boardId = board.id;
          currentStatus = board.status;
        } catch (err) {
          if (!(err instanceof ApiError) || err.status !== 403) {
            throw err;
          }
          // Only a plain role 403 may fall back; never a suspension.
          if (isSuspensionError(err) && !user.isSuperAdmin) {
            throw err;
          }
          const bRes = await db.query<{
            id: string;
            status: string;
            workspace_id: string | null;
          }>(
            `SELECT id, status, workspace_id FROM public.boards WHERE slug = $1 LIMIT 1`,
            [slug]
          );
          const bRow = bRes.rows[0];
          if (!bRow || !bRow.workspace_id) {
            throw err;
          }
          if (bRow.status === "suspended" && !user.isSuperAdmin) {
            throw suspendedError();
          }
          let policyCtx: Awaited<ReturnType<typeof loadWorkspacePolicyContext>>;
          try {
            policyCtx = await loadWorkspacePolicyContext(db, {
              userId: user.userId,
              workspaceId: bRow.workspace_id,
              boardId: bRow.id,
              accountStatus: user.account.status,
            });
          } catch (wsErr) {
            // A workspace hidden by RLS means no access: keep the original 403.
            if (wsErr instanceof ApiError && wsErr.status === 404) throw err;
            throw wsErr;
          }
          const { user: policyUser, workspaceStatus } = policyCtx;
          requirePolicy(policyUser, "board.manage_settings", {
            workspaceId: bRow.workspace_id,
            workspaceStatus,
            boardId: bRow.id,
          });
          boardId = bRow.id;
          currentStatus = bRow.status;
        }
        // Any change to a suspended board (archive, reactivate, settings) is
        // Super Admin only. Covers the two-step archived-then-active path.
        if (currentStatus === "suspended" && !user.isSuperAdmin) {
          throw suspendedError();
        }
        await assertBoardChangeAllowed(user.isSuperAdmin, boardId);
        const board = { id: boardId };

        const setClauses: string[] = [];
        const params: unknown[] = [board.id];
        const changedFields: string[] = [];

        const pushUpdate = (column: string, value: unknown, name: string) => {
          params.push(value);
          setClauses.push(`${column} = $${params.length}`);
          changedFields.push(name);
        };

        if (body.title !== undefined) {
          pushUpdate("title", body.title, "title");
        }
        if (body.tagline !== undefined) {
          pushUpdate("tagline", body.tagline, "tagline");
        }
        if (body.storyNoun !== undefined) {
          pushUpdate("story_noun", body.storyNoun, "storyNoun");
        }
        if (body.templateKey !== undefined) {
          pushUpdate("template_key", body.templateKey, "templateKey");
        }
        if (body.visibility !== undefined) {
          pushUpdate("visibility", body.visibility, "visibility");
        }
        if (body.status !== undefined) {
          pushUpdate("status", body.status, "status");
        }
        if (body.allowIndexing !== undefined) {
          pushUpdate("allow_indexing", body.allowIndexing, "allowIndexing");
        }
        if (body.mapActiveLabel !== undefined) {
          pushUpdate("map_active_label", body.mapActiveLabel, "mapActiveLabel");
        }
        if (body.mapInactiveLabel !== undefined) {
          pushUpdate(
            "map_inactive_label",
            body.mapInactiveLabel,
            "mapInactiveLabel"
          );
        }
        if (body.contactEmail !== undefined) {
          const cleanEmail =
            body.contactEmail === null || body.contactEmail === ""
              ? null
              : body.contactEmail;
          pushUpdate("contact_email", cleanEmail, "contactEmail");
        }

        let updatedBoard: BoardRow;
        if (setClauses.length > 0) {
          const updateRes = await db.query<BoardRow>(
            `UPDATE public.boards
             SET ${setClauses.join(", ")}
             WHERE id = $1
             RETURNING id, slug, title, tagline, story_noun, template_key,
                       visibility, status, allow_indexing, map_active_label,
                       map_inactive_label, contact_email, created_at, updated_at`,
            params
          );
          if (!updateRes.rows[0]) {
            throw new ApiError(404, "NOT_FOUND", "Board not found.");
          }
          updatedBoard = updateRes.rows[0];
        } else {
          const selectRes = await db.query<BoardRow>(
            `SELECT id, slug, title, tagline, story_noun, template_key,
                    visibility, status, allow_indexing, map_active_label,
                    map_inactive_label, contact_email, created_at, updated_at
             FROM public.boards
             WHERE id = $1`,
            [board.id]
          );
          if (!selectRes.rows[0]) {
            throw new ApiError(404, "NOT_FOUND", "Board not found.");
          }
          updatedBoard = selectRes.rows[0];
        }

        let rolesRows: RoleRow[];
        if (body.roles !== undefined) {
          const incomingSlugs = body.roles.map((role) =>
            (role.slug ?? role.id ?? "").trim()
          );
          const orphanedRolesRes = await db.query<{ role_slug: string }>(
            `SELECT DISTINCT role_slug
             FROM public.stories
             WHERE board_id = $1
               AND NOT (role_slug = ANY($2::text[]))
             ORDER BY role_slug ASC
             LIMIT 1`,
            [board.id, incomingSlugs]
          );
          if (orphanedRolesRes.rows[0]) {
            const removedSlug = orphanedRolesRes.rows[0].role_slug;
            throw new ApiError(
              400,
              "BAD_REQUEST",
              `Cannot remove role '${removedSlug}' because existing stories use it.`,
              { roleSlug: removedSlug }
            );
          }

          changedFields.push("roles");
          await db.query(
            `DELETE FROM public.board_roles WHERE board_id = $1`,
            [board.id]
          );
          rolesRows = [];
          for (let i = 0; i < body.roles.length; i++) {
            const role = body.roles[i];
            const roleSlug = (role.slug ?? role.id ?? "").trim();
            const plural = role.plural?.trim() || `${role.label}s`.slice(0, 36);
            const formLabel =
              role.formLabel === undefined || role.formLabel === null
                ? null
                : role.formLabel.trim() || null;
            const tone = role.tone ?? i % 4;
            const roleRes = await db.query<RoleRow>(
              `INSERT INTO public.board_roles (
                 board_id, slug, label, plural, form_label, icon, tone, sort_order
               )
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
               RETURNING slug, label, plural, form_label, icon, tone, sort_order`,
              [
                board.id,
                roleSlug,
                role.label,
                plural,
                formLabel,
                role.icon || "✦",
                tone,
                i,
              ]
            );
            if (roleRes.rows[0]) {
              rolesRows.push(roleRes.rows[0]);
            }
          }
        } else {
          const rolesRes = await db.query<RoleRow>(
            `SELECT slug, label, plural, form_label, icon, tone, sort_order
             FROM public.board_roles
             WHERE board_id = $1
             ORDER BY sort_order ASC, label ASC`,
            [board.id]
          );
          rolesRows = rolesRes.rows;
        }

        await db.query(
          `INSERT INTO public.audit_log (board_id, actor_id, action, target_id, meta)
           VALUES ($1, $2, 'board.updated', $1, $3::jsonb)`,
          [board.id, user.userId, JSON.stringify({ fields: changedFields })]
        );

        return {
          id: updatedBoard.id,
          slug: updatedBoard.slug,
          title: updatedBoard.title,
          tagline: updatedBoard.tagline,
          storyNoun: updatedBoard.story_noun,
          template: updatedBoard.template_key,
          visibility: updatedBoard.visibility,
          status: updatedBoard.status,
          allowIndexing: Boolean(updatedBoard.allow_indexing),
          mapActiveLabel: updatedBoard.map_active_label,
          mapInactiveLabel: updatedBoard.map_inactive_label,
          contactEmail: updatedBoard.contact_email,
          createdAt: updatedBoard.created_at,
          updatedAt: updatedBoard.updated_at,
          roles: rolesRows.map((r) => ({
            id: r.slug,
            slug: r.slug,
            label: r.label,
            plural: r.plural,
            ...(r.form_label ? { formLabel: r.form_label } : {}),
            icon: r.icon,
            tone: Number(r.tone ?? 0),
          })),
        };
      }
    );

    if (body.visibility !== undefined || result.visibility === "public") {
      await purgeBoardCache(result.id, { req, source: "boards-patch" });
    }

    return json({ board: result }, 200);
  } catch (err) {
    return errorResponse(err);
  }
}
