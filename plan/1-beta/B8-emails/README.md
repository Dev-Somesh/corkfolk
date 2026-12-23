# B8: Emails for the beta

**Status:** In review
**Depends on:** B0 (design only); the flows in B3 to B6

## Why it's needed on day 1

People need to hear when something happens to them. Branded email sending exists in `netlify/functions/_lib/email.ts` (Resend).

## Designs

In `design/corkfolk.pen`, all screens marked `[Beta]` on: `13 Emails` [Beta]: Sign-in Code (Neon), Workspace Invite, Story Submitted, New Story For Review, Story Published, Changes Requested, Story Declined, Takedown Received, Takedown Notice To Owner, Takedown Resolved, Usage Alert 80, Usage Alert Limit, Early Access Confirmation, Early Access Invite.

Build desktop and phone from the same page with responsive CSS. Look up each screen in [docs/DESIGN-MAP.md](../../../docs/DESIGN-MAP.md).

## Code

`netlify/functions/_lib/email.ts`, the functions that trigger each email, `scripts/preview-emails.mjs` (`npm run preview:emails`).

## Tasks

- [x] Check each designed email against what's already sent; add the missing ones using the shared layout.
- [x] Every email has a plain-text version, the "why you got this" line and no tracking.
- [x] Trigger points: story submitted (to contributor and to Owners/Admins), approved, changes requested, declined; takedown received, notice to owner, resolved; early access confirmation and invite.
- [x] Add each new email to the preview script and to tests (subject, recipient, escaping).
- [ ] Owner task: read every email's wording before launch.

## Done when

- `npm run preview:emails` shows every beta email.
- Each trigger sends exactly one email to the right person, tested with the email sender mocked.
- Replies go to the monitored inbox (`EMAIL_REPLY_TO`).
- `npm run build`, `npm run typecheck` and `CORKFOLK_DEV=1 npm test` pass.

## Not in this workstream

Anything marked `[After beta]` or `[Later]` in Pen, even if it's on the same page. If it's tempting, add it to [2-after-beta](../../2-after-beta/README.md) instead.

## Open questions

(none yet)

## Log

- 2026-12-23: Added 6 beta email templates (`story-submitted`, `new-story-for-review`, `changes-requested`, `story-declined`, `early-access-confirmation`, `early-access-invite`) in `netlify/functions/_lib/email.ts`, wired triggers in `stories-submit.ts`, `stories-review.ts` (including fixing `cr.contact_email`), and `early-access.ts`, updated `scripts/preview-emails.mjs`, and added `tests/b8-emails.test.ts`.
- 2026-12-23 (Round 2): Updated `sendNewStoryForReviewEmail` footer to "You are an Owner or Editor", updated `sendChangesRequestedEmail` to ask contributors to reply instead of linking to the blank form, ensured `stories-review.ts` only emails when status actually changes (`request_changes` -> `draft`), and ensured `early-access.ts` only sends confirmation on first signup for an email address.
- 2026-12-23 (round 3 fixes): Early-access invite now reads "You're invited to the Corkfolk beta. Sign in with this email address to get started." Ask for changes moves the story to `pending_review` (not `draft`). Changes-requested and declined emails link to `/b/:slug/submit?edit=:id` when the contributor has an account, otherwise say reply to this email. Removed dead `isMinorCheck` restore check in `submit.js`. Tests in `tests/b8-emails.test.ts`.
- 2026-12-23 (round 3 follow-up): Cookie questions use the general address; changes-requested email is not re-sent when the last action on the story was already a changes request; removed the School template (client presets, `boards-create.ts`, `boards-patch.ts`, `llms*.txt`, create page hint).
