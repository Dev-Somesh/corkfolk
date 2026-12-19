# Corkfolk — Backend API Specification (Netlify Functions + Neon)

All endpoints live under `netlify/functions/` and route via `/api/*` in `netlify.toml`.

---

## 1. Conventions & Auth

- **Auth Header:** `Authorization: Bearer <neon_auth_jwt>` verified via Neon Auth JWKS (`NEON_AUTH_JWKS_URL`) using `jose`.
- **Standard Error Envelope:**
  ```json
  {
    "error": {
      "code": "QUOTA_EXCEEDED",
      "message": "Free plan limit reached (25/25 stories). Upgrade or remove older stories.",
      "details": { "metric": "stories", "used": 25, "limit": 25 }
    }
  }
  ```
- **Quota & 80% Alert Evaluation:** Every story create and media finalize updates board counters (`story_count`, `media_count`, `storage_bytes_used`) in Postgres, enforces plan caps (`402` / `403` `QUOTA_EXCEEDED` when `>= 100%`), and inserts a `platform_alerts` row once when a board or global platform metric crosses `80%` (e.g., 4 GB storage, 4 GB monthly egress, or 800 MB DB).

---

## 2. Public & Editor Endpoints

| Method & Path | Access | Purpose |
|---|---|---|
| `GET /api/health` | Public | Health check + lightweight `SELECT 1` Neon ping |
| `GET /api/boards/:slug` | Public/Unlisted or Member (`private`) | Returns `{ board, program }` matching `public/stories.js` shape; rejects `suspended` boards (`403`); strips private consent fields |
| `POST /api/boards` | Authenticated (`active` account) | Creates board + roles from `BOARD_TEMPLATES` or custom roles; enforces `max_boards` account quota |
| `PATCH /api/boards/:slug` | Board `owner` | Updates title, tagline, visibility, roles, or contact email |
| `GET /api/boards/:slug/admin/stories` | Board `owner`/`editor` | Returns all stories (including `pending_review`/`draft`), consent records summary, invite links, and live `quota` status (`used`, `limit`, `pct`, `warning80`) |
| `POST /api/boards/:slug/invites` | Board `owner`/`editor` | Creates SHA-256 hashed contributor invite link (returns raw token once) |
| `DELETE /api/boards/:slug/invites/:inviteId` | Board `owner`/`editor` | Deactivates invite link |
| `POST /api/media/upload-url` | Board member OR valid invite + Turnstile | Validates quota + 5 MB / MIME limits, creates `story_media` (`pending`), returns short-lived S3 signed PUT URL |
| `POST /api/media/finalize` | Board member OR valid invite | Downloads raw object from S3 storage, verifies magic bytes & `<= 5 MB`, strips EXIF + encodes `display.webp` & `thumb.webp` via `sharp`, deletes raw object, updates `storage_bytes_used`, triggers 80% alerts |
| `POST /api/boards/:slug/stories` | Board member OR valid invite + Turnstile | Checks story quota, stores story + `consent_records` (with `ip_hash`), forces `pending_review` for invite submissions |
| `POST /api/stories/:id/review` | Board `owner`/`editor` | Approves (`published`), edits, or rejects (`rejected`/`archived`); logs to `audit_log` |
| `DELETE /api/stories/:id` | Board `owner`/`editor` | Hard-deletes story, consent record, and purges S3 media objects; decrements board usage counters |

---

## 3. CEO Super Admin Endpoints (`/api/superadmin/*`)

Every endpoint verifies a valid Neon Auth JWT **and** checks that `user.email` is in `SUPERADMIN_EMAILS` (case-insensitive) server-side. Any other caller receives `403 FORBIDDEN`. Every mutation logs to `platform_audit_log`.

- **`GET /api/superadmin/overview`**:
  - Platform-wide totals: active/suspended/banned accounts, total boards by plan (`free`/`pro`/`custom`), total stories, total S3 storage bytes used, estimated monthly egress bytes, Postgres DB size (`pg_database_size`), `80%` threshold warnings, and unacknowledged `platform_alerts`.
- **`GET /api/superadmin/users?q=&status=&plan=`**:
  - Lists all platform accounts (`accounts`), their boards summary, storage used, story counts, and created/updated timestamps.
- **`GET /api/superadmin/boards?q=&status=&visibility=`**:
  - Lists all boards across all companies/users with owner details, quota usage %, and moderation status.
- **`PATCH /api/superadmin/users/:userId`**:
  - Update `plan_tier` (`free` | `pro` | `custom`), `status` (`active` | `suspended` | `banned`), `billing_ref`, or per-account quota overrides (`max_boards`, `max_stories_per_board`, `max_media_per_board`, `max_storage_bytes`, `max_editors_per_board`).
- **`PATCH /api/superadmin/boards/:boardId`**:
  - Suspend/unsuspend a board (`status`), toggle `allow_indexing`, or adjust board ownership.
- **`DELETE /api/superadmin/stories/:storyId`**:
  - Emergency platform-wide takedown: hard-deletes story + consent record + S3 media objects and records reason in `platform_audit_log`.
- **`POST /api/superadmin/alerts/:alertId/ack`**:
  - Marks an 80% capacity/quota alert as acknowledged.
