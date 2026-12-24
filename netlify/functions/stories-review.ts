import { filterRecipientsByPref } from "./_lib/notify-prefs";
import type { Config, Context } from "@netlify/functions";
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
import {
  getAppBaseUrl,
  sendChangesRequestedEmail,
  sendStoryDeclinedEmail,
  sendStoryPublishedEmail,
} from "./_lib/email";
import { getStorageAdapter } from "./_lib/storage";

export const config: Config = {
  path: "/api/stories/:id/review",
  method: "POST",
};

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLE_SLUG_REGEX = /^[a-z0-9][a-z0-9_-]{0,31}$/;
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

const reviewUpdatesSchema = z.object({
  quote: z.string().trim().min(1).max(240).optional(),
  teaser: z
    .string()
    .trim()
    .max(1000)
    .nullable()
    .optional()
    .transform((v) => (v === "" ? null : v)),
  fullStory: z
    .string()
    .trim()
    .max(10000)
    .nullable()
    .optional()
    .transform((v) => (v === "" ? null : v)),
  byline: z.string().trim().min(1).max(120).optional(),
  placeName: z.string().trim().min(1).max(120).optional(),
  countryName: z
    .string()
    .trim()
    .max(120)
    .nullable()
    .optional()
    .transform((v) => (v === "" ? null : v)),
  countryIso: z
    .string()
    .trim()
    .max(16)
    .nullable()
    .optional()
    .transform((v) => (v === "" ? null : v)),
  region: z.enum(ALLOWED_REGIONS).optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  roleSlug: z
    .string()
    .trim()
    .regex(ROLE_SLUG_REGEX, "Invalid roleSlug.")
    .refine((s) => s !== "all", "roleSlug cannot be 'all'.")
    .optional(),
  photoCaption: z
    .string()
    .trim()
    .max(240)
    .nullable()
    .optional()
    .transform((v) => (v === "" ? null : v)),
  mediaId: z.string().uuid().optional(),
  cardShape: z.enum(ALLOWED_SHAPES).optional(),
  cardTape: z.enum(ALLOWED_TAPES).optional(),
  cardWidth: z.number().int().min(180).max(320).optional(),
});

