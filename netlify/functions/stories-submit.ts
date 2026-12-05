import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import {
  isSuperAdminEmail,
  syncAndLoadAccount,
  verifyBearerToken,
  type AccountStatus,
  type AuthUser,
} from "./_lib/auth";
import { withUserContext } from "./_lib/db";
import {
  ApiError,
  errorResponse,
  extractRouteParams,
  getClientIp,
  hashIp,
  json,
  parseJson,
  requireMethod,
  sha256Hex,
} from "./_lib/http";
import {
  assertStoryQuota,
  checkAndRecord80PercentAlerts,
} from "./_lib/quotas";
import { enforceRateLimit, verifyTurnstile } from "./_lib/turnstile";

export const config: Config = {
  path: "/api/boards/:slug/stories",
  method: "POST",
};

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const YOUTUBE_ID_REGEX = /^[\w-]{11}$/;
const ALLOWED_REGIONS = [
  "Americas",
  "Africa",
  "Asia",
  "Europe",
  "Oceania",
] as const;
const ALLOWED_SHAPES = [
  "shape-sticky",
  "shape-polaroid",
  "shape-torn",
  "shape-ticket",
  "shape-postcard",
  "shape-tag",
  "shape-rounded",
  "shape-notebook",
  "shape-circle",
  "shape-arch",
] as const;
const ALLOWED_TAPES = ["t0", "t1", "t2", "t3"] as const;

function optionalNullableTrimmed(maxLen: number) {
  return z
    .string()
    .trim()
    .max(maxLen)
    .nullable()
    .optional()
    .transform((v) => (v === undefined || v === null || v === "" ? null : v));
}

const consentSchema = z
  .object({
    shareStory: z.literal(true),
    shareName: z.literal(true),
    shareMedia: z.literal(true),
    reviewedWording: z.literal(true),
    noPrivateDetails: z.literal(true),
    isMinor: z.boolean().optional().default(false),
    guardianConfirmed: z.boolean().optional().default(false),
    subjectName: optionalNullableTrimmed(120),
    contactEmail: z
      .union([z.string().trim().email().max(254), z.literal("")])
      .nullable()
      .optional()
      .transform((v) =>
        v === undefined || v === null || v === "" ? null : v
      ),
    consentVersion: z.string().trim().min(1).max(32).optional().default("v1"),
  })
  .superRefine((c, ctx) => {
    if (c.isMinor && !c.guardianConfirmed) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["guardianConfirmed"],
        message:
          "Guardian confirmation is required when the story subject is a minor.",
      });
    }
  });

const submitStorySchema = z
  .object({
    roleSlug: z.string().trim().min(1).max(32).optional(),
    role: z.string().trim().min(1).max(32).optional(),
    quote: z.string().trim().min(1).max(240),
    teaser: optionalNullableTrimmed(1000),
    fullStory: optionalNullableTrimmed(10000),
    byline: z.string().trim().min(1).max(120),
    placeName: z.string().trim().min(1).max(120),
    countryName: optionalNullableTrimmed(120),
    countryIso: optionalNullableTrimmed(16),
    region: z.enum(ALLOWED_REGIONS),
    lat: z.number().min(-90).max(90).nullable().optional(),
    lng: z.number().min(-180).max(180).nullable().optional(),
    mediaId: z
      .string()
      .trim()
      .regex(UUID_REGEX, "Invalid mediaId UUID.")
      .nullable()
      .optional(),
    externalImg: z
      .string()
      .trim()
      .max(2048)
      .nullable()
      .optional()
      .transform((v) =>
        v === undefined || v === null || v === "" ? null : v
      ),
    photoCaption: optionalNullableTrimmed(240),
    youtubeId: z
      .string()
      .trim()
      .nullable()
      .optional()
      .transform((v) =>
        v === undefined || v === null || v === "" ? null : v
      ),
    cardShape: z.enum(ALLOWED_SHAPES).optional().default("shape-notebook"),
    cardTape: z.enum(ALLOWED_TAPES).optional().default("t0"),
    cardWidth: z.number().int().min(180).max(320).optional().default(240),
    status: z.enum(["draft", "pending_review", "published"]).optional(),
    inviteToken: z.string().trim().min(1).max(512).optional(),
    turnstileToken: z.string().trim().max(4096).optional(),
    consent: consentSchema,
  })
  .superRefine((data, ctx) => {
    const resolvedRole = (data.roleSlug ?? data.role ?? "").trim();
    if (!resolvedRole) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["roleSlug"],
        message: "roleSlug is required.",
      });
    }
    if (data.externalImg) {
      try {
        const parsed = new URL(data.externalImg);
        if (parsed.protocol !== "https:") {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["externalImg"],
            message: "externalImg must use https:.",
          });
        }
      } catch {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["externalImg"],
          message: "externalImg must be a valid https URL.",
        });
      }
    }
    if (data.youtubeId && !YOUTUBE_ID_REGEX.test(data.youtubeId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["youtubeId"],
        message: "youtubeId must be an 11-character YouTube video ID.",
      });
    }
  });

