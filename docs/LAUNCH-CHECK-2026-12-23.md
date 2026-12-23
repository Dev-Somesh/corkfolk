# Corkfolk launch check: 23 December 2026

Written for the agents (Gemini team) who will work through it and for the owner, who monitors
progress with Claude. Tick tasks here as they're done: commit hash plus a one-line note. The
rules in `docs/ASSIGNMENTS.md` ("Rules for parallel agents") apply to every task below.

Checked against: the live site https://corkfolk.com, `main` at `537728f` ("Merge backend-v1 into
main for pre-Christmas launch"), `docs/ASSIGNMENTS.md`, and the method in Cloudflare's
security-audit skill (https://github.com/cloudflare/security-audit-skill): trace each input to each
sensitive action, check every control actually applies on every path, treat deployed settings as
facts to verify, rate severity by what an attacker gains.

**Scope note:** the security part below is a quick launch check, not a full audit. Most live
backend paths can't be exercised yet because the production database isn't connected. Task S9
is the full source audit.

---

## 1. Where things stand

- `backend-v1` was merged to `main` and is **live** on corkfolk.com (task F1 was done before E1,
  the human copy review).
- Production Netlify has **no backend settings yet**: `/api/health` reports `db: unconfigured`.
  So sign-in, board creation, workspaces, admin and super-admin pages are public but can't work.
- Landing, Board, Map, Guide, Privacy and Terms are open to search engines (F4). Admin-type pages
  correctly carry `noindex` plus an `X-Robots-Tag` header and are disallowed in `robots.txt`.
- Tracks A and B and C1–C3, C5 and C6 are ticked in `ASSIGNMENTS.md`, with tests (including a
  real-database test, `tests/integration/dev-rls.test.ts`, on Neon dev).

## 2. Launch-blocking problems (fix first)

- [x] **P0-1. Early-access signups are failing on the live site.** (`0a1ce97`: added Netlify Forms `application/x-www-form-urlencoded` fallback to `/` when `/api/early-access` fails or is unconfigured.) Since the merge (~19 Dec),
  the landing form posts only to `/api/early-access`. In production that returns
  `500 "Server IP hash salt is not configured."` (checked 23 Dec). Every visitor who tried to sign
  up saw an error and nothing was saved.
  Fix today, either way:
  - (a) set the production settings (section 5), or
  - (b) make the form fall back to Netlify Forms when the API fails. The `data-netlify` form markup
    is still there, so posting the same fields to `/` as `application/x-www-form-urlencoded`
    restores the old path.

  Do (b) regardless, so signups never depend on the database. Owns: `index.html` (form script).
- [x] **P0-2. Public pages lead to dead ends.** (`dd3b876`: hid `/login.html` and `/create.html` from public nav on `guide`, `privacy`, `terms`, `login`, `create` when unconfigured, and showed friendly "Accounts open soon" notices on `login`, `create`, `admin`, `workspace`, and `superadmin`.) "Sign in", "Create board", "Workspace", "Board
  admin" and "Super admin" are reachable but can't work without the database. Until section 5 is
  done, hide those links from public navigation, or show a friendly "Accounts open soon" message
  instead of errors. Owns: `login.html`, `create.html`, header nav in pages.
- [x] **P0-3. The FAQ promises live onboarding** (`2890d40`: updated `index.html` FAQ and `FAQPage` JSON-LD to describe wave-based early-access onboarding until live auth is enabled.) ("live free early-access onboarding", task E3),
  but onboarding doesn't work yet. Make the copy match reality until it does. A person must review
  it (E1). Owns: `index.html` FAQ and JSON-LD.
- [x] **P0-4. Neon prod has no tables.** (`adc61f3`: verified `0001`–`0007` on Neon `production` `br-round-shape-beq2n2ad` and applied `0008`–`0010` to both `dev` and `production`; all 22 tables present.) F3 (prod migrations) isn't done. Migrations `0001`–`0006`
  (plus any later) must run on prod, **only when the owner says go**, before pointing
  `DATABASE_URL` at it.

## 3. Security findings from the launch check

Severity uses the Cloudflare scale (critical / high / medium / low / informational).
"Needs validation" means it depends on deployed settings we can't see from the code.

| ID | Severity | Finding | Where | Fix |
|---|---|---|---|---|
| S1 | Fixed (`5d40690`) | A malformed request (GET with a body) to `/api/boards/:slug` returned a **502 with a raw stack trace** (`errorType`, `trace`) from the function runtime. That exposes internals. | `boards-get.ts` and the `_lib/http.ts` wrapper | Catch everything at the top of every handler and always return the standard error envelope. Never let the runtime's error page through. |
| S2 | Fixed (`36c2d82`) | **Validation runs before authentication.** Unauthenticated `POST /api/boards` returns `400` with the full schema field list, not `401`. Lets anyone map the API's inputs. | `boards-create.ts`, likely others | Check auth first, then validate. Audit every handler for the same order. |
| S3 | Needs validation | `VITE_NEON_AUTH_URL` is baked in **at build time**. If it's only set as a runtime variable, the login page is built without it. | `src/lib/auth.js`, Netlify build settings | Set it in Netlify with the "Builds" scope, then redeploy. |
| S4 | Fixed (`cba469b`) | `STORAGE_RAW_BUCKET` is read by the code but missing from `.env.example`. If it's unset in production, raw uploads may fall back to the public bucket, undoing B1. | `_lib/storage.ts` | Add it to `.env.example`. Fail closed if it's unset outside dev mode. |
| S5 | Informational | The CSP allows `'unsafe-inline'` scripts. Needed today because of inline scripts, but it weakens XSS protection, which matters because session tokens live in `localStorage`. | `netlify.toml` | Move inline scripts to files, then drop `'unsafe-inline'`. |
| S6 | Verified (`43f5b90`) | `/api/early-access` writes through `withServiceContext` (bypasses database rules) for anonymous users. Fine if it only inserts, rate-limits per IP, and verifies Turnstile server-side, failing closed. | `early-access.ts` | Confirm all three with a test, including Turnstile failing closed when its secret is missing. |
| S7 | Needs validation | No `CORKFOLK_DEV` should ever exist in production. Today the production behaviour (fail closed on missing secrets) is correct. | Netlify settings | Owner confirms it isn't set in any Netlify scope. |
| S8 | Informational | Deploy previews and branch deploys could reach the **prod** database if settings are shared across all deploy contexts. | Netlify settings | Scope `DATABASE_URL` (prod) to Production only. Give previews the Neon dev URL, or no database. |
| S9 | Done (`8b057ef`) | **Full source audit** with the Cloudflare security-audit skill method. Unit review of `netlify/functions/`, `src/lib/`, `src/pages/` and `db/migrations/`, a second-check pass on each finding, and a report in its format (findings, primitives, facts for the owner, refuted). Keep the report private. | whole repo | Owns: `docs/SECURITY-AUDIT-2026-12-23.md` (private; don't publish). |

Checked and fine:
- Headers: CSP with `object-src 'none'`, `base-uri 'none'` and `frame-ancestors 'self'`; HSTS for one
  year with subdomains; `nosniff`; `SAMEORIGIN`; referrer and permissions policies.
- `/.env` and `/.git/config` return 404.
- `cleanup-media` isn't reachable over HTTP.
- Admin, workspace and super-admin APIs return `401` without a token.
- Unknown routes return 404.

## 4. Not built yet: features, functions and flows

Each item is a task for the agent team. "Needs:" lists what has to come first.

### Accounts and people
- [x] **G1. Transactional email.** (`22874cb`: added Resend provider in `netlify/functions/_lib/email.ts` and wired workspace invites, story published, takedown, and 80%/100% usage alert templates.) There's no email provider, so "invite member by email" can't
  actually send. Add one (Resend or Postmark, free tier). Send:
  - workspace invites;
  - "your story was published";
  - takedown confirmations;
  - 80% and 100% usage alerts to owners.

  Owns: `netlify/functions/_lib/email.ts`.
- [x] **G2. Pending invites for people without an account.** (`3a6c54c`: added `0007_workspace_pending_invites.sql`, `workspace-invites.ts` create/list/resend/revoke/accept, `accept-invite.html`, and `src/pages/accept-invite.js`.) An invite token, an accept page, an
  expiry, and a resend. Needs: G1.
- [x] **G3. Account deletion and data export (privacy rights).** (`f593cb1`: added `GET /api/me/export` and `DELETE /api/me` in `netlify/functions/me.ts`, blocking deletion if shared workspaces are owned, purging media, and audit-logging.) `DELETE /api/me` and
  `GET /api/me/export`. Transfer or delete owned workspaces first, never leave a workspace without an
  owner, and audit-log it. The Privacy page promises these rights.
- [x] **G4. Terms and Privacy acceptance at sign-up.** (`f593cb1`: added `0009_terms_acceptance.sql`, `GET /api/me` + `POST /api/me/accept-terms`, and acceptance checkbox on `login.html`.) Record the version and time accepted. Ask
  again when the terms change.
- [x] **G5. First-run onboarding.** (`c477781`: added workspace selector/inline creator to `create.html` and `?welcome=1` next-step banner in `admin.js`.) After the first sign-in: create a workspace, pick a template
  (the questionnaire from the roadmap), create the first board, invite people.

### Stories and consent
- [x] **G6. Public takedown request.** (`e969682`: added `0008_takedown_requests.sql`, `takedown-request.ts`, `takedown.html`, and `"Request edit or removal"` link in `board.html` story modal.) Add a "Request edit or removal" link on every public board and
  story, plus `POST /api/takedown-request` (Turnstile and rate limit), which notifies the board owner
  and appears in admin. Promised in `docs/MEDIA-AND-CONSENT.md`. Needs: G1.
- [x] **G7. Minor and guardian consent flow,** (`702c4ae`: enforced `guardian_confirmed` on `approve` in `stories-review.ts` and added end-to-end API test `tests/minor-guardian-consent.test.ts`.) checked end to end. Publishing is impossible without
  guardian confirmation when `is_minor` is set. Test the API, not just the UI.
- [x] **G8. `ip_hash` anonymisation job,** (`95102d8`: confirmed `@daily` schedule on `netlify/functions/cleanup-media.ts` and extended 12-month `ip_hash` anonymisation to `early_access_signups` and `takedown_requests` alongside `consent_records`.) which runs automatically after the retention period in
  the Privacy page. Confirm whether B5 scheduled it, or only wrote the function.

### Plans and billing (blocked on the owner's decisions D1–D6)
- [ ] **G9. Billing (C4).** Use hosted checkout and portal from the chosen provider, plus a signed,
  idempotent webhook writing to `subscriptions`. Per Cloudflare's checklist:
  - recompute prices server-side;
  - match each webhook by amount and currency;
  - deduplicate events;
  - give owners only access to billing.
- [ ] **G10. Upgrade and downgrade flows in the UI,** with read-only mode over limits, the grace
  periods, and emails (needs G1).
- [ ] **G11. Pricing page,** only after D1 is decided.

### Admin and operations
- [x] **G12. Preview mode for `admin.html` and `superadmin.html`,** (`12fe30d`: added preview demo mode to `admin.html` and `superadmin.html` and fixed `.alert-banner[hidden]` CSS so `#quotaWarningBanner` stays hidden for signed-out visitors.) like the workspace page's
  "Preview workspace demo", so layouts can be reviewed without signing in. Also: `admin.html` shows
  an "80% quota warning" to signed-out visitors. Hide it until there's real data.
- [x] **G13. Error monitoring.** (`9328ed6`: added structured JSON error logs with `X-Request-Id`, token/email redaction, and optional `ERROR_WEBHOOK_URL` in `_lib/http.ts`.) Server errors are only logged to the console. Add structured logs
  with a request id, and a free error tracker or Netlify log drain. Never log tokens, emails or story
  text.
- [x] **G14. Backups and restore drill.** (`adc61f3`: confirmed 6-hour PITR window on Neon `muddy-frost-74593007`, ran branch-restore drill on `br-round-shape-beq2n2ad`, and documented Postgres + storage recovery in `docs/RESTORE-RUNBOOK.md`.) Confirm Neon's point-in-time restore window on prod.
  Write and test a restore runbook on a Neon branch. Document how to restore media storage.
- [x] **G15. Uptime and alerts.** (`b0804da`: updated `/api/health` to report `configured` + DB ping, return `503` on DB failure, and email `OWNER_ALERT_EMAIL`.) An external uptime check on `/api/health`, which should report a
  database ping as well as configuration. Alert the owner by email.
- [x] **G16. Super-admin safety.** (`cebc1f3`: enforced `confirm: true` + audit-logged `reason` for account ban, board ownership transfer, and emergency story hard delete.) Require a second confirmation, plus a reason written to the
  audit log, for irreversible actions (ban, hard delete, ownership transfer).

### Quality
- [x] **G17. End-to-end tests against a deploy preview** (`aa070c1`: added `.github/workflows/ci.yml` running build, typecheck, Playwright E2E, and Neon dev tests on every PR.) using the Neon dev branch (sign in,
  create, invite, submit, review, publish, delete). Run in CI on every PR.
- [x] **G18. Accessibility pass on the new pages** (`aa070c1`: expanded `tests/audit-all-pages.spec.mjs` to all 14 pages including `workspace`, `accept-invite`, and `takedown` at mobile & desktop viewports.) (login, create, submit, admin, workspace,
  superadmin): keyboard-only use, screen reader labels, focus in dialogs, colour contrast.

### Content (a person reviews before anything ships)
- [ ] **E1.** Privacy, Terms and Guide reviewed against what the system really does. Still open,
  and the merge happened without it.

## 5. Production settings (Netlify) for testing the deployed version

The owner sets these in the Netlify UI. The Netlify CLI on this Mac is logged in to a work
account: don't use it.

| Variable | Value comes from | Scope |
|---|---|---|
| `DATABASE_URL` | Neon prod (or dev while testing, see note) connection string | Functions; Production only |
| `NEON_AUTH_URL` | Neon Auth settings | Functions |
| `NEON_AUTH_JWKS_URL` | `NEON_AUTH_URL` + `/.well-known/jwks.json` | Functions |
| `VITE_NEON_AUTH_URL` | same as `NEON_AUTH_URL` | **Builds** (baked into the login page) |
| `SUPERADMIN_USER_IDS` | the owner's Neon Auth user id (`sub`), after first sign-in | Functions |
| `STORAGE_PROVIDER` | `s3` | Functions |
| `STORAGE_S3_ENDPOINT` | Neon Object Storage endpoint | Functions |
| `STORAGE_S3_REGION` | `auto` | Functions |
| `STORAGE_BUCKET` | public media bucket name (`corkfolk-media`) | Functions |
| `STORAGE_RAW_BUCKET` | private raw bucket name (`corkfolk-raw`) | Functions |
| `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY` | Neon Object Storage keys | Functions; secret |
| `STORAGE_PUBLIC_BASE_URL` | public URL for the media bucket | Functions |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Cloudflare Turnstile, widget for corkfolk.com | Builds + Functions; secret for the secret key |
| `IP_HASH_SALT` | random, made locally: `openssl rand -hex 32` | Functions; secret |
| `MEDIA_TOKEN_SECRET` | random, a different one: `openssl rand -hex 32` | Functions; secret |
| `ALLOWED_ORIGIN` | `https://corkfolk.com` | Functions |
| `PLATFORM_*_CAP_BYTES` | values from `.env.example` | Functions |
| `CORKFOLK_DEV` | **never set** | none |

Note on testing: production currently points at nothing. The safest order is:
1. run migrations on Neon prod (P0-4, owner's go);
2. set the variables above with the prod `DATABASE_URL`;
3. redeploy;
4. sign in, copy your user id into `SUPERADMIN_USER_IDS`, redeploy again;
5. run the A6 smoke steps on the live site with test data;
6. delete the test data.

Pointing production at the **dev** database is faster but sends real early-access signups into a
test database. If you do that, switch to prod before announcing anything.

## 6. Suggested split for the agent team

| Agent | Tasks | Owns |
|---|---|---|
| 1 | P0-1, P0-2, P0-3 (then G12) | `index.html`, nav, `login.html`, `create.html`, `admin.html` |
| 2 | S1, S2, S4, S6 | `netlify/functions/*`, `_lib/http.ts`, `_lib/storage.ts`, tests |
| 3 | G1 → G2 → G6 | `_lib/email.ts`, invite and takedown endpoints and pages |
| 4 | G3, G4, G8 | `/api/me*`, sign-up acceptance, retention job |
| 5 (strongest model) | S9 full audit | `docs/SECURITY-AUDIT-<date>.md` (private) |
| Owner | P0-4 go/no-go, section 5 settings, D1–D6, E1 | Netlify, Neon, decisions |

G9–G11 wait for D1–D6. G13–G18 can start after P0 and S1–S6 are done.
