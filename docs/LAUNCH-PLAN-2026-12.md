# Corkfolk Launch Plan: Dec 19 - Dec 25, 2026 (Pre-Christmas)

**Prepared:** 19 December 2026  
**Target Milestones:**
- **20 Dec 2026 (Tomorrow):** Social media post goes live for early-access interest (`corkfolk.com` + `marketing/instagram/prelaunch-01.*`).
- **24-25 Dec 2026 (Before Christmas):** Production launch of multi-user + sub-user onboarding on a **$0, free-tier-safe, secure, reliable** stack.

---

## 1. Where We Are (Verified Baseline on `backend-v1`)

- **Build & Test Health (verified 19 Dec 2026):**
  - `npm run typecheck` (`tsc --noEmit`): **0 errors**
  - `npm test` (`vitest run`): **13 test files, 86 tests passing, 0 skipped** (includes Playwright headless smoke tests, 11-page responsive/a11y audit, and live Neon `dev` `FORCE ROW LEVEL SECURITY` tests)
  - `npm run build` (`vite build`): **34 modules -> `dist/` built cleanly**
  - `npm run verify:dry`: env contract `ok: true` (warns only that `TURNSTILE_SECRET_KEY` is unset locally)
- **Completed Backend Hardening (Tracks A1-A4, B1-B2, B4-B6):**
  - Non-owner `corkfolk_app` Postgres role + `FORCE ROW LEVEL SECURITY` across all 11 tables on Neon `dev` (`br-long-rain-be51f7j0`).
  - `get_board_by_slug()` `SECURITY DEFINER` RPC for exact-slug `public`/`unlisted` board reads without leaking `private` boards or `consent_records`.
  - Super-admin endpoints (`superadmin-*.ts`) locked by `SUPERADMIN_USER_IDS` + `email_verified` + `platform_audit_log`.
  - Private `corkfolk-raw` bucket for unstripped uploads; `sharp` EXIF/GPS stripping + WebP resize to `corkfolk-media`; 5 MB signed `content-length` + `HeadObject` pre-check.
  - Hardened CSP, 1-year HSTS, `/api/*` wildcard removed, friendly admin labels.
- **Current Free-Tier Limits (`netlify/functions/_lib/quotas.ts`):**
  - `free` tier: `1` board, `25` stories/board, `25` media/board, `25 MB` storage/board, `2` editors/board.
  - Platform 80% alerts: `4 GB` storage (80% of 5 GB), `4 GB/mo` egress (80% of 5 GB), `800 MB` DB (80% of 1 GB).
- **Current Analytics, SEO & AI GEO:**
  - GoatCounter (`corkfolk.goatcounter.com`) is embedded on `index.html`, `board.html`, `map.html`, `guide.html`, `privacy.html`, `terms.html`.
  - `index.html` has canonical, OG/Twitter tags, `SoftwareApplication` + `FAQPage` JSON-LD.
  - **Gap:** All pages still carry `<meta name="robots" content="noindex, nofollow" />`; `public/sitemap.xml` lists only 4 URLs; no `public/llms.txt` or `public/llms-full.txt`; secondary public pages (`board.html`, `map.html`, `guide.html`, `privacy.html`, `terms.html`) lack full per-page OG/canonical/JSON-LD; GoatCounter lacks custom goal events for early-access conversion.

---

## 2. What Remains (Categorized)

### Category 1: Social Post & Early-Interest Readiness (Due: Tomorrow, 20 Dec)
1. **Verify `index.html` early-access form & social preview (`main`):**
   - Confirm Netlify Form `early-access` submits cleanly, shows confirmation state, and fires a GoatCounter custom event (`early_access_submit`).
   - Verify `public/og-image.jpg` and `og:`/`twitter:` meta tags render cleanly for Instagram/LinkedIn/X link previews.
   - Decide whether `index.html` switches from `noindex` to `index, follow` tomorrow or at Christmas launch (note: social crawlers read OG tags regardless of `noindex`, but Google/AI search engines require `index, follow` + `robots.txt` allow).
2. **Additional social assets (`E2`):** Generate square, Story, and 3-slide carousel variants from `marketing/instagram/prelaunch-01.html`.

### Category 2: Security, Isolation & Free-Tier Reliability (Tracks A5-A6, B3, B7)
1. **A5 - Real-DB integration tests (`tests/integration/*`):** Prove against Neon `dev` that non-members cannot read private boards/consent/pending stories, unlisted boards never appear in lists, editors cannot touch other owners' boards, superadmin endpoints reject non-allowlisted IDs, invite submissions always land as `pending_review`, and `corkfolk_app` cannot read `consent_records` across boards.
2. **B3 - Postgres-backed rate limits + Turnstile on board creation:** Replace in-memory `rateLimitStore` in `netlify/functions/_lib/turnstile.ts` with a Postgres rate-limit table/function so serverless cold starts cannot bypass limits; enforce Turnstile on `boards-create.ts`.
3. **B7 - Unify or sync-test demo core:** Keep `public/demo-board.js` and `public/demo-map.js` in sync with `src/pages/board.js` and `src/pages/map.js` via shared module or automated parity test.
4. **A6 - End-to-end smoke test on Neon `dev`:** Sign in -> create board -> create invite -> submit photo -> review -> publish -> view on Board & Map -> delete -> verify storage purge.

