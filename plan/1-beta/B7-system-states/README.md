# B7: Errors and system states

**Status:** In review
**Depends on:** B0

## Why it's needed on day 1

People will hit missing pages, missing access and errors on day 1. Each needs a calm, branded screen that tells them what to do.

## Designs

In `design/corkfolk.pen`, all screens marked `[Beta]` on: `12 System States` and `M12` [Beta]: Error 404, Error 403 - No Access, Error 500 - Something Broke, Dialog Over Screen, Confirm Sheets, Toasts.

Build desktop and phone from the same page with responsive CSS. Look up each screen in [docs/DESIGN-MAP.md](../../../docs/DESIGN-MAP.md).

## Code

`404.html` (new, add to `vite.config.js` and Netlify `404` handling), `src/lib/ui.js` from B0, the shared API error handling in `src/lib/`.

## Tasks

- [x] 404 page for unknown URLs (Netlify serves it).
- [x] 403 state for a signed-in person without access: says their role and who to ask (Owner and Admins of that workspace).
- [x] 500 state with the error ID from the API response, Try again, and Contact.
- [x] Session expired: dialog that signs them in again and returns them to the same page.
- [x] Use toasts for saved, failed, and undo where the API supports undo.

## Done when

- Visiting a made-up URL on corkfolk.com shows the 404 page.
- An API error shows the 500 state with an ID that matches the server log.
- An expired session never loses a half-written story (draft kept).
- `npm run build`, `npm run typecheck` and `CORKFOLK_DEV=1 npm test` pass.

## Not in this workstream

Anything marked `[After beta]` or `[Later]` in Pen, even if it's on the same page. If it's tempting, add it to [2-after-beta](../../2-after-beta/README.md) instead.

## Open questions

(none yet)

## Log

- 2026-12-23: Added `404.html` + `src/pages/404.js` (registered in `vite.config.js`), `src/lib/api.js` (`apiFetch`, `extractErrorInfo`, `renderForbiddenState`, `renderServerErrorState`, `triggerSessionExpired`, `notifySaved`/`notifyFailed`/`notifyUndo`), draft preservation on session expiry in `src/pages/submit.js`, and `tests/b7-system-states.test.ts`.
- 2026-12-23 (Round 2): Excluded consent checkboxes, guardian checkboxes, and `contactEmail` from `submit.js` draft save/restore, and clarified the `contactEmail` label in `submit.html` to indicate it belongs to the contributor.
