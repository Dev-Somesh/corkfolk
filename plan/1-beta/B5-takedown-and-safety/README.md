# B5: Takedown requests and safety

**Status:** Not started
**Depends on:** B0

## Why it's needed on day 1

Anyone named in a story must be able to ask for it to come down, and someone must act within 48 hours. The public form and `takedown-request.ts` exist; the owner side and the Super Admin queue need finishing.

## Designs

In `design/corkfolk.pen`, all screens marked `[Beta]` on: `10 Consent & Takedown` and `M10` [Beta]: Takedown Request, Takedown - Too Many Requests, Takedown - Request Sent, Owner - Takedown Notice. `09 Super Admin` > SA - Takedowns.

Build desktop and phone from the same page with responsive CSS. Look up each screen in [docs/DESIGN-MAP.md](../../../docs/DESIGN-MAP.md).

## Code

`takedown.html`, `src/pages/takedown.js`, `netlify/functions/takedown-request.ts`, `superadmin-*.ts`, table `takedown_requests`.

## Tasks

- [ ] Restyle the public form: story link (prefilled from the story panel), who it's about, reason, email, confirmation checkbox; the three steps (a person reviews it, we aim to decide within 48 hours, the story may be hidden straight away).
- [ ] Request sent screen; rate limit screen with no numbers.
- [ ] Owner and Admin side: a takedown notice in the workspace (and email) with Hide now (one click), Reply, or Keep with a written reason (sent to the requester, visible to the Super Admin).
- [ ] Super Admin queue with the 48-hour countdown and Remove story / Keep and reply; the sidebar count matches the queue.
- [ ] Owner task: choose the real safety contact email; the form shows it.

## Done when

- A signed-out person can request a takedown on a phone and gets the confirmation email.
- The workspace Owner and the Super Admin both see it; hiding the story removes it from the board and map at once.
- Every action is in the audit log.
- `npm run build`, `npm run typecheck` and `CORKFOLK_DEV=1 npm test` pass.

## Not in this workstream

Anything marked `[After beta]` or `[Later]` in Pen, even if it's on the same page. If it's tempting, add it to [2-after-beta](../../2-after-beta/README.md) instead.

## Open questions

(none yet)

## Log

(add a dated line each session)
