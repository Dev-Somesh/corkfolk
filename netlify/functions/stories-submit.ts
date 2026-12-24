import { filterRecipientsByPref } from "./_lib/notify-prefs";
import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import {
  isSuperAdminUser,
  syncAndLoadAccount,
  verifyBearerToken,
  type AccountStatus,
  type AuthUser,
  assertBoardNotSuspended,
  boardRoleRank,
  loadBoardAccess,
} from "./_lib/auth";
import { assertTermsAccepted } from "./_lib/terms";
import { withServiceContext, withUserContext, type DbClient } from "./_lib/db";
import {
  ApiError,
  errorResponse,
  extractRouteParams,
  getClientIp,
  hashIp,
  json,
  parseJson,
  parseRawJson,
  requireMethod,
  sha256Hex,
} from "./_lib/http";
import {
  assertStoryQuota,
  checkAndRecord80PercentAlerts,
} from "./_lib/quotas";
import { consumeRateLimit, verifyTurnstile } from "./_lib/turnstile";
import {
  getAppBaseUrl,
  sendNewStoryForReviewEmail,
  sendStorySubmittedEmail,
} from "./_lib/email";

async function notifyStorySubmitted(args: {
  boardId: string;
  slug: string;
  byline: string;
  quote: string;
  status: string;
  contributorEmail: string | null;
}) {
  if (args.status !== "pending_review") return;
  try {
    const info = await withServiceContext(async (db) => {
      const boardRes = await db.query<{ title: string }>(
        `SELECT title FROM public.boards WHERE id = $1 LIMIT 1`,
        [args.boardId]
      );
      const boardTitle = boardRes.rows[0]?.title || args.slug;

      const adminsRes = await db.query<{ email: string }>(
        `SELECT DISTINCT a.email
         FROM public.board_members bm
         JOIN public.accounts a ON a.user_id = bm.user_id
         WHERE bm.board_id = $1 AND bm.role IN ('owner', 'editor') AND a.email IS NOT NULL`,
        [args.boardId]
      );
      return {
        boardTitle,
        adminEmails: adminsRes.rows.map((r) => r.email.trim()).filter(Boolean),
      };
    });

    const base = getAppBaseUrl();
    const boardUrl = `${base}/b/${encodeURIComponent(args.slug)}`;
    const adminUrl = `${base}/b/${encodeURIComponent(args.slug)}/admin`;

    const contrib = args.contributorEmail?.trim() || "";
    if (contrib) {
      await sendStorySubmittedEmail({
        to: contrib,
        byline: args.byline,
        boardTitle: info.boardTitle,
        boardUrl,
      }).catch(() => {});
    }

    const seen = new Set<string>(contrib ? [contrib.toLowerCase()] : []);
    const reviewers = await filterRecipientsByPref(info.adminEmails, "story_review");
    for (const email of reviewers) {
      const key = email.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      await sendNewStoryForReviewEmail({
        to: email,
        byline: args.byline,
        boardTitle: info.boardTitle,
        quote: args.quote,
        adminUrl,
      }).catch(() => {});
    }
  } catch {
    /* best-effort email notifications; never fail story submission */
  }
}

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
    guardianName: optionalNullableTrimmed(120),
    guardianRelationship: optionalNullableTrimmed(60),
    guardianMethod: optionalNullableTrimmed(32),
    peopleNamed: optionalNullableTrimmed(200),
    personConsentStatus: z.enum(["yes", "no", "not_sure"]),
    consentMethod: optionalNullableTrimmed(32),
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
    if (c.personConsentStatus !== "yes") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["personConsentStatus"],
        message:
          "Everyone named or pictured must agree before this story can be sent for review.",
      });
    }
    if (c.isMinor) {
      if (!c.guardianConfirmed) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["guardianConfirmed"],
          message:
            "Guardian confirmation is required when the story subject is a minor.",
        });
      }
      if (!c.guardianName) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["guardianName"],
          message:
            "Parent or guardian name is required when the story subject is a minor.",
        });
      }
      if (!c.guardianRelationship) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["guardianRelationship"],
          message:
            "Parent or guardian relationship is required when the story subject is a minor.",
        });
      }
      if (!c.guardianMethod) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["guardianMethod"],
          message:
            "How the guardian agreed is required when the story subject is a minor.",
        });
      }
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
  status: "active" | "suspended" | "archived";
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

type SubmitStoryBody = z.output<typeof submitStorySchema>;

