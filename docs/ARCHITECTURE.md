<p align="center"><img src="../brand/corkfolk-wordmark.svg" alt="Corkfolk" height="36"></p>

# Corkfolk — Technical Architecture

> **Status:** Architecture blueprint for transitioning Corkfolk from a static demo (`public/stories.js`) into a $0 no-card-required, secure, multi-tenant SaaS with per-board paywall quotas, 80% capacity alerts, and a CEO Super Admin panel.

---

## 1. Product Summary & Design Goals

Corkfolk turns a group's real voices (short quotes, photos, and YouTube clips) into two synchronized surfaces:
- **The Board** (`board.html`): a warm, tactile cork board with pan/zoom, grid toggle, role/region/search filters, and full-story reader.
- **The Map** (`map.html`): an indigo D3 world map anchoring every story to the country or city pin where it happened.

### Architecture Principles
1. **$0 to launch with NO credit card required, zero lock-in to scale:** Start strictly on Netlify Free + Neon Free (Postgres + Managed Better Auth + 5 GB Object Storage). Keep storage behind an S3-compatible `StorageAdapter` so moving media to Cloudflare R2 ($0 unlimited egress) is a 1-env-var swap once traffic scales.
2. **Quotas + 80% early-warning system:** Protect free infrastructure with per-account/board limits (`free` vs `pro`) and surface automatic 80% alerts in both the board admin (`admin.html`) and the CEO Super Admin control panel (`superadmin.html`) before hitting hard limits.
3. **Database & API enforced multi-tenancy:** Enforce access control via server-verified Neon Auth JWTs, Postgres Row-Level Security (RLS) where applicable, and strict anti-enumeration endpoints (`GET /api/boards/:slug`).
4. **Consent-first data model:** Story content is public/unlisted per board visibility; personal consent records (`consent_records`) stay strictly private to board owners/editors.
5. **Preserve Corkfolk's lightweight frontend:** Static HTML + vanilla ES modules (bundled by Vite) with offline/demo fallback via `public/stories.js`.

---

## 2. Chosen Stack & Scaling Path

| Layer | Day-1 Stack ($0, No Card) | Why this choice | Scale-up Path |
|---|---|---|---|
| **Frontend & CDN** | **Netlify** (`netlify.toml`) + **Vite** multi-page build | Already deployed; global CDN; instant previews; Forms live | Netlify Pro or Cloudflare Pages; zero rewrite |
| **Serverless API** | **Netlify Functions** (Node/TypeScript) | Same origin (`/api/*`), 125k free req/mo, runs native **`sharp`** | Move high-volume APIs to Node container or Workers |
| **Database** | **Neon Postgres** (Free: 1 GB/project, 100 CU-hrs/mo, 100 projects) | Standard PostgreSQL; auto-suspends after 5 min idle and **auto-wakes in ~300–500 ms** (never locks out) | Neon Launch/Scale or any managed Postgres (RDS/Cloud SQL) |
| **Authentication** | **Neon Managed Better Auth** (Free: **60,000 MAUs**) | Built directly into Neon Postgres; magic links + OAuth + JWKS verification with zero user-table plumbing | Self-hosted Better Auth on same Postgres DB |
| **Media Storage** | **Neon Object Storage** (Free: **5 GB**, S3-compatible) behind `StorageAdapter` | $0, no card required; S3 API (`@aws-sdk/client-s3`) | At 80% of Neon's 5 GB/mo egress cap, flip `StorageAdapter` env vars to **Cloudflare R2** ($0 unlimited egress) |
| **Image Processing** | **Netlify Function** (`sharp`) | Strips EXIF/GPS metadata, enforces 5 MB limit, converts to WebP (`display` + `thumb`) | Offload to R2 + CDN transforms |
| **Bot / Abuse Defense** | **Cloudflare Turnstile** (free) + Postgres rate-limit / token bucket | Protects anonymous invite-link submissions & board creation | Redis/Upstash rate-limit store at high traffic |
| **Analytics** | **GoatCounter** (cookieless) | Matches `privacy.html` commitments | Keep as-is |

---

## 3. High-Level System Diagram

```
┌────────────────────────────────────────────────────────────────────────────┐
│                           Browser (Static + Vanilla JS)                    │
│  index.html    create.html    login.html    submit.html    admin.html      │
│  board.html    map.html       guide.html    superadmin.html                │
└──────┬──────────────────────────────┬──────────────────────────┬───────────┘
       │ GET /api/boards/:slug        │ POST /api/stories        │ Signed S3 PUT
       │ (JSON: BOARD + PROGRAM)      │ /api/superadmin/*        │ (image <= 5MB)
       ▼                              ▼                          ▼
┌───────────────────────────────────────────────┐     ┌───────────────────────┐
│        Netlify Functions (/api/*)             │     │   S3 StorageAdapter   │
│  • Neon Auth JWKS Verify (Owner / Editor)     │────▶│  Day 1: Neon Storage  │
│  • Super Admin Allowlist + Audit Log          │     │  Scale: Cloudflare R2 │
│  • Quota & 80% Usage Alert Engine             │     └───────────────────────┘
│  • Invite-Token + Turnstile Guard             │
│  • Sharp EXIF Strip + WebP Resize             │
└──────────────────────┬────────────────────────┘
                       │ @neondatabase/serverless (DATABASE_URL)
                       ▼
┌────────────────────────────────────────────────────────────────────────────┐
│                   Neon (Lakebase Postgres + Managed Better Auth)           │
│  neon_auth.user │ accounts / plans │ boards │ board_roles │ board_members  │
│  invite_links │ stories │ story_media │ consent_records │ platform_alerts  │
└────────────────────────────────────────────────────────────────────────────┘
```

