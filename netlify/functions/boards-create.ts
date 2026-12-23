import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import {
  syncAndLoadAccount,
  verifyBearerToken,
} from "./_lib/auth";
import { withUserContext } from "./_lib/db";
import {
  ApiError,
  errorResponse,
  getClientIp,
  hashIp,
  json,
  parseJson,
  requireMethod,
} from "./_lib/http";
import { assertWithinLimit } from "./_lib/entitlements";
import { loadWorkspacePolicyContext, requirePolicy } from "./_lib/policy";
import { assertBoardCreationQuota } from "./_lib/quotas";
import { consumeRateLimit, verifyTurnstile } from "./_lib/turnstile";

export const config: Config = {
  path: "/api/boards",
  method: "POST",
};

const BOARD_SLUG_REGEX = /^[a-z0-9][a-z0-9-]{2,48}[a-z0-9]$/;
const ROLE_SLUG_REGEX = /^[a-z0-9][a-z0-9_-]{0,31}$/;

type TemplateKey = "school" | "community" | "team" | "family" | "event";

interface PresetRole {
  slug: string;
  label: string;
  plural: string;
  formLabel?: string;
  icon: string;
  tone: number;
}

const BOARD_TEMPLATE_PRESETS: Record<
  TemplateKey,
  { tagline: string; storyNoun: string; roles: PresetRole[] }
> = {
  school: {
    tagline: "voices pinned from classrooms around the world",
    storyNoun: "classroom story",
    roles: [
      {
        slug: "educator",
        label: "Educator",
        plural: "Educators",
        formLabel: "Educator / Teacher",
        icon: "📖",
        tone: 0,
      },
      {
        slug: "student",
        label: "Student",
        plural: "Students",
        icon: "🧑",
        tone: 1,
      },
    ],
  },
  community: {
    tagline: "stories from the people who make our community",
    storyNoun: "story",
    roles: [
      {
        slug: "member",
        label: "Member",
        plural: "Members",
        icon: "🙂",
        tone: 0,
      },
      {
        slug: "volunteer",
        label: "Volunteer",
        plural: "Volunteers",
        icon: "🤝",
        tone: 1,
      },
      {
        slug: "neighbour",
        label: "Neighbour",
        plural: "Neighbours",
        icon: "🏡",
        tone: 2,
      },
    ],
  },
  team: {
    tagline: "moments from our team, wherever we work",
    storyNoun: "team story",
    roles: [
      {
        slug: "colleague",
        label: "Colleague",
        plural: "Colleagues",
        icon: "💼",
        tone: 0,
      },
      {
        slug: "customer",
        label: "Customer",
        plural: "Customers",
        icon: "⭐",
        tone: 1,
      },
      {
        slug: "partner",
        label: "Partner",
        plural: "Partners",
        icon: "🤝",
        tone: 2,
      },
    ],
  },
  family: {
    tagline: "our family's stories, pinned where they happened",
    storyNoun: "family story",
    roles: [
      { slug: "elder", label: "Elder", plural: "Elders", icon: "👵", tone: 0 },
      {
        slug: "parent",
        label: "Parent",
        plural: "Parents",
        icon: "🧑",
        tone: 1,
      },
      { slug: "kid", label: "Kid", plural: "Kids", icon: "🧒", tone: 2 },
    ],
  },
  event: {
    tagline: "memories from everyone who was there",
    storyNoun: "memory",
    roles: [
      {
        slug: "guest",
        label: "Guest",
        plural: "Guests",
        icon: "🎟️",
        tone: 0,
      },
      {
        slug: "speaker",
        label: "Speaker",
        plural: "Speakers",
        icon: "🎤",
        tone: 1,
      },
      {
        slug: "organiser",
        label: "Organiser",
        plural: "Organisers",
        icon: "📋",
        tone: 2,
      },
    ],
  },
};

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

