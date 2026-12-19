# Corkfolk: open assignments

Last updated 19 December 2026. This is the single task list for every agent. Update it when you
finish something: tick the box, add the commit hash and a one-line note.
See `docs/LAUNCH-PLAN-2026-12.md` for the Dec 20 social post & Dec 25 Christmas launch schedule.

**Before starting any task:** read `CLAUDE.md`, `README.md`, and the doc listed on the task.
Work on branch `backend-v1` unless the task says `main`. `main` deploys straight to
https://corkfolk.com, so never push unfinished backend work there.

---

## Rules for parallel agents

1. **One owner per file at a time.** Each task lists the files it owns. Don't edit a file owned
   by another task that is in progress. If you must, stop and write a note under that task.
2. **Respect dependencies.** A task marked "needs: A2" doesn't start until A2 is ticked.
3. **Secrets:** read the dev `DATABASE_URL` and other values from `.env.local` through the
   environment. Never print, log, commit or paste them. `.env.local` is gitignored; keep it so.
4. **Neon:** use the **dev** branch only. Never run migrations or tests on **prod** (task F3 is
   the only exception, and only after the owner says go).
5. **Netlify CLI** on this Mac is logged in to the owner's *work* account. Don't run
   `netlify deploy` or `npm run deploy:preview`. Corkfolk deploys through GitHub.
6. **Small commits** as `Dev-Somesh <itdeveloper06@gmail.com>`, one task per commit, message
   starting with the task id (for example `A2: ...`). Run `npm run build`, `npm run typecheck` and
   `npm test` before each commit.
7. **House style for anything a person reads:** plain, warm language, no em dashes, no other
   organisation's branding, `noindex` stays on.
8. When you finish, append a short entry to `docs/WORKLOG-<date>.md`.

---

## Track A: make backend-v1 safe (do first, mostly in order)

- [x] **A1. Commit the current must-fix changes.** (`8130f6e`: super-admin by `SUPERADMIN_USER_IDS` only, `email_verified` defaults to `false`, `SET LOCAL ROLE corkfolk_app`, `FORCE ROW LEVEL SECURITY` in `0002_rls.sql`, live Neon `dev` RLS tests.)
  Owns: the files currently modified. Needs: nothing.

- [x] **A2. Unlisted share links.** (`30ac12e`: added `public.get_board_by_slug(p_slug)` `SECURITY DEFINER` RPC in `db/migrations/0003_unlisted_board_rpc.sql`, wired exact-slug lookups in `netlify/functions/boards-get.ts`, and added `tests/boards-get-unlisted.test.ts`.)
  Owns: `db/migrations/0003_*.sql`, `netlify/functions/boards-get.ts`. Needs: A1.

- [x] **A3. Super-admin under RLS.** (`234c17c`: all 5 `superadmin-*.ts` endpoints verify `verifyBearerToken` + `isSuperAdminUser()` before opening `withServiceContext`, enforce active account, and audit all mutations to `platform_audit_log`; tested in `tests/superadmin-rls.test.ts`.)
  Owns: `netlify/functions/superadmin-*.ts`. Needs: A1. Can run alongside A2.

- [x] **A4. Migrate Neon dev.** (Applied `0001_init.sql`, `0002_rls.sql`, and `0003_unlisted_board_rpc.sql` to Neon `dev` branch `br-long-rain-be51f7j0`; all 13 suites / 86 tests including live `dev` RLS pass.)
  Owns: nothing in git. Needs: A2.

- [x] **A5. Real-database tests** against Neon dev (`tests/integration/dev-rls.test.ts`, 7/7 passing; uncovered and fixed real-DB `corkfolk_app` RLS bugs in `_lib/auth.ts`, `stories-submit.ts`, and `media-upload-url.ts`).

  Owns: `tests/integration/*`. Needs: A3, A4.

- [x] **A6. End-to-end smoke test on dev:** (Verified all 10 steps on Neon `dev` + Neon Object Storage in `docs/WORKLOG-2026-12-19.md`; caught that `corkfolk-raw` bucket is not provisioned on Neon `dev`, so either provision `corkfolk-raw` or set `STORAGE_RAW_BUCKET=corkfolk-media` in Netlify env before launch.)
  Needs: A5.

## Track B: remaining hardening (parallel with Track A, different files)

