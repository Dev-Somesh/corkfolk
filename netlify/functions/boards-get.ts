import type { Config, Context } from "@netlify/functions";
import { withOptionalRequestAuth, type AccountStatus } from "./_lib/auth";
import { boardCacheTag } from "./_lib/cache";
import {
  ApiError,
  extractRouteParams,
  json,
  requireMethod,
  withErrorHandling,
} from "./_lib/http";
import boardsPatchHandler from "./boards-patch";

export const config: Config = {
  path: "/api/boards/:slug",
  method: ["GET", "PATCH", "DELETE"],
};

interface PublicBoardRow extends Record<string, unknown> {
  id: string;
  slug: string;
  title: string;
  tagline: string;
  story_noun: string;
  template_key: string;
  visibility: "public" | "unlisted" | "private";
  status: "active" | "suspended" | "archived";
  workspace_id?: string | null;
  allow_indexing: boolean;
  map_active_label: string;
  map_inactive_label: string;
  owner_status?: AccountStatus;
}

interface RpcBoardPayload {
  board: PublicBoardRow;
  roles: RoleRow[];
  stories: PublishedStoryRow[];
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

interface PublishedStoryRow extends Record<string, unknown> {
  id: string;
  role_slug: string;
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
  external_img: string | null;
  photo_caption: string | null;
  youtube_id: string | null;
  card_shape: string;
  card_tape: string;
  card_width: number;
  display_url: string | null;
  thumb_url: string | null;
}

interface ProgramStoryItem {
  id: string;
  role: string;
  q: string;
  text: string;
  full: string;
  by: string;
  place: string;
  country: string;
  iso: string;
  region: string;
  coords: [number, number] | null;
  img: string;
  thumb: string;
  cap: string;
  video: string;
  shape: string;
  tape: string;
  cardWidth: number;
}

interface ProgramPlaceGroup {
  label: string;
  iso?: string;
  region: string;
  lat?: number;
  lng?: number;
  coords?: [number, number];
  stories: ProgramStoryItem[];
}

function buildBoardResponsePayload(
  board: PublicBoardRow,
  roleRows: RoleRow[],
  storyRows: PublishedStoryRow[]
) {
  const roles = roleRows.map((r) => ({
    id: r.slug,
    slug: r.slug,
    label: r.label,
    plural: r.plural,
    ...(r.form_label ? { formLabel: r.form_label } : {}),
    icon: r.icon,
    tone: Number(r.tone ?? 0),
  }));

  const program: Record<string, ProgramPlaceGroup> = Object.create(null);
  for (const row of storyRows) {
    const hasCoords =
      row.lat !== null &&
      row.lat !== undefined &&
      row.lng !== null &&
      row.lng !== undefined &&
      Number.isFinite(Number(row.lat)) &&
      Number.isFinite(Number(row.lng));

    const coords: [number, number] | null = hasCoords
      ? [Number(row.lng), Number(row.lat)]
      : null;

    const groupKey = row.country_name
      ? row.country_name
      : hasCoords
        ? `__${row.place_name}`
        : row.place_name;
    const groupLabel = row.country_name || row.place_name;

    if (!Object.prototype.hasOwnProperty.call(program, groupKey)) {
      program[groupKey] = {
        label: groupLabel,
        ...(row.country_iso ? { iso: row.country_iso } : {}),
        region: row.region,
        ...(coords
          ? {
              lat: Number(row.lat),
              lng: Number(row.lng),
              coords,
            }
          : {}),
        stories: [],
      };
    } else {
      if (!program[groupKey].iso && row.country_iso) {
        program[groupKey].iso = row.country_iso;
      }
      if (!program[groupKey].coords && coords) {
        program[groupKey].lat = Number(row.lat);
        program[groupKey].lng = Number(row.lng);
        program[groupKey].coords = coords;
      }
    }

    const yt = row.youtube_id || null;
    const fallbackYtThumb = yt
      ? `https://img.youtube.com/vi/${yt}/hqdefault.jpg`
      : "";
    const img = row.display_url || row.external_img || fallbackYtThumb;
    const thumb =
      row.thumb_url ||
      row.display_url ||
      row.external_img ||
      fallbackYtThumb;

    program[groupKey].stories.push({
      id: row.id,
      role: row.role_slug,
      q: row.quote,
      text: row.teaser || row.quote,
      full: row.full_story || row.teaser || row.quote,
      by: row.byline,
      place: row.place_name,
      country: row.country_name || "",
      iso: row.country_iso || "",
      region: row.region,
      coords,
      img,
      thumb,
      cap: row.photo_caption || "",
      video: yt ? `https://www.youtube.com/watch?v=${yt}` : "",
      shape: row.card_shape || "shape-notebook",
      tape: row.card_tape || "t0",
      cardWidth: Number(row.card_width ?? 240),
    });
  }

  return {
    board: {
      slug: board.slug,
      title: board.title,
      tagline: board.tagline,
      storyNoun: board.story_noun,
      template: board.template_key,
      visibility: board.visibility,
      status: board.status,
      allowIndexing: board.visibility === "public" && Boolean(board.allow_indexing),
      mapActiveLabel: board.map_active_label,
      mapInactiveLabel: board.map_inactive_label,
      roles,
    },
    program,
  };
}

export default withErrorHandling(async function handler(
  req: Request,
  context: Context
): Promise<Response> {
  requireMethod(req, ["GET", "PATCH", "DELETE"]);

  const method = req.method.toUpperCase();
  if (method === "PATCH" || method === "DELETE") {
    return boardsPatchHandler(req, context);
  }

    const { slug } = extractRouteParams(
      req,
      context,
      /^\/api\/boards\/([^/]+)\/?$/,
      ["slug"]
    );

    const result = await withOptionalRequestAuth(req, async (db, user) => {
      let rpcPayload: RpcBoardPayload | null = null;
      try {
        const rpcRes = await db.query<{ data: RpcBoardPayload | null }>(
          `SELECT public.get_board_by_slug($1) AS data`,
          [slug]
        );
        rpcPayload = rpcRes.rows[0]?.data ?? null;
      } catch (err) {
        const msg = err instanceof Error ? err.message : "";
        if (
          !msg.includes("Unhandled mock SQL query") &&
          !msg.includes("Unhandled redteam mock SQL")
        ) {
          throw err;
        }
      }

      if (rpcPayload?.board) {
        if (
          rpcPayload.board.status === "suspended" ||
          rpcPayload.board.owner_status === "banned"
        ) {
          throw new ApiError(
            403,
            "FORBIDDEN",
            "This board is currently suspended.",
            { reason: "BOARD_SUSPENDED" }
          );
        }
        if (
          rpcPayload.board.status !== "archived" &&
          (rpcPayload.board.visibility === "public" ||
            rpcPayload.board.visibility === "unlisted")
        ) {
          return {
            boardId: rpcPayload.board.id,
            payload: buildBoardResponsePayload(
              rpcPayload.board,
              Array.isArray(rpcPayload.roles) ? rpcPayload.roles : [],
              Array.isArray(rpcPayload.stories) ? rpcPayload.stories : []
            ),
          };
        }
      }

      const boardRes = await db.query<PublicBoardRow>(
        `SELECT b.id, b.slug, b.title, b.tagline, b.story_noun, b.template_key,
                b.visibility, b.status, b.workspace_id, b.allow_indexing, b.map_active_label,
                b.map_inactive_label, a.status AS owner_status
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
        if (!user) {
          throw new ApiError(404, "NOT_FOUND", "Board not found.");
        }
        if (!user.isSuperAdmin) {
          const memberRes = await db.query<{ role: string }>(
            `SELECT role FROM public.board_members WHERE board_id = $1 AND user_id = $2`,
            [board.id, user.userId]
          );
          let isMember = memberRes.rows.length > 0;
          if (!isMember && board.workspace_id) {
            const wsRes = await db.query<{ role: string }>(
              `SELECT role FROM public.workspace_members WHERE workspace_id = $1 AND user_id = $2`,
              [board.workspace_id, user.userId]
            );
            isMember = wsRes.rows.length > 0;
          }
          if (!isMember) {
            throw new ApiError(404, "NOT_FOUND", "Board not found.");
          }
        }
      }

      if (board.visibility === "private") {
        if (!user) {
          throw new ApiError(
            401,
            "UNAUTHORIZED",
            "Authentication required to view this private board."
          );
        }
        const memberRes = await db.query<{ role: string }>(
          `SELECT role
           FROM public.board_members
           WHERE board_id = $1 AND user_id = $2`,
          [board.id, user.userId]
        );
        if (memberRes.rows.length === 0) {
          throw new ApiError(
            403,
            "FORBIDDEN",
            "You do not have permission to view this private board."
          );
        }
      }

      const rolesRes = await db.query<RoleRow>(
        `SELECT slug, label, plural, form_label, icon, tone, sort_order
         FROM public.board_roles
         WHERE board_id = $1
         ORDER BY sort_order ASC, label ASC`,
        [board.id]
      );

      const storiesRes = await db.query<PublishedStoryRow>(
        `SELECT s.id, s.role_slug, s.quote, s.teaser, s.full_story, s.byline,
                s.place_name, s.country_name, s.country_iso, s.region,
                s.lat, s.lng, s.external_img, s.photo_caption, s.youtube_id,
                s.card_shape, s.card_tape, s.card_width,
                sm.display_url, sm.thumb_url
         FROM public.stories s
         LEFT JOIN public.story_media sm
           ON sm.id = s.media_id AND sm.status = 'ready'
         WHERE s.board_id = $1
           AND s.status = 'published'
         ORDER BY s.published_at ASC NULLS LAST, s.created_at ASC`,
        [board.id]
      );

      return {
        boardId: board.id,
        payload: buildBoardResponsePayload(board, rolesRes.rows, storiesRes.rows),
      };
    });

    const isPublic =
      result.payload.board.visibility === "public" &&
      result.payload.board.status !== "archived";
    const cacheControl = isPublic
      ? "public, max-age=0, must-revalidate"
      : "private, no-store";
    const cdnCacheControl = isPublic
      ? "public, durable, max-age=60, stale-while-revalidate=300"
      : "private, no-store";

    const headers: Record<string, string> = {
      "Cache-Control": cacheControl,
      "Netlify-CDN-Cache-Control": cdnCacheControl,
    };
    if (isPublic && result.boardId) {
      headers["Netlify-Cache-Tag"] = boardCacheTag(result.boardId);
    }

    return json(result.payload, 200, headers);
});
