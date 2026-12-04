<p align="center"><img src="../brand/corkfolk-wordmark.svg" alt="Corkfolk" height="36"></p>

# Corkfolk — Technical Architecture

> **Status:** Architecture blueprint for transitioning Corkfolk from a static demo (`public/stories.js`) into a free-to-start, secure, multi-tenant product.

---

## 1. Product Summary & Design Goals

Corkfolk turns a group's real voices (short quotes, photos, and YouTube clips) into two synchronized surfaces:
- **The Board** (`board.html`): a warm, tactile cork board with pan/zoom, grid toggle, role/region/search filters, and full-story reader.
- **The Map** (`map.html`): an indigo D3 world map anchoring every story to the country or city pin where it happened.

### Architecture Principles
1. **$0 to launch, zero lock-in to scale:** Start strictly on free tiers with no credit card required; keep every interface clean so heavy components (e.g., object storage) can move without rewriting app logic.
2. **Database-enforced multi-tenancy:** Access control lives in PostgreSQL Row-Level Security (RLS) and server functions—never only in client UI checks.
3. **Consent-first data model:** Story content is public/unlisted per board visibility; personal consent records (`consent_records`) stay private to board owners/editors.
4. **Preserve Corkfolk's lightweight frontend:** Keep static HTML + vanilla ES modules (bundled by Vite) and preserve offline/demo fallback via `public/stories.js`.

---

## 2. Chosen Stack & Scaling Path

| Layer | Day-1 Stack ($0 Free Tier) | Why this choice | Scale-up Path |
|-------|---------------------------|-----------------|---------------|
| **Frontend & CDN** | **Netlify** (existing `netlify.toml`) + **Vite** multi-page build | Already deployed; global CDN; instant previews; Forms already live | Netlify Pro or Cloudflare Pages; zero rewrite |
| **Serverless API** | **Netlify Functions** (Node/TypeScript) | Same repo & origin (`/api/*` via `netlify.toml` redirects), no CORS headaches, 125k free req/mo | Move high-volume endpoints to Cloudflare Workers or Node container |
| **Database** | **Supabase PostgreSQL** (Free: 500 MB DB, unlimited API requests, RLS built-in) | Relational multi-tenancy (`boards`, `roles`, `stories`, `consent_records`), ACID transactions, strict RLS. Note: Free tier pauses after ~7 days of DB inactivity—schedule a `GET /api/health` keep-alive ping or upgrade to Pro before public launch. | Standard Postgres: upgrade Supabase Pro ($25/mo) or migrate to Neon / RDS |
| **Authentication** | **Supabase Auth** (Free: 50k MAUs, passwordless magic links + Google OAuth) | Battle-tested magic links & OAuth without writing token/reset flows | Keep Supabase Auth or swap JWT verifier |
| **Media Storage** | **Supabase Storage** behind `StorageAdapter` (Free: 1 GB storage, 5 GB egress) | $0, no card needed on Day 1; signed upload URLs | Swap `StorageAdapter` to **Cloudflare R2** ($0 egress) + Cloudflare Images/CDN |
| **Image Processing** | **Netlify Function** (`sharp` WASM / `sharp` native) or client pre-resize + server verify | Strips EXIF/GPS metadata, enforces 5 MB limit, converts to WebP (`w1200` + `w480` thumb) | Offload to R2 + Workers Image Resizing or async queue |
| **Bot / Abuse Defense** | **Cloudflare Turnstile** (free) + **Upstash Redis** free tier (or DB token-bucket) | Protects anonymous invite-link submissions & `/api/boards` creation | Upgrade rate-limit store as traffic grows |
| **Analytics** | **GoatCounter** (already integrated, cookie-free) | Respects existing `privacy.html` commitments | Keep as-is |

---

## 3. High-Level System Diagram