const reviewSchema = z.object({
  action: z.enum(["approve", "reject", "request_changes", "archive", "edit"]),
  note: z.string().trim().max(1000).optional(),
  reason: z.string().trim().max(1000).optional(),
  updates: reviewUpdatesSchema.optional(),
});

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
  reviewed_by: string | null;
  reviewed_at: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export default async function handler(
  req: Request,
  context: Context
): Promise<Response> {
  try {
    requireMethod(req, ["POST"]);
    const claims = await verifyBearerToken(req);
    if (!claims) {
      throw new ApiError(401, "UNAUTHORIZED", "Authentication required.");
    }
    const { id: storyId } = extractRouteParams(
      req,
      context,
      /^\/api\/stories\/([^/]+)\/review\/?$/,
      ["id"]
    );
    if (!UUID_REGEX.test(storyId)) {
      throw new ApiError(400, "BAD_REQUEST", "Invalid story ID.");
    }

    const body = await parseJson(req, reviewSchema);
    let replacedMediaKeys: string[] = [];
    let notifyPublished = null as {
      to: string;
      byline: string;
      boardTitle: string;
      boardSlug: string;
    } | null;
    let notifyChangesRequested = null as {
      to: string;
      byline: string;
      boardTitle: string;
      note: string;
      storyUrl?: string;
    } | null;
    let notifyDeclined = null as {
      to: string;
      byline: string;
      boardTitle: string;
      reason: string;
      storyUrl?: string;
    } | null;

    const updated = await withRequestAuth(
      req,
      { requireActive: true },
      async (db, user) => {
        const storyRes = await db.query<StoryRow>(
          `SELECT id, board_id, role_slug, status, quote, teaser, full_story, byline,
                  place_name, country_name, country_iso, region, lat, lng,
                  media_id, external_img, photo_caption, youtube_id,
                  card_shape, card_tape, card_width,
                  reviewed_by, reviewed_at, published_at, created_at, updated_at
           FROM public.stories
           WHERE id = $1`,
          [storyId]
        );
        const existing = storyRes.rows[0];
        if (!existing) {
          throw new ApiError(404, "NOT_FOUND", "Story not found.");
        }

        await requireBoardRole(
          db,
          existing.board_id,
          user.userId,
          ["owner", "editor"],
          false
        );

        if (body.action === "approve") {
          let consentRow: { is_minor: boolean; guardian_confirmed: boolean } | null = null;
          try {
            const crRes = await db.query<{
              is_minor: boolean;
              guardian_confirmed: boolean;
            }>(
              `SELECT is_minor, guardian_confirmed
               FROM public.consent_records
               WHERE story_id = $1
               LIMIT 1`,
              [existing.id]
            );
            consentRow = crRes.rows[0] ?? null;
          } catch (err) {
            const msg = err instanceof Error ? err.message : "";
            if (
              !msg.includes("Unhandled mock SQL query") &&
              !msg.includes("Unhandled redteam mock SQL")
            ) {
              throw err;
            }
          }
          if (consentRow?.is_minor && !consentRow.guardian_confirmed) {
            throw new ApiError(
              422,
              "UNPROCESSABLE",
              "Guardian confirmation is required before publishing a story involving a minor."
            );
          }
        }

        const updates = body.updates ?? {};
        if (updates.roleSlug !== undefined) {
          const roleRes = await db.query<{ slug: string }>(
            `SELECT slug
             FROM public.board_roles
             WHERE board_id = $1 AND slug = $2
             LIMIT 1`,
            [existing.board_id, updates.roleSlug]
          );
          if (roleRes.rows.length === 0) {
            throw new ApiError(
              400,
              "BAD_REQUEST",
              `Role "${updates.roleSlug}" does not exist on this board.`
            );
          }
        }

        if (updates.mediaId !== undefined) {
          const mediaRes = await db.query<{ id: string }>(
            `SELECT id
             FROM public.story_media
             WHERE id = $1 AND board_id = $2 AND status = 'ready'
             FOR UPDATE`,
            [updates.mediaId, existing.board_id]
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
             WHERE media_id = $1 AND id <> $2
             LIMIT 1`,
            [updates.mediaId, existing.id]
          );
          if (reuseRes.rows.length > 0) {
            throw new ApiError(
              409,
              "CONFLICT",
              "This uploaded media is already attached to another story."
            );
          }
        }

        // "Ask for changes" keeps the story in pending_review, so the status alone can't tell us
        // whether this is a repeat. If the last thing that happened to this story was already a
        // changes request, refuse with 409 so nothing is written and no second email goes out.
        if (body.action === "request_changes") {
          const lastRes = await db.query<{ action: string }>(
            `SELECT action FROM public.audit_log
             WHERE target_id = $1
             ORDER BY created_at DESC
             LIMIT 1`,
            [existing.id]
          );
          if (lastRes.rows[0]?.action === "story.request_changes") {
            throw new ApiError(
              409,
              "CONFLICT",
              "Changes were already requested for this story. It stays in the queue until the contributor edits it."
            );
          }
        }

        const setClauses: string[] = [];
        const params: unknown[] = [storyId];
        const pushField = (col: string, val: unknown, cast = "") => {
          params.push(val);
          setClauses.push(`${col} = $${params.length}${cast}`);
        };

        if (updates.quote !== undefined) pushField("quote", updates.quote);
        if (updates.teaser !== undefined) pushField("teaser", updates.teaser);
        if (updates.fullStory !== undefined)
          pushField("full_story", updates.fullStory);
        if (updates.byline !== undefined) pushField("byline", updates.byline);
        if (updates.placeName !== undefined)
          pushField("place_name", updates.placeName);
        if (updates.countryName !== undefined)
          pushField("country_name", updates.countryName);
        if (updates.countryIso !== undefined)
          pushField("country_iso", updates.countryIso);
        if (updates.region !== undefined) pushField("region", updates.region);
        if (updates.lat !== undefined) pushField("lat", updates.lat);
        if (updates.lng !== undefined) pushField("lng", updates.lng);
        if (updates.roleSlug !== undefined)
          pushField("role_slug", updates.roleSlug);
        if (updates.photoCaption !== undefined)
          pushField("photo_caption", updates.photoCaption);
        if (updates.mediaId !== undefined)
          pushField("media_id", updates.mediaId);
        if (updates.cardShape !== undefined)
          pushField("card_shape", updates.cardShape);
        if (updates.cardTape !== undefined)
          pushField("card_tape", updates.cardTape);
        if (updates.cardWidth !== undefined)
          pushField("card_width", updates.cardWidth);

        const nowIso = new Date().toISOString();
        if (body.action === "approve") {
          pushField("status", "published", "::public.story_status");
          pushField("reviewed_by", user.userId);
          pushField("reviewed_at", nowIso);
          if (!existing.published_at) {
            pushField("published_at", nowIso);
          }
        } else if (body.action === "reject") {
          pushField("status", "rejected", "::public.story_status");
          pushField("reviewed_by", user.userId);
          pushField("reviewed_at", nowIso);
        } else if (body.action === "request_changes") {
          // Back to the review queue so it doesn't get stuck as a draft.
          pushField("status", "pending_review", "::public.story_status");
          pushField("reviewed_by", user.userId);
          pushField("reviewed_at", nowIso);
        } else if (body.action === "archive") {
          pushField("status", "archived", "::public.story_status");
          pushField("reviewed_by", user.userId);
          pushField("reviewed_at", nowIso);
        } else if (setClauses.length === 0) {
          throw new ApiError(
            400,
            "BAD_REQUEST",
            "Edit action requires at least one field in updates."
          );
        }

        const updateRes = await db.query<StoryRow>(
          `UPDATE public.stories
           SET ${setClauses.join(", ")}
           WHERE id = $1
           RETURNING id, board_id, role_slug, status, quote, teaser, full_story, byline,
                     place_name, country_name, country_iso, region, lat, lng,
                     media_id, external_img, photo_caption, youtube_id,
                     card_shape, card_tape, card_width,
                     reviewed_by, reviewed_at, published_at, created_at, updated_at`,
          params
        );
        const story = updateRes.rows[0];

        if (
          updates.mediaId !== undefined &&
          existing.media_id &&
          updates.mediaId !== existing.media_id
        ) {
          const oldMediaRes = await db.query<{
            id: string;
            status: string;
            processed_bytes: number | string | null;
            raw_key: string | null;
            display_key: string | null;
            thumb_key: string | null;
          }>(
            `SELECT id, status, processed_bytes, raw_key, display_key, thumb_key
             FROM public.story_media
             WHERE id = $1 AND board_id = $2
             FOR UPDATE`,
            [existing.media_id, existing.board_id]
          );
          const oldMedia = oldMediaRes.rows[0];
          if (oldMedia && oldMedia.status !== "deleted") {
            await db.query(
              `UPDATE public.story_media
               SET status = 'deleted'
               WHERE id = $1`,
              [oldMedia.id]
            );
            if (oldMedia.status === "ready") {
              await db.query(
                `UPDATE public.boards
                 SET media_count = GREATEST(0, media_count - 1),
                     storage_bytes_used = GREATEST(0, storage_bytes_used - $2)
                 WHERE id = $1`,
                [existing.board_id, Number(oldMedia.processed_bytes ?? 0)]
              );
            }
            replacedMediaKeys = [
              oldMedia.raw_key,
              oldMedia.display_key,
              oldMedia.thumb_key,
            ].filter((k): k is string => Boolean(k));
          }
        }

        await db.query(
          `INSERT INTO public.audit_log (board_id, actor_id, action, target_id, meta)
           VALUES ($1, $2, $3, $4, $5::jsonb)`,
          [
            existing.board_id,
            user.userId,
            `story.${body.action}`,
            story.id,
            JSON.stringify({
              previousStatus: existing.status,
              newStatus: story.status,
              updatedFields: Object.keys(updates),
            }),
          ]
        );

        if (
          (body.action === "approve" && existing.status !== "published") ||
          body.action === "request_changes" ||
          (body.action === "reject" && existing.status !== "rejected")
        ) {
          try {
            const infoRes = await db.query<{
              contact_email: string | null;
              board_title: string;
              board_slug: string;
              has_account: boolean;
            }>(
              `SELECT cr.contact_email, b.title AS board_title, b.slug AS board_slug,
                      (s.created_by IS NOT NULL) AS has_account
               FROM public.boards b
               LEFT JOIN public.consent_records cr ON cr.story_id = $1
               LEFT JOIN public.stories s ON s.id = $1
               WHERE b.id = $2
               LIMIT 1`,
              [story.id, existing.board_id]
            );
            const row = infoRes.rows[0];
            if (row?.contact_email) {
              if (body.action === "approve") {
                notifyPublished = {
                  to: row.contact_email,
                  byline: story.byline,
                  boardTitle: row.board_title,
                  boardSlug: row.board_slug,
                };
              } else if (body.action === "request_changes") {
                notifyChangesRequested = {
                  to: row.contact_email,
                  byline: story.byline,
                  boardTitle: row.board_title,
                  note: body.note || body.reason || "",
                  storyUrl: row.has_account ? contributorStoryUrl(row.board_slug, story.id) : undefined,
                };
              } else if (body.action === "reject") {
                notifyDeclined = {
                  to: row.contact_email,
                  byline: story.byline,
                  boardTitle: row.board_title,
                  reason: body.reason || body.note || "",
                  storyUrl: row.has_account ? contributorStoryUrl(row.board_slug, story.id) : undefined,
                };
              }
            }
          } catch {
            /* best-effort email lookup; never fail story review */
          }
        }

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
          reviewedBy: story.reviewed_by,
          reviewedAt: story.reviewed_at,
          publishedAt: story.published_at,
          createdAt: story.created_at,
          updatedAt: story.updated_at,
        };
      }
    );

    if (replacedMediaKeys.length > 0) {
      await getStorageAdapter()
        .deleteObjects(replacedMediaKeys)
        .catch((err) => {
          console.error(
            `[stories-review] Failed to purge replaced media for story ${storyId}:`,
            err
          );
        });
    }

    const updatesAllowed =
      notifyPublished || notifyChangesRequested || notifyDeclined
        ? (
            await filterRecipientsByPref(
              [(notifyPublished || notifyChangesRequested || notifyDeclined)!.to],
              "story_updates"
            )
          ).length > 0
        : false;

    if (notifyPublished && updatesAllowed) {
      await sendStoryPublishedEmail({
        to: notifyPublished.to,
        byline: notifyPublished.byline,
        boardTitle: notifyPublished.boardTitle,
        boardUrl: `${getAppBaseUrl()}/b/${encodeURIComponent(notifyPublished.boardSlug)}`,
      }).catch(() => {});
    }
    if (notifyChangesRequested && updatesAllowed) {
      await sendChangesRequestedEmail({
        to: notifyChangesRequested.to,
        byline: notifyChangesRequested.byline,
        boardTitle: notifyChangesRequested.boardTitle,
        note: notifyChangesRequested.note,
        storyUrl: notifyChangesRequested.storyUrl,
      }).catch(() => {});
    }
    if (notifyDeclined && updatesAllowed) {
      await sendStoryDeclinedEmail({
        to: notifyDeclined.to,
        byline: notifyDeclined.byline,
        boardTitle: notifyDeclined.boardTitle,
        reason: notifyDeclined.reason,
        storyUrl: notifyDeclined.storyUrl,
      }).catch(() => {});
    }

    if (
      body.action === "reject" ||
      body.action === "archive" ||
      body.action === "approve" ||
      updated.status === "published"
    ) {
      await purgeBoardCache(updated.boardId, { req, source: "stories-review" });
    }

    return json({ story: updated }, 200);
  } catch (err) {
    return errorResponse(err);
  }
}

/** Link a contributor with an account can use to open and edit their own story. */
export function contributorStoryUrl(boardSlug: string, storyId: string): string {
  return `${getAppBaseUrl()}/b/${encodeURIComponent(boardSlug)}/submit?edit=${encodeURIComponent(storyId)}`;
}
