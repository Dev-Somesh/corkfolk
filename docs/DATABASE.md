# Corkfolk — Database Schema & Security Model (Neon PostgreSQL)

Migrations live in `db/migrations/0001_init.sql` and `db/migrations/0002_rls.sql`.

---

## 1. Entity Relationship Overview

```
accounts (user_id / plan / status / quota overrides)
   ├──< boards ──< board_roles
   │      ├──< board_members
   │      ├──< invite_links
   │      ├──< stories ──< story_media
   │      │       └──< consent_records (1:1 private)
   │      └──< audit_log
   └──< platform_alerts (80% quota & capacity alerts)
platform_audit_log (CEO super-admin actions)
```

---

## 2. Core DDL (`db/migrations/0001_init.sql`)

Key tables:
1. **`public.accounts`**: `user_id text PRIMARY KEY` (matches Neon Managed Better Auth user ID), `email text NOT NULL`, `display_name text`, `company_name text`, `plan_tier account_plan NOT NULL DEFAULT 'free'` (`'free' | 'pro' | 'custom'`), `status account_status NOT NULL DEFAULT 'active'` (`'active' | 'suspended' | 'banned'`), `billing_ref text`, `max_boards integer`, `max_stories_per_board integer`, `max_media_per_board integer`, `max_storage_bytes bigint`, `max_editors_per_board integer`, `created_at`, `updated_at`.
2. **`public.boards`**: `id uuid`, `slug text UNIQUE`, `title`, `tagline`, `story_noun`, `template_key`, `visibility` (`'public' | 'unlisted' | 'private'`), `status` (`'active' | 'suspended'`), `allow_indexing boolean`, `map_active_label`, `map_inactive_label`, `contact_email`, `storage_bytes_used bigint NOT NULL DEFAULT 0`, `story_count integer NOT NULL DEFAULT 0`, `media_count integer NOT NULL DEFAULT 0`, `egress_bytes_month bigint NOT NULL DEFAULT 0`, `created_by text NOT NULL`, `created_at`, `updated_at`.
3. **`public.board_roles`**: `id uuid`, `board_id uuid`, `slug`, `label`, `plural`, `form_label`, `icon`, `tone smallint (0..3)`, `sort_order smallint`, `UNIQUE (board_id, slug)`.
4. **`public.board_members`**: `(board_id, user_id)` PK, `role` (`'owner' | 'editor'`), `invited_by`, `created_at`. Protected by `prevent_removing_last_owner()` trigger.
5. **`public.invite_links`**: `id uuid`, `board_id uuid`, `label`, `token_hash text UNIQUE`, `is_active`, `max_submissions`, `submission_count`, `expires_at`, `created_by text`, `created_at`.
6. **`public.story_media`**: `id uuid`, `board_id uuid`, `raw_key`, `display_key`, `thumb_key`, `display_url`, `thumb_url`, `mime_type`, `byte_size integer (1..5242880)`, `processed_bytes integer`, `width`, `height`, `status` (`'pending' | 'ready' | 'deleted'`), `uploaded_by text`, `created_at`.
7. **`public.stories`**: `id uuid`, `board_id uuid`, `role_slug`, `status` (`'draft' | 'pending_review' | 'published' | 'rejected' | 'archived'`), `quote`, `teaser`, `full_story`, `byline`, `place_name`, `country_name`, `country_iso`, `region`, `lat`, `lng`, `media_id uuid`, `external_img`, `photo_caption`, `youtube_id`, `card_shape`, `card_tape`, `card_width`, `invite_link_id uuid`, `created_by text`, `reviewed_by text`, `reviewed_at`, `published_at`, `created_at`, `updated_at`.
8. **`public.consent_records`**: `id uuid`, `story_id uuid UNIQUE`, `board_id uuid`, `subject_name`, `contact_email`, `is_minor`, `guardian_confirmed`, `checklist jsonb`, `consent_version`, `ip_hash`, `recorded_by text`, `recorded_at`.
9. **`public.audit_log`**: board-level editor/owner audit trail (`board_id`, `actor_id`, `action`, `target_id`, `meta`, `created_at`).
10. **`public.platform_alerts`**: `id uuid`, `scope` (`'board' | 'platform'`), `board_id uuid`, `alert_key text`, `severity` (`'warning' | 'critical'`), `message text`, `metric_value bigint`, `metric_limit bigint`, `acknowledged_at timestamptz`, `acknowledged_by text`, `created_at`.
11. **`public.platform_audit_log`**: `id uuid`, `actor_user_id text`, `actor_email text`, `action text`, `target_type text`, `target_id text`, `meta jsonb`, `created_at`.

---

## 3. Quota & Access Security (`db/migrations/0002_rls.sql`)

> **Anti-enumeration & Backend-mediated Access:**
> Netlify Functions connect to Neon using `DATABASE_URL` (`neondb_owner`, which has table-owner privileges needed for server-verified service flows such as unlisted-by-slug lookups, invite-link submissions, quota checks, media cleanup, and Super Admin actions) while enforcing explicit server-side authorization checks (Neon Auth JWT verified via JWKS + `email_verified` + `board_members` / `SUPERADMIN_USER_IDS` / `SUPERADMIN_EMAILS` lookup).
> In addition, Postgres Row-Level Security is enabled across all 11 `public` tables with `corkfolk_current_user()` (`current_setting('app.current_user_id', true)`) and a non-owner `corkfolk_app` role (`SET LOCAL ROLE corkfolk_app`) enforcing `SELECT` / `INSERT` / `UPDATE` / `DELETE` isolation:
> - Under `corkfolk_app`, anonymous reads are strictly scoped to `visibility = 'public'` + `status = 'active'` boards and `status = 'published'` stories; `unlisted`/`private` boards, `consent_records`, `invite_links`, `audit_log`, `platform_alerts`, and `platform_audit_log` are inaccessible without matching membership.
> - `unlisted` boards are served exclusively through `GET /api/boards/:slug` (exact `slug` match).

---

## 4. Demo Seed Script (`scripts/seed-from-stories-js.mjs`)

- Reads `public/stories.js` (`BOARD`, `PROGRAM`, `CITIES`, `getStoryMeta`) and supports `--dry-run` (zero DB dependency) or live upsert into Neon Postgres when `DATABASE_URL` and `SEED_OWNER_USER_ID` are set.
