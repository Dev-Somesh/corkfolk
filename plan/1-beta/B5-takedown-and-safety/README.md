# B5: Takedown requests and safety

**Status:** In review
**Depends on:** B0

## Why it's needed on day 1

Anyone named in a story must be able to ask for it to come down, and someone must act within 48 hours. The public form and `takedown-request.ts` exist; the owner side and the Super Admin queue need finishing.

## Designs

In `design/corkfolk.pen`, all screens marked `[Beta]` on: `10 Consent & Takedown` and `M10` [Beta]: Takedown Request, Takedown - Too Many Requests, Takedown - Request Sent, Owner - Takedown Notice. `09 Super Admin` > SA - Takedowns.

Build desktop and phone from the same page with responsive CSS. Look up each screen in [docs/DESIGN-MAP.md](../../../docs/DESIGN-MAP.md).

## Code

`takedown.html`, `src/pages/takedown.js`, `netlify/functions/takedown-request.ts`, `superadmin-*.ts`, table `takedown_requests`.

## Tasks

- [x] Restyle the public form: story link (prefilled from the story panel), who it's about, reason, email, confirmation checkbox; the three steps (a person reviews it, we aim to decide within 48 hours, the story may be hidden straight away).
- [x] Request sent screen; rate limit screen with no numbers.
- [x] Owner and Admin side: a takedown notice in the workspace (and email) with Hide now (one click), Reply, or Keep with a written reason (sent to the requester, visible to the Super Admin).
- [x] Super Admin queue with the 48-hour countdown and Remove story / Keep and reply; the sidebar count matches the queue.
- [ ] Owner task: choose the real safety contact email; the form shows it.

## Done when

- A signed-out person can request a takedown on a phone and gets the confirmation email.
- The workspace Owner and the Super Admin both see it; hiding the story removes it from the board and map at once.
- Every action is in the audit log.
- `npm run build`, `npm run typecheck` and `CORKFOLK_DEV=1 npm test` pass.

## Not in this workstream

Anything marked `[After beta]` or `[Later]` in Pen, even if it's on the same page. If it's tempting, add it to [2-after-beta](../../2-after-beta/README.md) instead.

## Open questions

- **Safety contact email:** `takedown.html` currently displays `corkfolk@someshbhardwaj.dev` (matching `privacy.html` and `terms.html`). Owner to confirm or provide a dedicated safety contact email address.

## Log

- **2026-12-23 (Round 3, agent3 items 3, 5, 7):** Only board Owners and workspace Owners/Admins (or an Admin board grant) see the requester email and decide takedowns; editors get the list without email and a 403 on decide (`takedown-request.ts`, `admin.js`). Owner and Super Admin decisions use a conditional `UPDATE ... AND status = 'open'` and return 409 if they lose a race; the story is archived only after the update wins. The legacy status branch never sets `resolved_by` while open. Fixed the `0014_takedown_b5.sql` header. Tests added in `tests/takedown-request.test.ts`. Build, typecheck and tests pass.
- **2026-12-23 (Round 2):** Rebased on `origin/main` and cherry-picked `sd2-cdn-purge` (`363e3e0`). Renamed `0012_takedown_b5.sql` to `db/migrations/0014_takedown_b5.sql` and removed hard-coded role names from `resolved_role` CHECK. Added `purgeBoardCache` calls on owner hide and Super Admin remove, 409 `CONFLICT` on duplicate takedown decisions, and ensured owner reply keeps `resolved_by` null while open. Added Round 2 tests in `tests/takedown-request.test.ts`.
- **2026-12-23:** Built B5 takedown & safety flow: restyled `takedown.html` / `src/pages/takedown.js` with story link parsing, who it's about, confirmation checkbox, 3-step guide, request-sent state, and number-free rate-limit screen; added migration `db/migrations/0012_takedown_b5.sql` (needs applying on dev/prod DB); extended `netlify/functions/takedown-request.ts` and `netlify/functions/_lib/email.ts` for Hide now / Reply / Keep with written reason; added `netlify/functions/superadmin-takedowns.ts` and Super Admin 48h countdown queue in `superadmin.html` / `src/pages/superadmin.js`; added Owner/Admin takedown notice & queue in `admin.html` / `src/pages/admin.js`; added unit tests in `tests/takedown-request.test.ts`. `npm run build && npm run typecheck && CORKFOLK_DEV=1 npm test` passed (27 passed, 1 skipped).
