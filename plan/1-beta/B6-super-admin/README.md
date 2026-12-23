# B6: Super Admin

**Status:** In review
**Depends on:** B0, B5

## Why it's needed on day 1

The owner needs to watch the platform from day 1: capacity, people, workspaces, takedowns, early access invites and the audit log. The functions exist (`superadmin-overview.ts`, `-users`, `-boards`, `-alerts`, `-story-delete`).

## Designs

In `design/corkfolk.pen`, all screens marked `[Beta]` on: `09 Super Admin` and `M09` [Beta]: Super Admin (overview), SA - Takedowns, SA - Audit Log, SA - People, SA - Workspace Detail, SA - Early Access.

Build desktop and phone from the same page with responsive CSS. Look up each screen in [docs/DESIGN-MAP.md](../../../docs/DESIGN-MAP.md).

## Code

`superadmin.html`, `src/pages/superadmin.js`, the `superadmin-*.ts` functions, `early-access.ts`, tables `platform_audit_log`, `platform_alerts`, `early_access_signups`.

## Tasks

- [x] Restyle to the design: left sidebar (strip of section buttons on phone), Overview with the takedown alert, usage cards (database and photo storage against the free tier) and the workspaces table with search.
- [x] People: table with workspace, role, last sign-in, status; suspend with a reason (if suspension exists in the API; otherwise mark coming soon).
- [x] Workspace detail: plan, usage, boards, members. Suspend workspace only if built.
- [x] Audit log: filters and search; append-only.
- [x] Early access: sign-ups list with Invite (sends the early access invite email from B8).
- [x] Remove "Preview superadmin demo", "CEO" wording and any demo data. Show a proper 403 for non-Super-Admins.

## Done when

- The owner signs in and sees real production numbers, real people and the takedown queue.
- Non-Super-Admins get the designed 403 (API returns 403 too, tested).
- Inviting an early-access person sends them the invite email.
- `npm run build`, `npm run typecheck` and `CORKFOLK_DEV=1 npm test` pass.

## Not in this workstream

Anything marked `[After beta]` or `[Later]` in Pen, even if it's on the same page. If it's tempting, add it to [2-after-beta](../../2-after-beta/README.md) instead.

## Open questions

(none yet)

## Log

- **2026-12-23 (Round 3, agent3 item 5):** Early access resend limit is race-safe: the invite slot is claimed with a conditional UPDATE (`invited_at IS NULL OR invited_at < now() - interval '24 hours'`) and released if Neon Auth or the email fails. Test covers two parallel resends (one 200, one 429).
- **2026-12-23 (Round 3, agent3 items 1, 2, 4, 6):** Invite-only gate moved into `syncAndLoadAccount` (`_lib/auth.ts`), so every endpoint returns `403 INVITE_ONLY` before any `accounts` insert unless the user has an account, is a Super Admin, has an invited early access signup, or has an open workspace invite. `takedown.html` uses `corkfolk+safety@someshbhardwaj.dev`. Neon create-user call confirmed against Neon docs (comment added). TODO left to swap in agent4's `sendEarlyAccessInviteEmail`. Items 3, 5, 7 not done in this pass. Build, typecheck and tests pass (29 passed, 1 skipped).
- **2026-12-23 (Round 2):** Removed `sendEarlyAccessInviteEmail` from `netlify/functions/_lib/email.ts` (avoiding conflict with agent4). Upgraded `netlify/functions/superadmin-early-access.ts`, `superadmin.html`, and `src/pages/superadmin.js` with `Waiting`/`Invited`/`Joined`/`Active` status & counts, activity details (last sign-in, boards, stories, workspace), Neon Auth user creation via Neon API before marking Invited, 24h resend limit, audit logging, and beta invite copy. Added `403 INVITE_ONLY` gate in `netlify/functions/me.ts` (`ApiErrorCode` in `http.ts`) and friendly invite-only screen in `src/pages/login.js`. Added Round 2 tests in `tests/superadmin-early-access.test.ts`. `npm run build && npm run typecheck && CORKFOLK_DEV=1 npm test` passed (29 passed, 1 skipped).
- **2026-12-23:** Built B6 Super Admin console: restyled `superadmin.html` / `src/pages/superadmin.js` with responsive left sidebar (horizontal strip on mobile), Overview with takedown alert, usage cards, and searchable workspaces table; People table with last sign-in and suspend-with-reason; Workspace detail panel with plan/usage/team/suspend; Audit log search & action filter; Early access sign-ups list & Invite flow via `netlify/functions/superadmin-early-access.ts`, `sendEarlyAccessInviteEmail` in `netlify/functions/_lib/email.ts`, and `db/migrations/0013_early_access_invite.sql` (needs applying on dev/prod DB); removed demo mode/data and kept 403 for non-Super-Admins; added `tests/superadmin-early-access.test.ts`. `npm run build && npm run typecheck && CORKFOLK_DEV=1 npm test` passed (28 passed, 1 skipped).