From the 5 Dec review. Some may already be done in commit `3b09ed2`. Verify first, then
fix or tick.

- [x] **B1. Raw uploads not public.** (`e56bfb5`: added private `corkfolk-raw` bucket in `neon.ts` and routed `raw/` keys to `rawBucket` in `netlify/functions/_lib/storage.ts`; tested in `tests/storage-raw-bucket.test.ts`.)
  Owns: `neon.ts`, `netlify/functions/_lib/storage.ts`.
- [x] **B2. Enforce the 5 MB limit at upload time** (`af7d04e`: signed `content-length` bounds + `HeadObjectCommand` pre-check in `netlify/functions/_lib/storage.ts` and `media-upload-url.ts` before download; tested in `tests/storage-raw-bucket.test.ts`.) Owns: `_lib/storage.ts`, `media-upload-url.ts`.
  Needs: B1, because they share `_lib/storage.ts`.
- [x] **B3. Rate limits in Postgres,** not in function memory. (`db/migrations/0004_rate_limits.sql`, `consumeRateLimit` in `_lib/turnstile.ts`, Turnstile + rate limits on `boards-create.ts`, `pruneExpiredRateLimits` in `cleanup-media.ts`.)
  Owns: `_lib/turnstile.ts`, `_lib/quotas.ts`, `boards-create.ts`.
- [x] **B4. Security headers.** (`4b02ecb`: added `script-src`, `img-src`, and `connect-src` to CSP, set HSTS to 1 year, and removed `/api/*` wildcard exposure of `cleanup-media` in `netlify.toml`.)
  Owns: `netlify.toml`.
- [x] **B5. Small consistency fixes.** (`ac41c17`: blocked role deletion when stories exist in `boards-patch.ts`, added owner quota check on transfer in `superadmin-boards.ts`, reactivated suspended boards on unban in `superadmin-users.ts`, added 12-month `ip_hash` anonymisation in `cleanup-media.ts`, and logged 500 errors in `_lib/http.ts`; tested in `tests/b5-consistency.test.ts`.)
- [x] **B6. Friendly admin labels.** (`6cdbe77`: replaced raw `pending_review`, role slugs, and consent checklist keys with friendly labels in `src/pages/admin.js` and `guide.html`.)
- [x] **B7. One demo core.** (`tests/demo-parity.test.ts`, 5/5 passing, verifying parity between `public/demo-*.js` and `src/pages/*.js`.)

## Track C: workspaces, roles and plans (after Track A)

Design: `docs/RBAC-AND-PLANS.md`. **Blocked until the owner answers the decisions in Track D.**

- [x] **C1. Workspaces and roles in the database.** (`db/migrations/0005_workspaces_rbac.sql` applied to Neon `dev`: `workspaces`, `workspace_members`, `board_grants`, `staff_users`, `has_workspace_role()`, `FORCE ROW LEVEL SECURITY`.)
  Owns: `db/migrations/0004_*.sql`. Needs: A5.
- [x] **C2. Permission checks.** (`netlify/functions/_lib/policy.ts` `can()` + `workspaces.ts` + `tests/rbac-policy.test.ts` & `tests/workspaces-api.test.ts`.)
  Owns: `netlify/functions/_lib/policy.ts`, its tests. Needs: C1.
- [x] **C3. Plans and limits.** (`db/migrations/0006_plans_entitlements.sql` applied to Neon `dev`, `_lib/entitlements.ts` `withinLimit()`, 80%/100% alerts, 14-day read-only downgrade.)
  Owns: `db/migrations/0005_*.sql`, `_lib/entitlements.ts`. Needs: C1. Can run alongside C2.
- [ ] **C4. Billing** with the provider the owner picks, in test mode on Neon dev:
  - hosted checkout and portal;
  - a signed, idempotent webhook that writes to `subscriptions`.

  Owns: `netlify/functions/billing-*.ts`, `_lib/billing.ts`. Needs: C3, D2.
- [x] **C5. Workspace UI.** (`workspace.html`, `src/pages/workspace.js`, `vite.config.js`.) Owns: new pages in `src/pages/`, `vite.config.js`. Needs: C2, C3.
- [x] **C6. Update the architecture map.** (Verified Lane 5 & Lane 6 + updated lanes in `docs/architecture-map.html`.) Needs: C1 design settled.

## Track D: decisions only the owner can make

