import type { Config, Context } from "@netlify/functions";
import {
  requireBoardRole,
  withRequestAuth,
  type AccountRow,
  type MemberRole,
} from "./_lib/auth";
import { withServiceContext, type DbClient } from "./_lib/db";
import {
  ApiError,
  errorResponse,
  extractRouteParams,
  json,
  requireMethod,
} from "./_lib/http";
import {
  evaluateBoardQuotaStatus,
  resolveEffectiveLimits,
  type PlatformAlertRow,
} from "./_lib/quotas";

export const config: Config = {
  path: "/api/boards/:slug/admin/stories",
  method: "GET",
};

interface FullBoardRow extends Record<string, unknown> {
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
  story_count: number;
  media_count: number;
  storage_bytes_used: number | string;
  egress_bytes_month: number | string;
  created_by: string;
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

interface MemberRow extends Record<string, unknown> {
  user_id: string;
  role: MemberRole;
  invited_by: string | null;
  created_at: string;
  email: string;
  display_name: string | null;
  status: string;
}

interface AdminStoryRow extends Record<string, unknown> {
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
  updated_at: string;
  display_url: string | null;
  thumb_url: string | null;
  processed_bytes: number | null;
  consent_id: string | null;
  subject_name: string | null;
  consent_contact_email: string | null;
  is_minor: boolean | null;
  guardian_confirmed: boolean | null;
  checklist: Record<string, unknown> | null;
  consent_version: string | null;
  recorded_by: string | null;
  recorded_at: string | null;
}

interface InviteRow extends Record<string, unknown> {
  id: string;
  board_id: string;
  label: string;
  is_active: boolean;
  max_submissions: number | null;
  submission_count: number;
  expires_at: string | null;
  created_by: string;
  created_at: string;
}

export default async function handler(
  req: Request,
  context: Context
): Promise<Response> {
  try {
    requireMethod(req, ["GET"]);
    const { slug } = extractRouteParams(
      req,
      context,
      /^\/api\/boards\/([^/]+)\/admin\/stories\/?$/,
      ["slug"]
    );

    const payload = await withRequestAuth(
      req,
      { requireActive: true },
      async (db, user) => {
        // Workspace Viewers and Contributors get a read-only view (no 403 page).
        const {
          board: accessBoard,
          role: currentUserRole,
          readOnly,
        } = await requireBoardRole(
          db,
          slug,
          user.userId,
          ["owner", "editor", "viewer"],
          true
        );

        const boardRes = await db.query<FullBoardRow>(
          `SELECT id, slug, title, tagline, story_noun, template_key,
                  visibility, status, allow_indexing, map_active_label,
                  map_inactive_label, contact_email, story_count, media_count,
                  storage_bytes_used, egress_bytes_month, created_by,
                  created_at, updated_at
           FROM public.boards
           WHERE id = $1`,
          [accessBoard.id]
        );
        const board = boardRes.rows[0];
        if (!board) {
          throw new ApiError(404, "NOT_FOUND", "Board not found.");
        }

        // Scoped service lookup AFTER requireBoardRole() so non-owner editors/admins
        // can read owner plan limits, member directory info, and open board alerts
        // without relaxing accounts_self_select or platform_alerts RLS.
        const runScopedService = async <T>(
          fn: (svc: DbClient) => Promise<T>
        ): Promise<T> => {
          try {
            return await withServiceContext(fn);
          } catch (err) {
            if (err instanceof ApiError && err.code === "SERVICE_UNAVAILABLE") {
              return fn(db);
            }
            throw err;
          }
        };

        const { ownerAccount, membersRes, alertsRes } = await runScopedService(
          async (svc) => {
            const ownerRes = await svc.query<AccountRow>(
              `SELECT * FROM public.accounts WHERE user_id = $1`,
              [board.created_by]
            );
            const acc = ownerRes.rows[0];
            if (!acc) {
              throw new ApiError(
                404,
                "NOT_FOUND",
                "Board owner account not found."
              );
            }

            const mRes = await svc.query<MemberRow>(
              `SELECT bm.user_id, bm.role, bm.invited_by, bm.created_at,
                      a.email, a.display_name, a.status
               FROM public.board_members bm
               JOIN public.accounts a ON a.user_id = bm.user_id
               WHERE bm.board_id = $1
               ORDER BY CASE WHEN bm.role = 'owner' THEN 0 ELSE 1 END, bm.created_at ASC`,
              [board.id]
            );

            const aRes = await svc.query<PlatformAlertRow>(
              `SELECT id, scope, board_id, alert_key, severity, message,
                      metric_value, metric_limit, acknowledged_at, acknowledged_by, created_at
               FROM public.platform_alerts
               WHERE board_id = $1 AND acknowledged_at IS NULL
               ORDER BY created_at DESC`,
              [board.id]
            );

            return { ownerAccount: acc, membersRes: mRes, alertsRes: aRes };
          }
        );

        const rolesRes = await db.query<RoleRow>(
          `SELECT slug, label, plural, form_label, icon, tone, sort_order
           FROM public.board_roles
           WHERE board_id = $1
           ORDER BY sort_order ASC, label ASC`,
          [board.id]
        );

        const storiesRes = await db.query<AdminStoryRow>(
          `SELECT s.id, s.board_id, s.role_slug, s.status, s.quote, s.teaser, s.full_story,
                  s.byline, s.place_name, s.country_name, s.country_iso, s.region,
                  s.lat, s.lng, s.media_id, s.external_img, s.photo_caption, s.youtube_id,
                  s.card_shape, s.card_tape, s.card_width, s.invite_link_id,
                  s.created_by, s.reviewed_by, s.reviewed_at, s.published_at,
                  s.created_at, s.updated_at,
                  sm.display_url, sm.thumb_url, sm.processed_bytes,
                  cr.id AS consent_id, cr.subject_name, cr.contact_email AS consent_contact_email,
                  cr.is_minor, cr.guardian_confirmed, cr.guardian_name,
                  cr.guardian_relationship, cr.guardian_method,
                  cr.people_named, cr.person_consent_status, cr.consent_method,
                  cr.checklist, cr.consent_version,
                  cr.recorded_by, cr.recorded_at
           FROM public.stories s
           LEFT JOIN public.story_media sm
             ON sm.id = s.media_id AND sm.status = 'ready'
           LEFT JOIN public.consent_records cr
             ON cr.story_id = s.id
           WHERE s.board_id = $1
           ORDER BY
             CASE s.status
               WHEN 'pending_review' THEN 0
               WHEN 'draft' THEN 1
               WHEN 'published' THEN 2
               WHEN 'rejected' THEN 3
               ELSE 4
             END,
             s.created_at DESC`,
          [board.id]
        );

        const invitesRes = await db.query<InviteRow>(
          `SELECT id, board_id, label, is_active, max_submissions,
                  submission_count, expires_at, created_by, created_at
           FROM public.invite_links
           WHERE board_id = $1
           ORDER BY created_at DESC`,
          [board.id]
        );

        const roles = rolesRes.rows.map((r) => ({
          id: r.slug,
          slug: r.slug,
          label: r.label,
          plural: r.plural,
          ...(r.form_label ? { formLabel: r.form_label } : {}),
          icon: r.icon,
          tone: Number(r.tone ?? 0),
        }));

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

        const limits = resolveEffectiveLimits(ownerAccount);
        const quota = evaluateBoardQuotaStatus(board, limits, editorCount);

        const stories = storiesRes.rows.map((s) => ({
          id: s.id,
          boardId: s.board_id,
          roleSlug: s.role_slug,
          status: s.status,
          quote: s.quote,
          teaser: s.teaser,
          fullStory: s.full_story,
          byline: s.byline,
          placeName: s.place_name,
          countryName: s.country_name,
          countryIso: s.country_iso,
          region: s.region,
          lat: s.lat,
          lng: s.lng,
          mediaId: s.media_id,
          displayUrl: s.display_url,
          thumbUrl: s.thumb_url,
          processedBytes: s.processed_bytes,
          externalImg: s.external_img,
          photoCaption: s.photo_caption,
          youtubeId: s.youtube_id,
          cardShape: s.card_shape,
          cardTape: s.card_tape,
          cardWidth: Number(s.card_width ?? 240),
          inviteLinkId: s.invite_link_id,
          createdBy: s.created_by,
          reviewedBy: s.reviewed_by,
          reviewedAt: s.reviewed_at,
          publishedAt: s.published_at,
          createdAt: s.created_at,
          updatedAt: s.updated_at,
          // Consent records are private: only Owners and Editors (never read-only callers).
          consent: s.consent_id && !readOnly
            ? {
                id: s.consent_id,
                subjectName: s.subject_name,
                contactEmail: s.consent_contact_email,
                isMinor: Boolean(s.is_minor),
                guardianConfirmed: Boolean(s.guardian_confirmed),
                guardianName: s.guardian_name ?? null,
                guardianRelationship: s.guardian_relationship ?? null,
                guardianMethod: s.guardian_method ?? null,
                peopleNamed: s.people_named ?? null,
                personConsentStatus: s.person_consent_status ?? null,
                consentMethod: s.consent_method ?? null,
                checklist: s.checklist,
                consentVersion: s.consent_version,
                recordedBy: s.recorded_by,
                recordedAt: s.recorded_at,
              }
            : null,
        }));

        const invites = invitesRes.rows.map((inv) => ({
          id: inv.id,
          boardId: inv.board_id,
          label: inv.label,
          isActive: Boolean(inv.is_active),
          maxSubmissions: inv.max_submissions,
          submissionCount: Number(inv.submission_count ?? 0),
          expiresAt: inv.expires_at,
          createdBy: inv.created_by,
          createdAt: inv.created_at,
        }));

        const alerts = alertsRes.rows.map((a) => ({
          id: a.id,
          scope: a.scope,
          boardId: a.board_id,
          alertKey: a.alert_key,
          severity: a.severity,
          message: a.message,
          metricValue: Number(a.metric_value ?? 0),
          metricLimit: Number(a.metric_limit ?? 0),
          createdAt: a.created_at,
        }));

        return {
          board: {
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
            storyCount: Number(board.story_count ?? 0),
            mediaCount: Number(board.media_count ?? 0),
            storageBytesUsed: Number(board.storage_bytes_used ?? 0),
            currentUserRole,
            readOnly,
            roles,
            createdAt: board.created_at,
            updatedAt: board.updated_at,
          },
          readOnly,
          capabilities: {
            canReview: !readOnly,
            canManage: currentUserRole === "owner",
          },
          roles,
          members,
          stories,
          invites: readOnly ? [] : invites,
          quota,
          quotaWarning: quota.warning80,
          alerts,
        };
      }
    );

    return json(payload, 200);
  } catch (err) {
    return errorResponse(err);
  }
}
