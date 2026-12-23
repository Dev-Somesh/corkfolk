# B3: Submit stories and review them

**Status:** In review
**Depends on:** B0, B1

## Why it's needed on day 1

Contributors add stories with consent; Owners and Admins review and publish them. The submit and review functions exist; the screens and states need finishing.

## Designs

In `design/corkfolk.pen`, all screens marked `[Beta]` on: `04 Stories` and `M04 Stories` [Beta]: Submit Story, Story - Create, Uploading Photos, Upload Failed, Person Is a Minor, Bot Check, Submitted, Invite Link Dead, Board Full, Edit (Owner of story), Edit Denied, Story Review Queue, Admin Actions (+ Delete Confirm on phone), Private Consent Record.

Build desktop and phone from the same page with responsive CSS. Look up each screen in [docs/DESIGN-MAP.md](../../../docs/DESIGN-MAP.md).

## Code

`submit.html`, `src/pages/submit.js`, `src/lib/upload.js`, `admin.html`, `src/pages/admin.js`; functions `stories-submit.ts`, `stories-review.ts`, `stories-delete.ts`, `admin-stories.ts`, `media-upload-url.ts`, `media-finalize.ts`; table `consent_records`.

## Tasks

- [x] Restyle the submit form: title, story, when and where (country level), photos, people named, consent questions per person (Yes / No / Not sure, who agreed and how).
- [x] Photo upload: per-photo progress, cancel, and the failure states (too large, wrong type, connection lost) with retry. Use the real limits from `media-upload-url.ts`.
- [x] Person is under 18: guardian name, relationship, how they agreed. The story can't be sent for review without the guardian's consent.
- [x] Turnstile states: checking, failed, service down.
- [x] Success screen with what happens next. Dead invite link and full board screens ("Save as draft" on a full board).
- [x] Contributors can edit and delete their own stories; someone else's story shows read-only with the reason. (`netlify/functions/stories-own.ts`, `netlify/functions/stories-delete.ts`, `src/pages/submit.js`.)
- [x] Review queue for Owners and Admins: Waiting / Approved / Declined, consent status per story, Approve and pin, Decline, Delete (typed confirmation).
- [x] Private consent record panel, visible only to Owners and Admins, never public.
- [x] Delete wording: "deleted" with typed confirmation; no 30-day promise (not built).

## Done when

- A Contributor can submit a story with photos and consent on a phone, see it waiting, and get the emails in B8.
- An Admin can approve it and it appears on the board and map.
- A story with a minor can't be published without guardian consent.
- A Viewer can't submit. A Contributor can't edit others' stories (API enforces this, tested).
- `npm run build`, `npm run typecheck` and `CORKFOLK_DEV=1 npm test` pass.

## Not in this workstream

Anything marked `[After beta]` or `[Later]` in Pen, even if it's on the same page. If it's tempting, add it to [2-after-beta](../../2-after-beta/README.md) instead.

## Open questions

- "Request changes (with a note)" in `stories-review.ts`: the `reviewSchema` action enum currently supports `approve | reject | archive | edit` without a `request_changes` action or `review_note` field. Should we add `request_changes` + `review_note`?

## Log

- 2026-12-23: Updated `src/lib/upload.js` with XHR progress and `AbortSignal` cancel; updated `submit.html` and `src/pages/submit.js` with upload progress/cancel/retry, people named & consent status, minor guardian fields, Turnstile status states, dead invite & full board ("Save as draft") panels, and country-level default; updated `admin.html` and `src/pages/admin.js` review queue labels, private consent record wording, and typed `DELETE` confirmation; added `tests/b3-stories-and-review.test.ts`.
- 2026-12-23 (Round 2): Added migration `db/migrations/0015_consent_guardian_fields.sql` and server-side validation/storage for guardian details and per-person consent in `stories-submit.ts` + `admin-stories.ts` + `admin.js`; switched error screens in `submit.js` to API error codes (`INVITE_INVALID`, `QUOTA_EXCEEDED`, `NOT_STORY_OWNER`); added draft restore in `submit.js` (excluding consent/guardian/email); added `netlify/functions/stories-own.ts` and contributor ownership check in `stories-delete.ts`; added `tests/b3-server-round2.test.ts`.
- 2026-12-23 (Round 3, agent2 fixes): Added migration `db/migrations/0016_contributor_own_story_rls.sql` (creator may update own story only while holding a board role and only to `pending_review`; contributor audit insert for `story.contributor_edit`; drops the `person_consent_status` default). Applied 0015 and 0016 to Neon dev. Reverted contributor delete in `stories-delete.ts` (managers only). `stories-own.ts`: no story details in `NOT_STORY_OWNER`, `FOR UPDATE OF s`, 409 when RLS blocks the update, audit log for contributor and manager edits, 2 letter `countryIso`, cache purge left as a TODO until `_lib/cache.ts` lands. `personConsentStatus` is now required (no "yes" default in API, form or admin view). Removed `resolveCoordsForProgramKey` from `map.js` and exact lat/lng/coords from the public `boards-get` payload. Added `tests/integration/contributor-own-story.test.ts` (real Neon dev, `corkfolk_app`).