---

## 4. Tenancy, Quotas & CEO Super Admin

### Board Slugs & Clean URLs (`netlify.toml` rewrites)
- `/b/:slug` → `/board.html?b=:slug`
- `/b/:slug/map` → `/map.html?b=:slug`
- `/b/:slug/submit` → `/submit.html?b=:slug`
- `/b/:slug/admin` → `/admin.html?b=:slug`
- `/superadmin` → `/superadmin.html` (`noindex, nofollow`)
- Demo fallback: `board.html` / `map.html` without `?b=` still load `public/stories.js` offline.

### Per-Account Quotas & 80% Warning System
| Plan Tier | Boards / Account | Stories / Board | Uploaded Photos / Board | Storage Cap / Board | Editors / Board |
|---|---|---|---|---|---|
| `free` (default) | 1 | 25 | 25 (resized WebP) | 25 MB | 2 |
| `pro` (paid) | 10 | 500 | 500 | 1 GB | 10 |
| `custom` (CEO override) | Configurable | Configurable | Configurable | Configurable | Configurable |

- **80% User Warning:** When any board reaches `>= 80%` of its story, media, or storage cap, `/api/boards/:slug/admin/stories` flags `quotaWarning: true` so `admin.html` shows an upgrade prompt.
- **80% Platform Alert:** Whenever total platform storage crosses `4 GB` (80% of Neon's 5 GB storage), estimated monthly egress crosses `4 GB` (80% of Neon's 5 GB egress), or Postgres DB size crosses `800 MB` (80% of 1 GB), a row is inserted into `platform_alerts` and surfaced prominently in `superadmin.html`.

### CEO Super Admin Control Panel (`superadmin.html`)
- Accessible **only** to users whose verified Neon Auth email/ID matches `SUPERADMIN_EMAILS` env var (checked server-side on every `/api/superadmin/*` call; returns `403` otherwise).
- Capabilities: platform capacity gauges (DB, storage, egress, 80% alert feed), full user & company/board directory, per-account/board plan & quota overrides, board suspend/unsuspend, user ban/unban, forced story takedown + media purge, and immutable `platform_audit_log`.

---

## 5. Security Architecture

1. **Zero unauthenticated enumeration of unlisted/private boards:** Direct database reads from browsers are disabled or strictly restricted to `visibility = 'public'` + `status = 'published'` rows. `unlisted` and `private` boards are served exclusively through Netlify Functions (`GET /api/boards/:slug` using exact `slug` match after membership/visibility checks).
2. **Private consent isolation:** `consent_records` and `platform_audit_log` are never returned in public/unlisted board payloads.
3. **EXIF & GPS scrubbing:** `sharp().rotate().webp()` auto-orients and strips all EXIF/IPTC/XMP metadata before storing `display.webp` and `thumb.webp`.
4. **Strict upload & XSS hardening:** Server verifies magic bytes (`JPEG`, `PNG`, `WebP`, `GIF`) and `<= 5 MB` in `/api/media/finalize`. Only `https:` URLs and validated 11-char YouTube IDs are stored; client escapes all text (`esc()`).
5. **Contributor invite-link abuse protection:** SHA-256 hashed tokens, expiration, `max_submissions`, Cloudflare Turnstile verification, rate limiting, and mandatory `pending_review` moderation state.
6. **Super Admin isolation:** Every `/api/superadmin/*` request verifies the Neon Auth JWT signature via JWKS (`jose`), checks `SUPERADMIN_EMAILS`, and logs every mutation to `platform_audit_log`.

---

## 6. Sub-Documents Index

- [DATABASE.md](./DATABASE.md) — Neon Postgres schema, plans/quotas, alerts, super-admin audit log, and RLS policies.
- [API-SPEC.md](./API-SPEC.md) — Netlify Functions API contract (public, editor, media, and `/api/superadmin/*`).
- [MEDIA-AND-CONSENT.md](./MEDIA-AND-CONSENT.md) — S3-compatible upload/EXIF pipeline (Neon Storage Day 1 → R2 at scale) and digital consent.
- [FRONTEND-MIGRATION.md](./FRONTEND-MIGRATION.md) — Shared `src/` ES modules, new product pages, and `superadmin.html`.
- [EXECUTION-PLAN.md](./EXECUTION-PLAN.md) — Milestones, parallel subagent schedule, and model-tier cost optimization.