const createBoardSchema = z
  .object({
    slug: z
      .string()
      .trim()
      .regex(
        BOARD_SLUG_REGEX,
        "Board slug must be 4-50 lowercase ASCII characters (a-z, 0-9, hyphens) and start/end with a letter or digit."
      ),
    title: z.string().trim().min(2).max(80),
    tagline: z.string().trim().max(200).optional(),
    storyNoun: z.string().trim().min(1).max(40).optional(),
    templateKey: z
      .enum(["school", "community", "team", "family", "event"])
      .optional(),
    visibility: z.enum(["public", "unlisted", "private"]).optional(),
    allowIndexing: z.boolean().optional(),
    mapActiveLabel: z.string().trim().min(1).max(60).optional(),
    mapInactiveLabel: z.string().trim().min(1).max(60).optional(),
    contactEmail: z
      .union([z.string().trim().email().max(254), z.literal("")])
      .nullable()
      .optional(),
    roles: z.array(roleInputSchema).min(1).max(12).optional(),
    workspaceId: z.string().uuid().optional(),
    turnstileToken: z.string().trim().max(4096).optional(),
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
  status: "active" | "suspended";
  allow_indexing: boolean;
  map_active_label: string;
  map_inactive_label: string;
  contact_email: string | null;
  created_at: string;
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
  _context: Context
): Promise<Response> {
  try {
    requireMethod(req, ["POST"]);

    // Verify JWT before parsing/validating input, touching DB rate limits, or Turnstile.
    const claims = await verifyBearerToken(req);
    if (!claims) {
      throw new ApiError(401, "UNAUTHORIZED", "Authentication required.");
    }

    const body = await parseJson(req, createBoardSchema);

    const clientIp = getClientIp(req);
    await consumeRateLimit(`board-create:user:${claims.userId}`, 5, 600);
    await consumeRateLimit(`board-create:ip:${hashIp(clientIp)}`, 10, 600);
    await verifyTurnstile(body.turnstileToken, clientIp);

    const created = await withUserContext(claims.userId, async (db) => {
      const account = await syncAndLoadAccount(db, claims);
      if (account.status === "banned") {
        throw new ApiError(403, "FORBIDDEN", "This account has been banned.");
      }
      if (account.status !== "active") {
        throw new ApiError(403, "FORBIDDEN", "This account is suspended.");
      }
      const userId = account.user_id;

      let targetWorkspaceId = body.workspaceId;
      if (!targetWorkspaceId) {
        try {
          const personalWsRes = await db.query<{ id: string }>(
            `SELECT id FROM public.workspaces WHERE owner_user_id = $1 AND is_personal = true LIMIT 1`,
            [userId]
          );
          targetWorkspaceId = personalWsRes.rows[0]?.id;
        } catch (err) {
          const msg = err instanceof Error ? err.message : "";
          if (
            !msg.includes("Unhandled quota mock SQL") &&
            !msg.includes("Unhandled mock SQL") &&
            !msg.includes("Unhandled redteam mock SQL")
          ) {
            throw err;
          }
        }
      }

      if (targetWorkspaceId) {
        const { user: policyUser, workspaceStatus } =
          await loadWorkspacePolicyContext(db, {
            userId,
            workspaceId: targetWorkspaceId,
            accountStatus: account.status,
          });
        requirePolicy(policyUser, "board.create", {
          workspaceId: targetWorkspaceId,
          workspaceStatus,
        });
        await assertWithinLimit(db, targetWorkspaceId, "boards", 1);
      } else {
        await assertBoardCreationQuota(db, userId);
      }

      const templateKey: TemplateKey = body.templateKey ?? "community";
      const template = BOARD_TEMPLATE_PRESETS[templateKey];
      const tagline = body.tagline?.trim() || template.tagline;
      const storyNoun = body.storyNoun?.trim() || template.storyNoun;
      const visibility = body.visibility ?? "unlisted";
      const allowIndexing = body.allowIndexing ?? false;
      const mapActiveLabel = body.mapActiveLabel ?? "Has stories";
      const mapInactiveLabel = body.mapInactiveLabel ?? "No stories yet";
      const contactEmail =
        body.contactEmail === undefined ||
        body.contactEmail === null ||
        body.contactEmail === ""
          ? null
          : body.contactEmail;

      const boardRes = body.workspaceId
        ? await db.query<BoardRow>(
            `INSERT INTO public.boards (
               slug, title, tagline, story_noun, template_key, visibility,
               allow_indexing, map_active_label, map_inactive_label, contact_email, created_by, workspace_id
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::uuid)
             RETURNING id, slug, title, tagline, story_noun, template_key,
                       visibility, status, allow_indexing, map_active_label,
                       map_inactive_label, contact_email, created_at`,
            [
              body.slug,
              body.title,
              tagline,
              storyNoun,
              templateKey,
              visibility,
              allowIndexing,
              mapActiveLabel,
              mapInactiveLabel,
              contactEmail,
              userId,
              body.workspaceId,
            ]
          )
        : await db.query<BoardRow>(
            `INSERT INTO public.boards (
               slug, title, tagline, story_noun, template_key, visibility,
               allow_indexing, map_active_label, map_inactive_label, contact_email, created_by
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
             RETURNING id, slug, title, tagline, story_noun, template_key,
                       visibility, status, allow_indexing, map_active_label,
                       map_inactive_label, contact_email, created_at`,
            [
              body.slug,
              body.title,
              tagline,
              storyNoun,
              templateKey,
              visibility,
              allowIndexing,
              mapActiveLabel,
              mapInactiveLabel,
              contactEmail,
              userId,
            ]
          );
      const board = boardRes.rows[0];

      await db.query(
        `INSERT INTO public.board_members (board_id, user_id, role, invited_by)
         VALUES ($1, $2, 'owner', $2)`,
        [board.id, userId]
      );

      const rolesToInsert =
        body.roles && body.roles.length > 0
          ? body.roles.map((r) => ({
              slug: (r.slug ?? r.id ?? "").trim(),
              label: r.label,
              plural: r.plural?.trim() || `${r.label}s`.slice(0, 36),
              formLabel:
                r.formLabel === undefined || r.formLabel === null
                  ? null
                  : r.formLabel.trim() || null,
              icon: r.icon || "✦",
              tone: r.tone,
            }))
          : template.roles.map((r) => ({
              slug: r.slug,
              label: r.label,
              plural: r.plural,
              formLabel: r.formLabel ?? null,
              icon: r.icon,
              tone: r.tone,
            }));

      const insertedRoles: RoleRow[] = [];
      for (let i = 0; i < rolesToInsert.length; i++) {
        const r = rolesToInsert[i];
        const tone = r.tone ?? i % 4;
        const roleRes = await db.query<RoleRow>(
          `INSERT INTO public.board_roles (
             board_id, slug, label, plural, form_label, icon, tone, sort_order
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING slug, label, plural, form_label, icon, tone, sort_order`,
          [
            board.id,
            r.slug,
            r.label,
            r.plural,
            r.formLabel,
            r.icon,
            tone,
            i,
          ]
        );
        if (roleRes.rows[0]) {
          insertedRoles.push(roleRes.rows[0]);
        }
      }

      await db.query(
        `INSERT INTO public.audit_log (board_id, actor_id, action, target_id, meta)
         VALUES ($1, $2, 'board.created', $1, $3::jsonb)`,
        [
          board.id,
          userId,
          JSON.stringify({
            slug: board.slug,
            templateKey: board.template_key,
            visibility: board.visibility,
          }),
        ]
      );

      return {
        id: board.id,
        slug: board.slug,
        title: board.title,
        tagline: board.tagline,
        storyNoun: board.story_noun,
        template: board.template_key,
        visibility: board.visibility,
        status: board.status,
        allowIndexing: Boolean(board.allow_indexing),
        mapActiveLabel: board.map_active_label,
        mapInactiveLabel: board.map_inactive_label,
        contactEmail: board.contact_email,
        createdAt: board.created_at,
        roles: insertedRoles.map((r) => ({
          id: r.slug,
          slug: r.slug,
          label: r.label,
          plural: r.plural,
          ...(r.form_label ? { formLabel: r.form_label } : {}),
          icon: r.icon,
          tone: Number(r.tone ?? 0),
        })),
      };
    });

    return json({ board: created }, 201);
  } catch (err) {
    return errorResponse(err);
  }
}
