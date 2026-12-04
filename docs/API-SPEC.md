# Corkfolk — Backend API Specification (Netlify Functions)

All endpoints live under `netlify/functions/` and are routed via `netlify.toml`:
```toml
[[redirects]]
  from = "/api/*"
  to = "/.netlify/functions/:splat"
  status = 200
```

---

## 1. Conventions

- **Auth header:** `Authorization: Bearer <supabase_access_token>` for owner/editor endpoints.
- **Content-Type:** `application/json; charset=utf-8`
- **Standard Error Envelope:**
  ```json
  {
    "error": {
      "code": "VALIDATION_ERROR",
      "message": "Human-readable explanation.",
      "details": { "field": "quote" }
    }
  }
  ```
- **Rate Limits:**
  - `POST /api/boards`: max 5 boards/hour per user.
  - `POST /api/boards/:slug/submit`: max 10 submissions/hour per IP + Turnstile token check.
  - `POST /api/media/upload-url`: max 15 uploads/hour per IP or 30/hour per user.

---

## 2. Public Read Endpoints

### `GET /api/boards/:slug`
Returns the board configuration and published stories formatted to match Corkfolk's existing `BOARD` + `PROGRAM` contract so `board.html` and `map.html` consume it with minimal refactoring.

- **Auth:** None for `public`/`unlisted`; Bearer JWT required for `private` boards.
- **Caching:** `Cache-Control: public, max-age=60, stale-while-revalidate=300` for `public`/`unlisted`; `private, no-store` for `private`.
- **Response `200`:**
  ```json
  {
    "board": {
      "id": "uuid",
      "slug": "acme-2026",
      "title": "Acme Stories",
      "template": "team",
      "tagline": "moments from our team, wherever we work",
      "storyNoun": "team story",
      "mapActiveLabel": "Has stories",
      "mapInactiveLabel": "No stories yet",
      "roles": [
        { "id": "colleague", "label": "Colleague", "plural": "Colleagues", "icon": "💼", "tone": 0 }
      ]
    },
    "program": {
      "India": {
        "iso": "356",
        "region": "Asia",
        "stories": [
          {
            "id": "uuid",
            "q": "Our first offsite. Rain and all.",
            "text": "Short teaser...",
            "full": "Full story...",
            "by": "Priya · Bengaluru",
            "role": "colleague",
            "img": "https://.../thumb.webp",
            "imgFull": "https://.../display.webp",
            "cap": "Team gathering in Bengaluru",
            "video": "https://www.youtube.com/watch?v=...",
            "shape": "shape-postcard",
            "tape": "t1",
            "cardWidth": 240
          }
        ]
      }
    }
  }
  ```
- **Security check:** Never includes `consent_records`, `contact_email`, `ip_hash`, or `draft`/`pending_review` stories.

---

## 3. Onboarding & Board Management (Authenticated)

### `POST /api/boards`
Creates a new board from a `BOARD_TEMPLATES` preset or custom questionnaire answers.
- **Auth:** Required (Supabase JWT).
- **Body:**
  ```json
  {
    "title": "Silva Family Reunion",
    "slug": "silva-family",
    "templateKey": "family",
    "tagline": "our family's stories, pinned where they happened",
    "visibility": "unlisted",
    "roles": [
      { "slug": "elder", "label": "Elder", "plural": "Elders", "icon": "👵", "tone": 0 }
    ]
  }
  ```
- **Response `201`:** `{ "board": { ... }, "url": "/b/silva-family" }`.

### `PATCH /api/boards/:slug`
Updates board title, tagline, visibility, or `roles` (Owner only).

### `POST /api/boards/:slug/invites`
Creates a shareable contributor invite link (`submit.html?b=:slug&t=:rawToken`).
- **Auth:** Owner or Editor.
- **Body:** `{ "label": "2026 Gathering", "expiresInDays": 30, "maxSubmissions": 100 }`
- **Response `201`:** Returns the raw secret token **once** (only `SHA-256(token)` is stored in `invite_links.token_hash`).

### `DELETE /api/boards/:slug/invites/:inviteId`
Deactivates/revokes an invite link immediately (`is_active = false`).

---

## 4. Media Upload Endpoints

### `POST /api/media/upload-url`
Issues a short-lived signed PUT URL for a single photo (`<= 5 MB`).
- **Auth:** Owner/Editor JWT **OR** `{ boardSlug, inviteToken, turnstileToken }`.
- **Body:** `{ "boardSlug": "silva-family", "mimeType": "image/jpeg", "byteSize": 1843200 }`
- **Validations:**
  - `byteSize` must be `1..5242880`.
  - `mimeType` must be one of `image/jpeg`, `image/png`, `image/webp`, `image/gif`.
- **Response `200`:** `{ "mediaId": "uuid", "uploadUrl": "https://...", "expiresAt": "..." }`.

### `POST /api/media/finalize`
Validates uploaded raw file, strips EXIF/GPS, generates `display.webp` + `thumb.webp`, deletes raw file.
- **Body:** `{ "mediaId": "uuid" }`
- **Response `200`:** `{ "mediaId": "uuid", "thumbUrl": "https://...", "displayUrl": "https://...", "width": 1200, "height": 900 }`.

---

## 5. Story Submission, Review & Takedown

### `POST /api/boards/:slug/stories`
Submits a story either as an Editor (`draft` or `published`) or via Invite Link (`pending_review`).
- **Auth:** Editor/Owner JWT **OR** `inviteToken` + `turnstileToken`.
- **Body:**
  ```json
  {
    "inviteToken": "optional-raw-token",
    "turnstileToken": "required-for-invite",
    "roleSlug": "elder",
    "quote": "Same recipe, four generations.",
    "teaser": "...",
    "fullStory": "...",
    "byline": "Ada K., Lisbon",
    "placeName": "Portugal",
    "countryName": "Portugal",
    "countryIso": "620",
    "region": "Europe",
    "mediaId": "uuid-or-null",
    "externalImg": "optional-https-url",
    "photoCaption": "Ada in her kitchen",
    "youtubeUrl": "https://www.youtube.com/watch?v=...",
    "cardShape": "shape-polaroid",
    "consent": {
      "subjectName": "Ada Silva",
      "contactEmail": "ada@example.com",
      "isMinor": false,
      "guardianConfirmed": false,
      "checklist": {
        "shareStory": true,
        "shareName": true,
        "shareMedia": true,
        "reviewedWording": true,
        "noPrivateDetails": true
      }
    }
  }
  ```
- **Server Rules:**
  - Rejects `status: 'published'` unless caller is an authenticated `owner`/`editor` AND `consent.checklist` has all required booleans `true` (plus `guardianConfirmed: true` if `isMinor: true`).
  - Invite submissions force `status = 'pending_review'` and increment `invite_links.submission_count`.

### `GET /api/boards/:slug/admin/stories`
Lists all stories (`pending_review`, `draft`, `published`, `rejected`, `archived`) plus `consent_records` summary (Owner/Editor only).

### `POST /api/stories/:id/review`
Approves (`published`), edits, or rejects (`rejected`/`archived`) a story (Owner/Editor only; writes `audit_log`).

### `DELETE /api/stories/:id`
Permanently deletes a story, its `consent_records`, and purges its `story_media` objects from storage (Owner/Editor only; writes `audit_log`).