```
┌──────────────────────────────────────────────────────────────────────────┐
│                          Browser (Static + Vanilla JS)                   │
│  index.html   create.html   login.html   submit.html   admin.html        │
│  board.html   map.html      guide.html   privacy.html  terms.html        │
└──────┬─────────────────────────────┬──────────────────────────┬──────────┘
       │ GET /api/boards/:slug       │ POST /api/stories        │ Signed PUT
       │ (JSON: BOARD + PROGRAM)     │ POST /api/media/finalize │ (image ≤5MB)
       ▼                             ▼                          ▼
┌─────────────────────────────────────────────┐      ┌─────────────────────┐
│        Netlify Edge / Functions (/api/*)    │      │   Object Storage    │
│  • JWT + Role Guard (Owner / Editor)        │─────▶│  Day 1: Supabase    │
│  • Invite-Token + Turnstile Guard           │      │  Scale: Cloudflare  │
│  • Sharp EXIF Strip + WebP Resize           │      │         R2          │
│  • YouTube URL / Drive Link Validator       │      └─────────────────────┘
└──────────────────────┬──────────────────────┘
                       │ Service Role (Admin Ops) / User JWT (RLS)
                       ▼
┌──────────────────────────────────────────────────────────────────────────┐
│                     Supabase (Postgres + RLS + Auth)                     │
│  users (auth.users) │ boards │ board_roles │ board_members │ invite_links│
│  stories (draft/pending/published) │ story_media │ consent_records       │
└──────────────────────────────────────────────────────────────────────────┘
```

---

## 4. Tenancy & URL Routing

Each board gets a unique URL-safe `slug` (e.g., `acme-2026`, `silva-family`):
- **Clean share links** via `netlify.toml` rewrites:
  - `/b/:slug` → `/board.html?b=:slug`
  - `/b/:slug/map` → `/map.html?b=:slug`
  - `/b/:slug/submit/:token` → `/submit.html?b=:slug&t=:token`
  - `/b/:slug/admin` → `/admin.html?b=:slug`
- **Demo fallback:** Opening `board.html` or `map.html` with no `?b=` parameter continues loading `public/stories.js` offline or online, preserving zero-backend local previews.

### Board Visibility Modes
| Mode | Who can view Board & Map | Indexed by search engines |
|------|--------------------------|---------------------------|
| `public` | Anyone with the URL | Only if `allow_indexing = true` |
| `unlisted` (default) | Anyone with the link (or optional board passcode) | Never (`X-Robots-Tag: noindex`) |
| `private` | Signed-in `board_members` only | Never |

---

## 5. Security Architecture

1. **Row-Level Security (RLS) everywhere:** Every table in `public` schema has `ALTER TABLE ... ENABLE ROW LEVEL SECURITY`. Direct `anon` reads are strictly limited to `boards` with `visibility = 'public'` and their `status = 'published'` stories. `unlisted` and `private` boards have **no** direct `anon` `SELECT` policy (preventing enumeration via the public Supabase key); `unlisted` boards are served exclusively through `GET /api/boards/:slug` (Netlify Function using Service Role on exact `slug` match).
2. **Private consent isolation:** `consent_records` and `audit_log` are readable *only* by `owner` and `editor` members of that board—never serialized in `/api/boards/:slug`.
3. **EXIF & location scrubbing:** Uploaded photos often carry GPS coordinates and camera serial numbers. Server processing strips all EXIF/IPTC/XMP metadata before storing the final WebP/JPEG variants.
4. **Strict media & XSS hardening:**
   - Upload validation checks magic bytes (`JPEG`, `PNG`, `WebP`, `GIF`), not just `Content-Type` or filename.
   - Server enforces `MAX_UPLOAD_BYTES = 5 * 1024 * 1024` via signed upload policy + finalize verification.
   - Only `https:` URLs and validated YouTube video IDs (`[\w-]{11}`) are persisted. Client continues escaping all user text (`esc()`).
5. **Contributor invite-link abuse protection:**
   - Invite links carry a cryptographic random token (`invite_links.token_hash`), optional expiration, optional max-submissions cap, and revocability.
   - Submissions from invite links always enter `status = 'pending_review'`—never auto-published—and require Cloudflare Turnstile verification + per-IP/per-token rate limiting.
6. **Security headers (`netlify.toml`):** Enforce `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy`.

---

## 6. Sub-Documents Index

- [DATABASE.md](./DATABASE.md) — Postgres tables, indexes, RLS policies, and migration plan.
- [API-SPEC.md](./API-SPEC.md) — Netlify Functions API contract and error model.
- [MEDIA-AND-CONSENT.md](./MEDIA-AND-CONSENT.md) — Image resize/EXIF pipeline, YouTube rules, consent & takedown workflow.
- [FRONTEND-MIGRATION.md](./FRONTEND-MIGRATION.md) — Refactoring static HTML/JS into shared modules + new pages.
- [EXECUTION-PLAN.md](./EXECUTION-PLAN.md) — Milestones, parallel subagent plan, and model-tier cost optimization.