### Category 3: Multi-User & Sub-User Onboarding on Free Tier (Track C, Early-Access Scope)
To launch before Christmas with **multiple users and sub-users under them** while keeping **early onboarding 100% free** and under Neon/Netlify free limits:
1. **C1 - Workspaces & 5-role RBAC migration (`db/migrations/0004_workspaces_rbac.sql`):**
   - Add `workspaces`, `workspace_members` (`owner`, `admin`, `editor`, `contributor`, `viewer`), `board_grants`, and `staff_users` (`super_admin`, `support` keyed by `user_id` `sub`).
   - Backfill a personal workspace for each existing `accounts` row and migrate `board_members` cleanly.
   - Add `has_workspace_role(workspace_id, min_role)` RLS helper with `FORCE ROW LEVEL SECURITY`.
2. **C2 - Centralized policy engine (`_lib/policy.ts`):**
   - Implement `can(user, action, resource)` for every row in `docs/RBAC-AND-PLANS.md` Section 2, with full unit + integration tests.
3. **C3 - Data-driven plans & limits (`db/migrations/0005_plans_entitlements.sql` + `_lib/entitlements.ts`):**
   - Add `plans` (`free`, `plus`, `team`, `org`), `plan_entitlements`, and `usage_counters`.
   - Keep **all early-access signups on `free`** (or a `founder_early` / `free` tier capped safely within Neon's 1 GB DB + 5 GB storage/egress limits) with `withinLimit()` checks + 80%/100% `platform_alerts`.
   - **Defer `C4` (Stripe/Razorpay checkout & webhooks) to post-Christmas Phase 2** so Day-1 early onboarding is 100% free with zero billing attack surface or PCI/webhook delay.
4. **C5 - Workspace & Member Management UI (`src/pages/` + `vite.config.js`):**
   - Workspace switcher, member invite/role management (`admin` / `editor` / `contributor` / `viewer`), plan & usage meter, and read-only grace-state banner.
5. **C6 - Update `docs/architecture-map.html`:** Add "Workspaces & roles" and "Plans & limits" lanes.

### Category 4: Traffic Handling, Caching & Egress Protection (New Track G1-G2)
1. **G1 - CDN & HTTP Caching (`boards-get.ts`, `netlify.toml`):**
   - For `visibility = 'public'` boards in `boards-get.ts`, return `Cache-Control: public, max-age=60, stale-while-revalidate=300` (and `Netlify-CDN-Cache-Control` if applicable) so viral social traffic hits Netlify's edge CDN instead of waking Neon Postgres or burning Netlify Function invocations.
   - For `unlisted` and `private` boards, strictly enforce `Cache-Control: private, no-store`.
   - Add long-lived immutable caching (`max-age=31536000, immutable`) for Vite-hashed `/assets/*` and `/vendor/*` in `netlify.toml`.
2. **G2 - Connection & Egress Guardrails:**
   - Verify all functions use Neon pooled `DATABASE_URL`, short transactions, and `egress_bytes_month` tracking; confirm 80% alerts trigger before hitting 5 GB/mo Neon storage/egress or 1 GB DB.

### Category 5: Analytics, SEO & AI GEO (New Track G3-G5)
1. **G3 - GoatCounter Event Tracking:**
   - Keep cookieless GoatCounter; add lightweight `window.goatcounter?.count(...)` event hooks for key funnel actions (`early-access-submit`, `demo-board-open`, `demo-map-open`, `board-create`, `story-submit`) without any PII.
2. **G4 - Technical SEO & Structured Data:**
   - Add per-page `<link rel="canonical">`, `og:*`, `twitter:*`, and JSON-LD (`HowTo` on `guide.html`, `WebApplication`/`Map` metadata on `board.html` and `map.html`) on all public pages.
   - Expand `public/sitemap.xml` to include `/privacy.html` and `/terms.html` with `<lastmod>`.
   - Prepare launch switch (`F4`): remove `noindex, nofollow` from public pages (`index.html`, `board.html`, `map.html`, `guide.html`, `privacy.html`, `terms.html`) while keeping `noindex, nofollow` + `X-Robots-Tag: noindex` on `login.html`, `create.html`, `submit.html`, `admin.html`, `superadmin.html`.
   - Update `public/robots.txt` to explicitly disallow `/admin.html`, `/superadmin`, `/login.html`, `/create.html`, `/submit.html`, `/api/` while allowing public pages and AI search bots (`GPTBot`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`).
3. **G5 - AI GEO (`public/llms.txt` & `public/llms-full.txt` + FAQ alignment):**
   - Create `public/llms.txt` (concise product summary, key URLs, use cases, privacy/consent model, free early-access details) and `public/llms-full.txt` (full feature/architecture/FAQ reference for LLM crawlers).
   - Update `index.html` `FAQPage` JSON-LD and visible FAQ copy (`E3`) so it accurately describes live early access and free-tier onboarding instead of "coming soon / demo only".

### Category 6: Legal, Production Env & Launch Cutover (Tracks E1, F1-F4)
1. **E1:** Human review of `privacy.html`, `terms.html`, `guide.html` against live backend behavior (`accounts`, `consent_records`, `ip_hash`, Sharp EXIF stripping, GoatCounter, Turnstile).
2. **F1-F4:** Merge `backend-v1` -> `main`, configure Netlify prod env vars (prod `DATABASE_URL`, Neon Auth URLs, `SUPERADMIN_USER_IDS`, Turnstile keys, `IP_HASH_SALT`, `MEDIA_TOKEN_SECRET`, storage keys, never `CORKFOLK_DEV`), run Neon `prod` migrations, and flip `noindex` on public pages.

---

## 3. Subagent Team & AI Model Cascading Assignment

Using the 3-tier model cascade (`flash_lite` -> `flash` -> `pro`/`inherit`) with strict file ownership:

| Wave | Subagent Role | Model Tier | Assigned Tasks | Owned Files |
|---|---|---|---|---|
| **Wave 1** (Immediate — Parallel) | **Subagent 1: DB & Security Verifier** | `pro` / `inherit` | **A5** (Neon `dev` integration tests), **B3** (Postgres rate limits + Turnstile on `boards-create.ts`) | `tests/integration/*`, `netlify/functions/_lib/turnstile.ts`, `netlify/functions/_lib/quotas.ts`, `netlify/functions/boards-create.ts`, `db/migrations/0004_rate_limits.sql` (or combined) |
| **Wave 1** (Immediate — Parallel) | **Subagent 2: Traffic, SEO & AI GEO Engineer** | `flash` | **G1** (CDN `Cache-Control` in `boards-get.ts` & `netlify.toml`), **G3** (GoatCounter funnel events), **G4** (per-page SEO/canonical/JSON-LD, `sitemap.xml`, `robots.txt`), **G5** (`public/llms.txt`, `public/llms-full.txt`) | `netlify/functions/boards-get.ts`, `netlify.toml`, `public/robots.txt`, `public/sitemap.xml`, `public/llms.txt`, `public/llms-full.txt`, `<head>` of `board.html`, `map.html`, `guide.html`, `privacy.html`, `terms.html` |
| **Wave 1** (Immediate — Parallel) | **Subagent 3: Demo Parity & Social Assets** | `flash_lite` | **B7** (sync test or shared core for `public/demo-*.js`), **E2** (Instagram square, Story, 3-slide carousel from `prelaunch-01.html`) | `tests/demo-parity.test.ts` (or `public/demo-*.js`), `marketing/instagram/*` |
| **Wave 2** (After A5 + Owner Decisions D1/D4) | **Subagent 4: RBAC & Entitlements Architect** | `pro` / `inherit` | **C1** (`workspaces`, `workspace_members`, `board_grants`, `staff_users`, RLS), **C2** (`_lib/policy.ts` + permission matrix tests), **C3** (`plans`, `plan_entitlements`, `usage_counters`, `_lib/entitlements.ts`) | `db/migrations/0005_*.sql`, `db/migrations/0006_*.sql`, `netlify/functions/_lib/policy.ts`, `netlify/functions/_lib/entitlements.ts`, `tests/rbac-policy.test.ts` |
| **Wave 2** (Parallel after C1 schema) | **Subagent 5: Workspace & Onboarding UI Builder** | `flash` | **C5** (workspace switcher, member invites/roles UI, free-tier usage meter), **E3** (landing FAQ update in `index.html`) | `src/pages/*`, `vite.config.js`, new workspace HTML pages, `index.html` FAQ |
| **Wave 2** (Parallel) | **Subagent 6: Architecture Docs Updater** | `flash_lite` | **C6** (add Workspaces & Plans lanes to `docs/architecture-map.html`) | `docs/architecture-map.html` |
| **Wave 3** (Pre-Launch Cutover) | **Coordinator / Security Auditor** | `pro` / `inherit` | **A6** (live E2E smoke on `dev`), **F1-F4** (after owner approval of E1 & Track D) | Full repo verification, `main` merge, Neon `prod` migration |

---

## 4. Owner Decisions (19 Dec)

1. **Confirmed (`Free-Tier Early-Access Limits`):** Keep `1` board / `25` stories / `25` photos / `25 MB` storage, expand workspace seats to `5` sub-users (`owner`/`admin`/`editor`/`contributor`/`viewer`), and allow `1` active invite link (`D4`) on the Free tier.
2. **Confirmed (`Paid Billing C4`):** Defer Stripe/Razorpay checkout to post-Christmas Phase 2 so Day-1 early onboarding is 100% free.
3. **Open (`Google Search Visibility`):** Should `corkfolk.com` show up in Google search results starting tomorrow (20 Dec) when you post on social media, or stay hidden from Google until the Christmas launch? (Social media link previews like Instagram/LinkedIn still work either way.)
