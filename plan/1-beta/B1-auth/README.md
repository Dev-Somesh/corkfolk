# B1: Sign in with an emailed code

**Status:** In review
**Depends on:** B0

## Why it's needed on day 1

People must be able to get in reliably. The code sign-in works today but has no clear wrong-code, expired-code or too-many-tries states, and no Terms acceptance on first sign-in.

## Designs

In `design/corkfolk.pen`, all screens marked `[Beta]` on: `02 Auth` and `M02 Auth`: Sign In - Email, Sign In - Code, Wrong Code, Code Expired / Resend Cooldown, Too Many Attempts, First Sign-In - Accept Terms. Email: `13 Emails` > Sign-in Code.

Build desktop and phone from the same page with responsive CSS. Look up each screen in [docs/DESIGN-MAP.md](../../../docs/DESIGN-MAP.md).

## Code

`login.html`, `src/pages/login.js`, `src/lib/auth.js`, `netlify/functions/me.ts`; Terms acceptance uses the existing terms-acceptance table from migration 0009.

## Tasks

- [x] Restyle `login.html` to the two-step design: email step, then six separate code boxes (paste fills all six, `autocomplete=one-time-code`).
- [x] Map Neon Auth errors to the designed states: wrong code, expired code, too many tries. Wording from DESIGN-DECISIONS: no fixed minutes or attempt counts.
- [x] Resend with a live cooldown based on the server response.
- [x] First sign-in: if the person hasn't accepted the current Terms version, show the Accept Terms step before anything else and record it.
- [x] After sign-in, send the person to `?next=` (already sanitised) or to their workspace home.
- [x] Keep Google sign-in hidden unless `VITE_AUTH_GOOGLE=true`.
- [ ] Owner task, not code: paste the designed sign-in email into Neon Auth's email template if Neon allows custom templates; otherwise note what Neon sends.

## Done when

- Sign in works on Chrome, Safari and Firefox, desktop and phone, with a mail provider that scans links (codes, not links).
- A wrong code, an expired code and too many tries each show their designed message.
- A first-time person must accept Terms once; it's stored and not asked again.
- Tests cover the error mapping and the Terms check.
- `npm run build`, `npm run typecheck` and `CORKFOLK_DEV=1 npm test` pass.

## Not in this workstream

Anything marked `[After beta]` or `[Later]` in Pen, even if it's on the same page. If it's tempting, add it to [2-after-beta](../../2-after-beta/README.md) instead.

## Open questions

(none yet)

## Log

- 2026-12-23: Implemented 6-box OTP entry (paste + `autocomplete=one-time-code`), Neon Auth error mapping (`WRONG_CODE`, `CODE_EXPIRED`, `TOO_MANY_ATTEMPTS`), live resend cooldown from `Retry-After`/body, post-sign-in Terms acceptance gate via `/api/me/accept-terms`, and `?next=` / workspace home routing. Added unit tests in `tests/lib-frontend.test.ts`. Owner task (Neon Auth email template in Neon console) remains open.
