import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import { requireBoardRole, withRequestAuth } from "./_lib/auth";
import { purgeBoardCache } from "./_lib/cache";
import {
  ApiError,
  errorResponse,
  extractRouteParams,
  json,
  parseJson,
  requireMethod,
} from "./_lib/http";

export const config: Config = {
  path: "/api/stories/:id",
  method: ["GET", "PATCH"],
};

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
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

const patchStorySchema = z.object({
  quote: z.string().trim().min(1).max(240).optional(),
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
    .max(2)
    .nullable()
    .optional()
    .transform((v) => (v === "" ? null : typeof v === "string" ? v.toUpperCase() : v))
    .refine((v) => v == null || /^[A-Z]{2}$/.test(v), {
      message: "countryIso must be a 2 letter country code.",
    }),
  region: z.enum(ALLOWED_REGIONS).optional(),
  photoCaption: z
    .string()
    .trim()
    .max(240)
    .nullable()
    .optional()
    .transform((v) => (v === "" ? null : v)),
  cardShape: z.enum(ALLOWED_SHAPES).optional(),
});

interface OwnStoryRow extends Record<string, unknown> {
  id: string;
  board_id: string;
  board_slug: string;
  board_title: string;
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
  photo_caption: string | null;
  youtube_id: string | null;
  card_shape: string;
  created_by: string | null;
}

export default async function handler(
  req: Request,
  context: Context
): Promise<Response> {
  try {
    requireMethod(req, ["GET", "PATCH"]);
    const { id: storyId } = extractRouteParams(
      req,
      context,
      /^\/api\/stories\/([^/]+)\/?$/,
      ["id"]
    );
    if (!UUID_REGEX.test(storyId)) {
      throw new ApiError(400, "BAD_REQUEST", "Invalid story ID.");
    }

    if (req.method.toUpperCase() === "GET") {
      const payload = await withRequestAuth(
        req,
        { requireActive: true },
        async (db, user) => {
          const res = await db.query<OwnStoryRow>(
            `SELECT s.id, s.board_id, b.slug AS board_slug, b.title AS board_title,
                    s.role_slug, s.status, s.quote, s.teaser, s.full_story,
                    s.byline, s.place_name, s.country_name, s.country_iso,
                    s.region, s.photo_caption, s.youtube_id, s.card_shape,
                    s.created_by
             FROM public.stories s
             JOIN public.boards b ON b.id = s.board_id
             WHERE s.id = $1`,
            [storyId]
          );
          const story = res.rows[0];
          if (!story) {
            throw new ApiError(404, "NOT_FOUND", "Story not found.");
          }

          if (story.created_by !== user.userId) {
            try {
              await requireBoardRole(
                db,
                story.board_id,
                user.userId,
                ["owner", "editor"],
                false
              );
            } catch {
              throw new ApiError(
                403,
                "NOT_STORY_OWNER",
                "You can only edit stories you submitted."
              );
            }
          }

          return {
            story: {
              id: story.id,
              boardSlug: story.board_slug,
              boardTitle: story.board_title,
              roleSlug: story.role_slug,
              status: story.status,
              quote: story.quote,
              fullStory: story.full_story,
              byline: story.byline,
              placeName: story.place_name,
              countryName: story.country_name,
              countryIso: story.country_iso,
              region: story.region,
              photoCaption: story.photo_caption,
              youtubeId: story.youtube_id,
              cardShape: story.card_shape,
            },
          };
        }
      );
      return json(payload, 200);
    }

    // PATCH
    const updates = await parseJson(req, patchStorySchema);
    let purgeBoardId: string | null = null;
    const updated = await withRequestAuth(
      req,
      { requireActive: true },
      async (db, user) => {
        const res = await db.query<OwnStoryRow>(
          `SELECT s.id, s.board_id, b.slug AS board_slug, b.title AS board_title,
                  s.role_slug, s.status, s.quote, s.teaser, s.full_story,
                  s.byline, s.place_name, s.country_name, s.country_iso,
                  s.region, s.photo_caption, s.youtube_id, s.card_shape,
                  s.created_by
           FROM public.stories s
           JOIN public.boards b ON b.id = s.board_id
           WHERE s.id = $1
           FOR UPDATE OF s`,
          [storyId]
        );
        const story = res.rows[0];
        if (!story) {
          throw new ApiError(404, "NOT_FOUND", "Story not found.");
        }

        let isManager = false;
        try {
          await requireBoardRole(
            db,
            story.board_id,
            user.userId,
            ["owner", "editor"],
            false
          );
          isManager = true;
        } catch {
          isManager = false;
        }

        if (!isManager && story.created_by !== user.userId) {
          throw new ApiError(
            403,
            "NOT_STORY_OWNER",
            "You can only edit stories you submitted."
          );
        }

        const nextQuote = updates.quote ?? story.quote;
        const nextFull =
          updates.fullStory !== undefined ? updates.fullStory : story.full_story;
        const nextByline = updates.byline ?? story.byline;
        const nextPlace = updates.placeName ?? story.place_name;
        const nextCountry =
          updates.countryName !== undefined
            ? updates.countryName
            : story.country_name;
        const nextIso =
          updates.countryIso !== undefined
            ? updates.countryIso
            : story.country_iso;
        const nextRegion = updates.region ?? story.region;
        const nextCap =
          updates.photoCaption !== undefined
            ? updates.photoCaption
            : story.photo_caption;
        const nextShape = updates.cardShape ?? story.card_shape;
        const nextStatus = isManager ? story.status : "pending_review";

        const updRes = await db.query<{ id: string; status: string }>(
          `UPDATE public.stories
           SET quote = $2,
               full_story = $3,
               byline = $4,
               place_name = $5,
               country_name = $6,
               country_iso = $7,
               region = $8,
               photo_caption = $9,
               card_shape = $10,
               status = $11,
               updated_at = now()
           WHERE id = $1
           RETURNING id, status`,
          [
            story.id,
            nextQuote,
            nextFull,
            nextByline,
            nextPlace,
            nextCountry,
            nextIso,
            nextRegion,
            nextCap,
            nextShape,
            nextStatus,
          ]
        );

        const row = updRes.rows[0];
        if (!row) {
          // RLS filtered the update (for example the contributor lost their board role).
          throw new ApiError(409, "CONFLICT", "This story could not be updated.");
        }

        await db.query(
          `INSERT INTO public.audit_log (board_id, actor_id, action, target_id, meta)
           VALUES ($1, $2, $3, $4, $5::jsonb)`,
          [
            story.board_id,
            user.userId,
            isManager ? "story.manager_edit" : "story.contributor_edit",
            story.id,
            JSON.stringify({
              fields: Object.keys(updates),
              previousStatus: story.status,
              status: row.status,
            }),
          ]
        );

        if (story.status === "published") {
          // Purge after the transaction commits (below) so the CDN refetches committed data.
          purgeBoardId = story.board_id;
        }

        return row;
      }
    );

    if (purgeBoardId) {
      // A contributor edit takes a published story off the board; the cached board must not keep serving it.
      await purgeBoardCache(purgeBoardId, { req, source: "stories-own" });
    }

    return json({ story: updated }, 200);
  } catch (err) {
    return errorResponse(err);
  }
}
