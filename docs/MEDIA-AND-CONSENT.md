# Corkfolk — Media Pipeline & Consent Architecture

---

## 1. Media Pipeline (S3-Compatible: Neon Object Storage Day 1 → Cloudflare R2 at Scale)

### Constraints
- **Max raw upload size:** `5 MB` (`5,242,880` bytes) enforced in client UI (`src/lib/upload.js`), S3 presigned `Content-Length` bounds, and re-verified in `POST /api/media/finalize`.
- **Accepted input formats:** JPEG (`image/jpeg`), PNG (`image/png`), WebP (`image/webp`), GIF (`image/gif`).
- **Output variants generated on finalize (`sharp`):**
  - `display`: max `1400px` longest edge, WebP quality `82`.
  - `thumb`: max `640px` wide, WebP quality `78`.
  - **Animated GIF decision (v1):** `sharp` converts uploaded GIFs to static WebP (`display.webp` / `thumb.webp`) in v1 to keep card payloads small and predictable.
- **Metadata stripping:** `sharp(buf).rotate()` auto-orients pixels before encoding to WebP, stripping all EXIF/GPS/XMP/ICC metadata.

### Storage Adapter Interface (`netlify/functions/_lib/storage.ts`)
Uses `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner` so **one S3-compatible implementation** works identically against:
- **Day 1 ($0, no card):** **Neon Object Storage** (`STORAGE_S3_ENDPOINT`, `STORAGE_BUCKET`, `5 GB` free).
- **Scale ($0 unlimited egress):** **Cloudflare R2** (`R2` S3 endpoint, `10 GB` free, `$0` egress) — swapped purely via env vars without code changes.

```ts
export interface StorageAdapter {
  createSignedUploadUrl(key: string, contentType: string, byteSize: number): Promise<{ url: string; expiresAt: string }>;
  getObjectBuffer(key: string): Promise<Buffer>;
  putPublicObject(key: string, body: Buffer, contentType: string, cacheControl: string): Promise<string>;
  deleteObjects(keys: string[]): Promise<void>;
}
```

### Quota & 80% Egress Guard
- Every finalized image increments `boards.storage_bytes_used` and `boards.media_count` inside a DB transaction.
- When `SUM(story_media.processed_bytes)` hits `80%` of `PLATFORM_STORAGE_CAP_BYTES` (4 GB of 5 GB), or estimated monthly egress hits `80%` of 5 GB, `platform_alerts` records a warning visible in `superadmin.html`.

### Video Policy (v1)
- Direct video uploads are out of scope for v1. Users paste YouTube links (`youtube.com/watch?v=`, `youtu.be/`, `youtube.com/shorts/`), validated to an 11-char ID and embedded via `https://www.youtube-nocookie.com/embed/{id}?rel=0`.

---

## 2. Digital Consent & Takedown Workflow

- **Public story payload** (`stories`): only `byline` (e.g., `"Ada K., Lisbon"`), `quote`, `teaser`, `full_story`, `role_slug`, `place_name`, `region`, `media`.
- **Private consent payload** (`consent_records`, accessible only to board `owner`/`editor` and CEO Super Admin takedown audits): `subject_name`, `contact_email`, `is_minor`, `guardian_confirmed`, `checklist`, `consent_version`, `ip_hash` (salted SHA-256).
- **GDPR Note on `ip_hash`:** Salted `ip_hash` is still personal data under GDPR. `privacy.html` must explicitly disclose `ip_hash` collection, its purpose (abuse prevention & consent verification), and its retention period (purged when the story is deleted or anonymized after 12 months).
- **Right to Edit or Remove:** Board owners/editors and the CEO Super Admin can hard-delete any story (`DELETE /api/stories/:id` or `/api/superadmin/stories/:id`), immediately purging S3 media objects and decrementing board storage counters.
