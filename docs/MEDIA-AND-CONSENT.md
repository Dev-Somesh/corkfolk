# Corkfolk — Media Pipeline & Consent Architecture

---

## 1. Media Pipeline (Photos & Videos)

### Constraints (Matches `board.html` & `FEED-GUIDE.md`)
- **Max raw upload size:** `5 MB` (`5,242,880` bytes) enforced in client UI, on the Storage bucket (`file_size_limit = 5242880`, `allowed_mime_types` restricted to the four image types below), and verified in `POST /api/media/finalize`. (Note: Supabase signed upload URLs do not enforce per-URL `maxBytes`, so bucket-level `file_size_limit` plus server-side finalize verification are mandatory.)
- **Accepted input formats:** JPEG (`image/jpeg`), PNG (`image/png`), WebP (`image/webp`), GIF (`image/gif`).
- **Output variants generated on finalize:**
  - `display`: max `1400px` longest edge, WebP quality `82` (~80–250 KB) — used in story reader modal.
  - `thumb`: `640px` wide (or `480px`), WebP quality `78` (~25–70 KB) — used on Cork Board & Map cards.
  - **Animated GIF decision (v1):** `sharp` converts uploaded GIFs to static WebP (`display.webp` / `thumb.webp`) in v1 to keep card payloads small and consistent. If animated GIFs are desired later, pass `{ animated: true }` to `sharp` and keep animated WebP/GIF output.
- **Metadata stripping:** All EXIF/GPS/XMP/ICC tags stripped by default (`sharp().rotate().webp()` auto-orients pixels before stripping EXIF so portraits never rotate sideways).

### Upload Flow (Two-Step Signed Upload)
Never proxy raw 5 MB multipart uploads directly through serverless JSON bodies if avoidable; use direct-to-object-storage signed URLs:

```
1. Client selects photo (<= 5 MB, allowed MIME)
2. Client calls POST /api/media/upload-url
   - Authenticated editor JWT OR valid invite_link token + Turnstile
   - Server checks board quota & rate limit
   - Server creates `story_media` row (`status = 'pending'`, random UUID key `raw/{board_id}/{media_id}`)
   - Returns short-lived (5 min) signed PUT URL + `media_id`
3. Client uploads raw bytes directly via HTTP PUT to Storage signed URL
4. Client calls POST /api/media/finalize { media_id }
   - Server downloads raw object (or header + stream), verifies magic bytes & <= 5 MB size
   - Strips EXIF, auto-orients, encodes `display.webp` + `thumb.webp`
   - Writes processed objects to `public/{board_id}/{media_id}/display.webp` and `thumb.webp`
   - Deletes `raw/...` object immediately
   - Marks `story_media.status = 'ready'` and returns CDN URLs + width/height
```

### Storage Adapter Interface (R2-Ready)
Wrap all storage calls in `netlify/functions/_lib/storage.ts`:
```ts
export interface StorageAdapter {
  // Note: Bucket policy enforces file_size_limit (5 MB) & allowed_mime_types; finalize re-verifies buffer size & magic bytes.
  createSignedUploadUrl(key: string, contentType: string): Promise<{ url: string; expiresAt: string }>;
  getObjectBuffer(key: string): Promise<Buffer>;
  putPublicObject(key: string, body: Buffer, contentType: string, cacheControl: string): Promise<string>;
  deleteObjects(keys: string[]): Promise<void>;
}
```
- **Day 1 implementation:** `SupabaseStorageAdapter` (free 1 GB bucket, no credit card).
- **Scale implementation:** `R2StorageAdapter` using `@aws-sdk/client-s3` pointed at Cloudflare R2 ($0 egress).

### Orphan & Cleanup Policy
- Daily scheduled function (`netlify/functions/cleanup-media.ts`) purges:
  - `story_media` rows still in `status = 'pending'` older than 1 hour.
  - Storage objects belonging to deleted stories or deleted boards.

### Video Policy (v1)
- Direct video file uploads are **out of scope for v1** (bandwidth/transcoding cost).
- Users paste a YouTube URL (`youtube.com/watch?v=`, `youtu.be/`, `youtube.com/shorts/`).
- Server extracts and stores only the canonical `11`-character `youtube_id`, embeds via `https://www.youtube-nocookie.com/embed/{id}?rel=0`, and uses `https://img.youtube.com/vi/{id}/hqdefault.jpg` as fallback card image when no photo is uploaded.

---

## 2. Digital Consent & Takedown Workflow

Real people's stories require verifiable permission (`docs/FEED-GUIDE.md` §6).

### Data Separation
- **Public story payload** (`stories` table): only `display_name` (e.g. `"Ada K., Lisbon"`), `quote`, `body`, `role_id`, `place_name`, `country_iso`, `region`, `media`.
- **Private consent payload** (`consent_records` table, strictly RLS-restricted to board `owner` & `editor`):
  - `subject_name` (full name if provided privately)
  - `contact_email` (optional, for takedown/confirmation)
  - `is_minor` (`boolean`) & `guardian_name` / `guardian_confirmed` (`boolean`)
  - `checklist` (`jsonb`: `{ share_story, share_name, share_media, reviewed_wording, no_private_details }`)
  - `recorded_at`, `recorded_by_user_id` (or `'invite_submitter'`), `consent_version`, `ip_hash` (salted SHA-256, never raw IP).
  - **GDPR note:** Salted `ip_hash` is still personal data under GDPR. `privacy.html` must explicitly disclose `ip_hash` collection, its purpose (abuse/consent verification), and its retention period (e.g., purged when the story is deleted or anonymized after 12 months).

### Submission & Review States
```
[Invite Contributor] ──submit──▶ pending_review ──(Editor approves)──▶ published
                                      │
                               (Editor requests edit / rejects)
                                      ▼
                                  rejected / archived

[Owner / Editor] ──create──▶ draft  OR  published (requires consent checklist checked)
```

### Right to Edit or Remove (Takedown)
1. **Board Editor / Owner:** Can unpublish (`archived`) or hard-delete (`DELETE /api/stories/:id`) at any time from `admin.html`. Hard delete immediately removes `story_media` objects from storage and records a redaction entry in `audit_log`.
2. **Story Subject Request:** Every public board footer/modal includes a *"Request edit or removal"* link pointing to the board's contact email or a simple takedown request form (`POST /api/takedown-request`) that notifies the board owner immediately.
