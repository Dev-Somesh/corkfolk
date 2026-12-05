---
name: corkfolk-media-consent
description: Corkfolk 5 MB photo upload pipeline, S3 StorageAdapter (Neon Object Storage + R2-ready), Sharp EXIF stripping/WebP resizing, YouTube validation, and digital consent/takedown rules.
---

# Corkfolk Media & Consent Rules

Read `docs/MEDIA-AND-CONSENT.md` before modifying upload or consent logic.

1. **Upload Limits & Magic Bytes:**
   - Enforce `MAX_UPLOAD_BYTES = 5 * 1024 * 1024` (5 MB) in client UI, S3 signed upload bounds, and `POST /api/media/finalize`.
   - Allowed input formats: JPEG, PNG, WebP, GIF. Verify magic bytes on the downloaded buffer in `/api/media/finalize`, not just `Content-Type` header.
2. **EXIF Stripping & Variants:**
   - Use `sharp(buf).rotate()` (auto-orient before stripping metadata) to produce `display.webp` (max 1400px, quality 82) and `thumb.webp` (max 640px, quality 78).
   - v1 decision: uploaded GIFs are converted to static WebP. Delete `raw/...` objects immediately after finalizing.
3. **S3-Compatible Storage Abstraction:**
   - All storage access goes through `StorageAdapter` in `netlify/functions/_lib/storage.ts` using `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`, so Neon Object Storage (Day 1) swaps to Cloudflare R2 ($0 egress) via env vars without code changes.
4. **YouTube, Quotas & Consent:**
   - Extract and persist only the 11-character `youtube_id` (`^[\w-]{11}$`), embed via `youtube-nocookie.com`.
   - Update `boards.storage_bytes_used` and `boards.media_count` on finalize and decrement on delete.
   - Publishing requires a valid `consent_records` checklist (`shareStory`, `shareName`, `shareMedia`, `reviewedWording`, `noPrivateDetails` all `true`, plus `guardianConfirmed: true` when `isMinor` is `true`).
   - Store only salted SHA-256 `ip_hash` (never raw IP), and purge S3 objects + consent records on `DELETE /api/stories/:id` or super-admin takedown.