async function insertStoryWithConsent(
  db: DbClient,
  args: {
    boardId: string;
    roleSlug: string;
    finalStatus: "draft" | "pending_review" | "published";
    body: SubmitStoryBody;
    inviteLinkId: string | null;
    actorUserId: string | null;
    isMember: boolean;
    clientIp: string;
  }
) {
  const {
    boardId,
    roleSlug,
    finalStatus,
    body,
    inviteLinkId,
    actorUserId,
    isMember,
    clientIp,
  } = args;

  const roleRes = await db.query<{ slug: string }>(
    `SELECT slug
     FROM public.board_roles
     WHERE board_id = $1 AND slug = $2
     LIMIT 1`,
    [boardId, roleSlug]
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
      [mediaId, boardId]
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

  await assertStoryQuota(db, boardId);

  const nowIso = new Date().toISOString();
  const reviewedBy =
    isMember && finalStatus === "published" ? actorUserId : null;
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
      boardId,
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
      actorUserId,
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
       guardian_confirmed, guardian_name, guardian_relationship, guardian_method,
       people_named, person_consent_status, consent_method,
       checklist, consent_version, ip_hash, recorded_by
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14, $15, $16)`,
    [
      story.id,
      boardId,
      body.consent.subjectName,
      body.consent.contactEmail,
      body.consent.isMinor,
      body.consent.guardianConfirmed,
      body.consent.isMinor ? body.consent.guardianName : null,
      body.consent.isMinor ? body.consent.guardianRelationship : null,
      body.consent.isMinor ? body.consent.guardianMethod : null,
      body.consent.peopleNamed,
      body.consent.personConsentStatus,
      body.consent.consentMethod,
      JSON.stringify(checklistPayload),
      body.consent.consentVersion,
      ipHash,
      actorUserId,
    ]
  );

  await db.query(
    `UPDATE public.boards
     SET story_count = story_count + 1
     WHERE id = $1`,
    [boardId]
  );

  await checkAndRecord80PercentAlerts(db, boardId);

  await db.query(
    `INSERT INTO public.audit_log (board_id, actor_id, action, target_id, meta)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [
      boardId,
      actorUserId,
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
}

async function submitViaInvite(args: {
  slug: string;
  roleSlug: string;
  body: SubmitStoryBody;
  inviteToken: string;
  actorUserId: string | null;
  clientIp: string;
}) {
  const { slug, roleSlug, body, inviteToken, actorUserId, clientIp } = args;

  await consumeRateLimit(`story-submit:${slug}:${hashIp(clientIp)}`, 10, 600);
  await verifyTurnstile(body.turnstileToken, clientIp);

  // Scoped service context is required because invite contributors are non-members
  // and corkfolk_app RLS blocks reads on accounts/invite_links and writes on stories/consent_records.
  return withServiceContext(async (db) => {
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
    if (board.status === "archived") {
      throw new ApiError(
        403,
        "FORBIDDEN",
        "This board is archived and cannot accept new stories.",
        { reason: "BOARD_ARCHIVED" }
      );
    }

    const tokenHash = sha256Hex(inviteToken);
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
        "INVITE_INVALID",
        "Invite link is invalid, expired, or has reached its submission limit."
      );
    }

    return insertStoryWithConsent(db, {
      boardId: board.id,
      roleSlug,
      finalStatus: "pending_review",
      body,
      inviteLinkId: invite.id,
      actorUserId,
      isMember: false,
      clientIp,
    });
  });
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
    // Verify Bearer JWT or inviteToken BEFORE schema validation.
    const claims = await verifyBearerToken(req);
    let body: SubmitStoryBody;
    if (claims) {
      body = (await parseJson(req, submitStorySchema)) as SubmitStoryBody;
    } else {
      const raw = await parseRawJson(req);
      const tokenVal =
        raw && typeof raw === "object" && "inviteToken" in raw
          ? (raw as { inviteToken?: unknown }).inviteToken
          : undefined;
      if (typeof tokenVal !== "string" || !tokenVal.trim()) {
        throw new ApiError(
          401,
          "UNAUTHORIZED",
          "Authentication or a valid invite token is required."
        );
      }
      body = submitStorySchema.parse(raw) as SubmitStoryBody;
    }
    const roleSlug = (body.roleSlug ?? body.role ?? "").trim();
    const clientIp = getClientIp(req);

    if (!claims && !body.inviteToken) {
      throw new ApiError(
        401,
        "UNAUTHORIZED",
        "Authentication or a valid invite token is required."
      );
    }

    if (!claims && body.inviteToken) {
      const createdStory = await submitViaInvite({
        slug,
        roleSlug,
        body,
        inviteToken: body.inviteToken,
        actorUserId: null,
        clientIp,
      });
      await notifyStorySubmitted({
        boardId: createdStory.boardId,
        slug,
        byline: createdStory.byline,
        quote: createdStory.quote,
        status: createdStory.status,
        contributorEmail: body.consent.contactEmail ?? null,
      });
      return json({ story: createdStory }, 201);
    }

    const memberAttempt = await withUserContext(claims!.userId, async (db) => {
      const account = await syncAndLoadAccount(db, claims!);
      if (account.status === "banned") {
        throw new ApiError(403, "FORBIDDEN", "This account has been banned.");
      }
      const user: AuthUser = {
        userId: account.user_id,
        email: account.email,
        displayName: account.display_name,
        account,
        isSuperAdmin: isSuperAdminUser(account.user_id),
        isBanned: false,
      };

      // No JOIN on accounts here: RLS hides the owner's row from everyone else, which
      // used to make this lookup return nothing (404) for workspace members.
      const access = await loadBoardAccess(db, slug, user.userId, true);
      if (!access) {
        if (body.inviteToken) {
          return { kind: "invite" as const, userId: user.userId };
        }
        throw new ApiError(404, "NOT_FOUND", "Board not found.");
      }
      const { board, role: effectiveRole } = access;

      // Workspace Contributor or higher, a board grant, or a board_members row may submit
      // without an invite link. Anyone else needs one.
      if (boardRoleRank(effectiveRole) < boardRoleRank("contributor")) {
        if (body.inviteToken) {
          return { kind: "invite" as const, userId: user.userId };
        }
        throw new ApiError(
          403,
          "FORBIDDEN",
          "You do not have permission to submit stories to this board."
        );
      }

      await assertBoardNotSuspended(board);
      if ((board.status as string) === "archived") {
        throw new ApiError(
          403,
          "FORBIDDEN",
          "This board is archived and cannot accept new stories.",
          { reason: "BOARD_ARCHIVED" }
        );
      }

      if (user.account.status !== "active") {
        throw new ApiError(403, "FORBIDDEN", "This account is suspended.");
      }
      assertTermsAccepted(user.account);

      // Contributors can't publish directly and RLS won't let them read back a pending
      // story or write its consent record, so their submission is saved in a scoped
      // service context below, always as pending_review.
      if (boardRoleRank(effectiveRole) < boardRoleRank("editor")) {
        return {
          kind: "contributor" as const,
          userId: user.userId,
          boardId: board.id,
          actorEmail: user.email,
        };
      }

      const story = await insertStoryWithConsent(db, {
        boardId: board.id,
        roleSlug,
        finalStatus: body.status ?? "published",
        body,
        inviteLinkId: null,
        actorUserId: user.userId,
        isMember: true,
        clientIp,
      });

      return { kind: "member" as const, story, actorEmail: user.email };
    });

    if (memberAttempt.kind === "contributor") {
      await consumeRateLimit(`story-submit:member:${memberAttempt.userId}`, 20, 600);
      const createdStory = await withServiceContext((db) =>
        insertStoryWithConsent(db, {
          boardId: memberAttempt.boardId,
          roleSlug,
          finalStatus: "pending_review",
          body,
          inviteLinkId: null,
          actorUserId: memberAttempt.userId,
          isMember: false,
          clientIp,
        })
      );
      await notifyStorySubmitted({
        boardId: createdStory.boardId,
        slug,
        byline: createdStory.byline,
        quote: createdStory.quote,
        status: createdStory.status,
        contributorEmail: body.consent.contactEmail ?? memberAttempt.actorEmail ?? null,
      });
      return json({ story: createdStory }, 201);
    }

    if (memberAttempt.kind === "invite") {
      const createdStory = await submitViaInvite({
        slug,
        roleSlug,
        body,
        inviteToken: body.inviteToken!,
        actorUserId: memberAttempt.userId,
        clientIp,
      });
      await notifyStorySubmitted({
        boardId: createdStory.boardId,
        slug,
        byline: createdStory.byline,
        quote: createdStory.quote,
        status: createdStory.status,
        contributorEmail: body.consent.contactEmail ?? claims?.email ?? null,
      });
      return json({ story: createdStory }, 201);
    }

    await notifyStorySubmitted({
      boardId: memberAttempt.story.boardId,
      slug,
      byline: memberAttempt.story.byline,
      quote: memberAttempt.story.quote,
      status: memberAttempt.story.status,
      contributorEmail: body.consent.contactEmail ?? memberAttempt.actorEmail ?? null,
    });

    return json({ story: memberAttempt.story }, 201);
  } catch (err) {
    return errorResponse(err);
  }
}