- [ ] **D1.** Plan names, limits and prices (RBAC-AND-PLANS section 4 holds placeholders).
- [ ] **D2.** Billing provider: Stripe or Razorpay.
- [ ] **D3.** Are SSO and custom domains needed at launch, or later?
- [ ] **D4.** Allow invite-link guests on the Free plan?
- [ ] **D5.** Grace periods: 14 days after a downgrade, and 7 days after a failed payment?
- [ ] **D6.** Per-workspace pricing with seat caps, or per-seat pricing?

## Track E: content and copy (main branch, anytime)

- [ ] **E1.** A person reviews `privacy.html`, `terms.html` and `guide.html` against what the
  backend really does: accounts, consent records, `ip_hash`, image processing and billing.
  Restore the early-access field list, "we don't sell your data", and how long data is kept.
- [x] **E2.** Make more Instagram posts: (`prelaunch-02-square.html`, `prelaunch-03-story.html`, `prelaunch-04-carousel.html`).
- [x] **E3.** Updated `index.html` FAQ & `FAQPage` JSON-LD to reflect live free early-access onboarding.

## Track G: traffic, caching, analytics, SEO & AI GEO (parallel with Tracks A-C)

- [x] **G1. Public board CDN caching & asset cache headers.** (`Cache-Control` + `Netlify-CDN-Cache-Control` in `boards-get.ts`, immutable `/assets/*` & `/vendor/*` in `netlify.toml`.)
  Owns: `netlify/functions/boards-get.ts`, `netlify.toml`.
- [x] **G2. Egress & connection pool verification.** (Scoped owner quota/alert lookups in `quotas.ts`, `admin-stories.ts`, `media-finalize.ts`; `@daily` cron on `cleanup-media.ts`.)
  Owns: `netlify/functions/_lib/db.ts`, `netlify/functions/_lib/quotas.ts`.
- [x] **G3. GoatCounter funnel events.** (`early-access-submit`, `demo-board-open`, `demo-map-open`, `board-create`, `story-submit`.)
  Owns: `index.html`, `src/pages/create.js`, `src/pages/submit.js`.
- [x] **G4. Technical SEO & structured data.** (Per-page canonical/OG/Twitter, `HowTo` & `WebApplication` JSON-LD, expanded `sitemap.xml`, AI-crawler `robots.txt`, `/workspace.html` `noindex`.)
  Owns: `public/robots.txt`, `public/sitemap.xml`, `<head>` of `board.html`, `map.html`, `guide.html`, `privacy.html`, `terms.html`.
- [x] **G5. AI GEO (`llms.txt`).** (`public/llms.txt` and `public/llms-full.txt`.)
  Owns: `public/llms.txt`, `public/llms-full.txt`.

## Track F: launch (last)

- [ ] **F1.** Merge `backend-v1` into `main` only when Tracks A and B are done and E1 is approved.
- [ ] **F2.** Set the Netlify production environment variables on the owner's personal account:
  - `DATABASE_URL` for **prod**;
  - auth URLs;
  - `SUPERADMIN_USER_IDS`;
  - Turnstile keys;
  - `IP_HASH_SALT` and `MEDIA_TOKEN_SECRET` (random, 32+ characters);
  - storage keys.

  Never set `CORKFOLK_DEV`.
- [ ] **F3.** Run migrations on Neon **prod**, only when the owner says go.
- [x] **F4.** Remove `noindex` from public pages only (`index.html`, `board.html`, `map.html`, `guide.html`, `privacy.html`, `terms.html` + Google Search Console verification on `index.html`). Keep it on `admin.html`, `login.html`, `create.html`, `submit.html`, `superadmin.html`, and `workspace.html`.

---

## Suggested split for a multi-agent run

| Agent | Takes | Why it's safe in parallel |
|---|---|---|
| 1 | A1 → A2 → A4 → A5 → A6 | Owns migrations and the integration tests |
| 2 | A3, then B6 | Owns the superadmin functions and admin UI |
| 3 | B1 → B2, then B3 | Owns storage and rate limits |
| 4 | B4, B5, B7 | Owns `netlify.toml` and small fixes |
| Owner | Track D, E1 | Decisions and human review |

Track C starts only after A5 passes and Track D is answered. Use the strongest model for A2, A3,
A5, C1, C2 and C4 (security and data rules), and lighter models for B6, B7, C6 and E2.