interface BoardRow extends Record<string, unknown> {
  id: string;
  slug: string;
  status: "active" | "suspended";
  created_by: string;
  owner_status: AccountStatus;
}

interface StoryRow extends Record<string, unknown> {
  id: string;
  board_id: string;
  role_slug: string;
  status: string;
  quote: string;
  teaser: string | null;
  full_story: string | null;
  byline: string;
  place_name: string;
  country_name: string | null;
  country_iso: string | null;
  region: string;
  lat: number | null;
  lng: number | null;
  media_id: string | null;
  external_img: string | null;
  photo_caption: string | null;
  youtube_id: string | null;
  card_shape: string;
  card_tape: string;
  card_width: number;
  invite_link_id: string | null;
  created_by: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  published_at: string | null;
  created_at: string;
}

export default async function handler(
  req: Request,
  context: Context
): Promise<Response> {
  try {
    requireMethod(req, ["POST"]);
    const { slug } = extractRouteParams(
      req,
      context,
      /^\/api\/boards\/([^/]+)\/stories\/?$/,
      ["slug"]
    );
    const body = await parseJson(req, submitStorySchema);
    const roleSlug = (body.roleSlug ?? body.role ?? "").trim();
    const clientIp = getClientIp(req);

    // Always verify Bearer JWT before opening a DB transaction.
    const claims = await verifyBearerToken(req);

    if (!claims && !body.inviteToken) {
      throw new ApiError(
        401,
        "UNAUTHORIZED",
        "Authentication or a valid invite token is required."
      );
    }

    let turnstileChecked = false;
    if (!claims && body.inviteToken) {
      enforceRateLimit(`story-submit:${slug}:${hashIp(clientIp)}`, 10, 600);
      await verifyTurnstile(body.turnstileToken, clientIp);
      turnstileChecked = true;
    }

    const createdStory = await withUserContext(claims?.userId ?? null, async (db) => {
      let user: AuthUser | null = null;
      if (claims) {
        const account = await syncAndLoadAccount(db, claims);
        if (account.status === "banned") {
          throw new ApiError(403, "FORBIDDEN", "This account has been banned.");
        }
        user = {
          userId: account.user_id,
          email: account.email,
          displayName: account.display_name,
          account,
          isSuperAdmin: isSuperAdminEmail(account.email),
          isBanned: false,
        };
      }
      const boardRes = await db.query<BoardRow>(
        `SELECT b.id, b.slug, b.status, b.created_by, a.status AS owner_status
         FROM public.boards b
         JOIN public.accounts a ON a.user_id = b.created_by
         WHERE b.slug = $1`,
        [slug]
      );
      const board = boardRes.rows[0];
      if (!board) {
        throw new ApiError(404, "NOT_FOUND", "Board not found.");
      }

      if (board.status === "suspended" || board.owner_status === "banned") {
        throw new ApiError(
          403,
          "FORBIDDEN",
          "This board is currently suspended.",
          { reason: "BOARD_SUSPENDED" }
        );
      }

      let isMember = false;
      if (user) {
        const memberRes = await db.query<{ role: string }>(
          `SELECT role
           FROM public.board_members
           WHERE board_id = $1 AND user_id = $2`,
          [board.id, user.userId]
        );
        if (memberRes.rows.length > 0) {
          if (user.account.status !== "active") {
            throw new ApiError(403, "FORBIDDEN", "This account is suspended.");
          }
          isMember = true;
        }
      }

      let inviteLinkId: string | null = null;
      let finalStatus: "draft" | "pending_review" | "published";

      if (isMember) {
        finalStatus = body.status ?? "published";
      } else {
        if (!body.inviteToken) {
          if (!user) {
            throw new ApiError(
              401,
              "UNAUTHORIZED",
              "Authentication or a valid invite token is required."
            );
          }
          throw new ApiError(
            403,
            "FORBIDDEN",
            "You do not have permission to submit stories to this board."
          );
        }

        if (!turnstileChecked) {
          enforceRateLimit(`story-submit:${slug}:${hashIp(clientIp)}`, 10, 600);
          await verifyTurnstile(body.turnstileToken, clientIp);
          turnstileChecked = true;
        }

        const tokenHash = sha256Hex(body.inviteToken);
        const inviteRes = await db.query<{ id: string }>(
          `UPDATE public.invite_links
           SET submission_count = submission_count + 1
           WHERE board_id = $1
             AND token_hash = $2
             AND is_active = true
             AND (expires_at IS NULL OR expires_at > now())
             AND (max_submissions IS NULL OR submission_count < max_submissions)
           RETURNING id`,
          [board.id, tokenHash]
        );
        const invite = inviteRes.rows[0];
        if (!invite) {
          throw new ApiError(
            403,
            "FORBIDDEN",
            "Invite link is invalid, expired, or has reached its submission limit."
          );
        }

        inviteLinkId = invite.id;
        finalStatus = "pending_review";
      }

      const roleRes = await db.query<{ slug: string }>(
        `SELECT slug
         FROM public.board_roles
         WHERE board_id = $1 AND slug = $2
         LIMIT 1`,
        [board.id, roleSlug]
      );
      if (roleRes.rows.length === 0) {
        throw new ApiError(
          400,
          "BAD_REQUEST",
          `Role "${roleSlug}" does not exist on this board.`
        );
      }

      const mediaId = body.mediaId ?? null;
      if (mediaId) {
        const mediaRes = await db.query<{ id: string }>(
          `SELECT id
           FROM public.story_media
           WHERE id = $1 AND board_id = $2 AND status = 'ready'
           FOR UPDATE`,
          [mediaId, board.id]
        );
        if (mediaRes.rows.length === 0) {
          throw new ApiError(
            400,
            "BAD_REQUEST",
            "Uploaded media not found or not finalized for this board."
          );
        }

        const reuseRes = await db.query<{ id: string }>(
          `SELECT id
           FROM public.stories
           WHERE media_id = $1
           LIMIT 1`,
          [mediaId]
        );
        if (reuseRes.rows.length > 0) {
          throw new ApiError(
            409,
            "CONFLICT",
            "This uploaded media is already attached to another story."
          );
        }
      }

      await assertStoryQuota(db, board.id);

      const nowIso = new Date().toISOString();
      const reviewedBy =
        isMember && finalStatus === "published" ? user!.userId : null;
      const reviewedAt =
        isMember && finalStatus === "published" ? nowIso : null;
      const publishedAt = finalStatus === "published" ? nowIso : null;

      const storyRes = await db.query<StoryRow>(
        `INSERT INTO public.stories (
           board_id, role_slug, status, quote, teaser, full_story, byline,
           place_name, country_name, country_iso, region, lat, lng,
           media_id, external_img, photo_caption, youtube_id,
           card_shape, card_tape, card_width,
           invite_link_id, created_by, reviewed_by, reviewed_at, published_at
         )
         VALUES (
           $1, $2, $3::public.story_status, $4, $5, $6, $7,
           $8, $9, $10, $11, $12, $13,
           $14, $15, $16, $17,
           $18, $19, $20,
           $21, $22, $23, $24, $25
         )
         RETURNING id, board_id, role_slug, status, quote, teaser, full_story, byline,
                   place_name, country_name, country_iso, region, lat, lng,
                   media_id, external_img, photo_caption, youtube_id,
                   card_shape, card_tape, card_width, invite_link_id,
                   created_by, reviewed_by, reviewed_at, published_at, created_at`,
        [
          board.id,
          roleSlug,
          finalStatus,
          body.quote,
          body.teaser,
          body.fullStory,
          body.byline,
          body.placeName,
          body.countryName,
          body.countryIso,
          body.region,
          body.lat ?? null,
          body.lng ?? null,
          mediaId,
          body.externalImg,
          body.photoCaption,
          body.youtubeId,
          body.cardShape,
          body.cardTape,
          body.cardWidth,
          inviteLinkId,
          user?.userId ?? null,
          reviewedBy,
          reviewedAt,
          publishedAt,
        ]
      );
      const story = storyRes.rows[0];

      const ipHash = hashIp(clientIp);
      const checklistPayload = {
        shareStory: body.consent.shareStory,
        shareName: body.consent.shareName,
        shareMedia: body.consent.shareMedia,
        reviewedWording: body.consent.reviewedWording,
        noPrivateDetails: body.consent.noPrivateDetails,
      };

      await db.query(
        `INSERT INTO public.consent_records (
           story_id, board_id, subject_name, contact_email, is_minor,
           guardian_confirmed, checklist, consent_version, ip_hash, recorded_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)`,
        [
          story.id,
          board.id,
          body.consent.subjectName,
          body.consent.contactEmail,
          body.consent.isMinor,
          body.consent.guardianConfirmed,
          JSON.stringify(checklistPayload),
          body.consent.consentVersion,
          ipHash,
          user?.userId ?? null,
        ]
      );

      await db.query(
        `UPDATE public.boards
         SET story_count = story_count + 1
         WHERE id = $1`,
        [board.id]
      );

      await checkAndRecord80PercentAlerts(db, board.id);

      await db.query(
        `INSERT INTO public.audit_log (board_id, actor_id, action, target_id, meta)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [
          board.id,
          user?.userId ?? null,
          inviteLinkId ? "story.submitted_via_invite" : "story.created",
          story.id,
          JSON.stringify({
            status: story.status,
            roleSlug: story.role_slug,
            inviteLinkId,
          }),
        ]
      );

      return {
        id: story.id,
        boardId: story.board_id,
        roleSlug: story.role_slug,
        status: story.status,
        quote: story.quote,
        teaser: story.teaser,
        fullStory: story.full_story,
        byline: story.byline,
        placeName: story.place_name,
        countryName: story.country_name,
        countryIso: story.country_iso,
        region: story.region,
        lat: story.lat,
        lng: story.lng,
        mediaId: story.media_id,
        externalImg: story.external_img,
        photoCaption: story.photo_caption,
        youtubeId: story.youtube_id,
        cardShape: story.card_shape,
        cardTape: story.card_tape,
        cardWidth: Number(story.card_width ?? 240),
        inviteLinkId: story.invite_link_id,
        publishedAt: story.published_at,
        createdAt: story.created_at,
      };
    });

    return json({ story: createdStory }, 201);
  } catch (err) {
    return errorResponse(err);
  }
}
