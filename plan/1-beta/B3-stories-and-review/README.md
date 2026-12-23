# B3: Submit stories and review them

**Status:** In progress
**Depends on:** B0, B1

## Why it's needed on day 1

Contributors add stories with consent; Owners and Admins review and publish them. The submit and review functions exist; the screens and states need finishing.

## Designs

In `design/corkfolk.pen`, all screens marked `[Beta]` on: `04 Stories` and `M04 Stories` [Beta]: Submit Story, Story - Create, Uploading Photos, Upload Failed, Person Is a Minor, Bot Check, Submitted, Invite Link Dead, Board Full, Edit (Owner of story), Edit Denied, Story Review Queue, Admin Actions (+ Delete Confirm on phone), Private Consent Record.

Build desktop and phone from the same page with responsive CSS. Look up each screen in [docs/DESIGN-MAP.md](../../../docs/DESIGN-MAP.md).

## Code

`submit.html`, `src/pages/submit.js`, `src/lib/upload.js`, `admin.html`, `src/pages/admin.js`; functions `stories-submit.ts`, `stories-review.ts`, `stories-delete.ts`, `admin-stories.ts`, `media-upload-url.ts`, `media-finalize.ts`; table `consent_records`.

## Tasks

- [ ] Restyle the submit form: title, story, when and where (country level), photos, people named, consent questions per person (Yes / No / Not sure, who agreed and how).
- [ ] Photo upload: per-photo progress, cancel, and the failure states (too large, wrong type, connection lost) with retry. Use the real limits from `media-upload-url.ts`.
- [ ] Person is under 18: guardian name, relationship, how they agreed. The story can't be sent for review without the guardian's consent.
- [ ] Turnstile states: checking, failed, service down.
- [ ] Success screen with what happens next. Dead invite link and full board screens ("Save as draft" on a full board).
- [ ] Contributors can edit and delete their own stories; someone else's story shows read-only with the reason.
- [ ] Review queue for Owners and Admins: Waiting / Approved / Declined, consent status per story, Approve and pin, Request changes (with a note), Decline, Delete (typed confirmation).
- [ ] Private consent record panel, visible only to Owners and Admins, never public.
- [ ] Delete wording: "deleted" with typed confirmation; no 30-day promise (not built).

## Done when

- A Contributor can submit a story with photos and consent on a phone, see it waiting, and get the emails in B8.
- An Admin can approve it and it appears on the board and map.
- A story with a minor can't be published without guardian consent.
- A Viewer can't submit. A Contributor can't edit others' stories (API enforces this, tested).
- `npm run build`, `npm run typecheck` and `CORKFOLK_DEV=1 npm test` pass.

## Not in this workstream

Anything marked `[After beta]` or `[Later]` in Pen, even if it's on the same page. If it's tempting, add it to [2-after-beta](../../2-after-beta/README.md) instead.

## Open questions

(none yet)

## Log

(add a dated line each session)
