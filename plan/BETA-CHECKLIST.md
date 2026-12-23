# Beta checklist

The beta can open to invited groups when every box is ticked. Agents tick technical items after testing; only the owner ticks the items marked **(owner)**.

## 1. People can get in
- [ ] Sign in with an emailed 6-digit code works on desktop and phone, in Chrome, Safari and Firefox.
- [ ] Wrong code, expired code and too many tries each show their designed message.
- [ ] First sign-in asks to accept the Terms once, and records it.
- [ ] Signed-in pages show the person's name and a profile menu with Sign out.
- [ ] Neon Auth production: Resend email, trusted domain corkfolk.com only, localhost off.

## 2. The core flow works
- [ ] An Owner creates a workspace and a board.
- [ ] They invite a Contributor by email and by link. All four invite states (normal, signed out, expired or used, different email) show the right screen.
- [ ] The Contributor submits a story with photos and consent on a phone.
- [ ] Photo upload shows progress, and failures can be retried.
- [ ] A story about a minor can't be published without a guardian's consent.
- [ ] The Owner or an Admin approves it, and it shows on the board and the map.
- [ ] A new board shows the empty state, never demo stories.
- [ ] The phone map is readable, with no pins piled on top of each other.

## 3. Roles are enforced
- [ ] A Viewer can't add, edit or invite, in the API as well as the screen.
- [ ] A Contributor can only edit and delete their own stories.
- [ ] Only the Owner can delete a board or change an Admin's role.
- [ ] Only Super Admins can open Super Admin. Everyone else gets the 403 screen, and the API returns 403.
- [ ] Row-level security tests pass for every workspace table.

## 4. Safety and consent
- [ ] Anyone, signed in or not, can request a takedown, including from the story panel.
- [ ] The workspace Owner and the Super Admin both see the request. Hiding a story removes it from the board and map straight away.
- [ ] Every takedown and admin action is in the audit log.
- [ ] Consent is recorded for every person in every published story. The record is only visible to Owners and Admins.
- [ ] **(owner)** Safety contact email chosen and shown on the takedown form.

## 5. Emails
- [ ] Every beta email is sent at the right moment to the right person: invite, story submitted, new story for review, published, changes requested, declined, the three takedown emails, and the two early access emails.
- [ ] Every email has a plain-text version, a "why you got this" line and no tracking.
- [ ] Replies reach the monitored inbox.
- [ ] **(owner)** Read every email's wording.

## 6. Quality
- [ ] `npm run build`, `npm run typecheck` and `CORKFOLK_DEV=1 npm test` pass, and CI is green.
- [ ] Every beta screen matches its design on desktop (1440 px) and phone (390 px).
- [ ] Keyboard-only use works: focus is visible, menus and dialogs close with Escape.
- [ ] Animations respect reduced motion.
- [ ] 404, 403, 500 and session-expired screens work.
- [ ] No demo content or demo buttons on any signed-in page.

## 7. Legal and content
- [ ] **(owner)** Privacy, Terms, Community guidelines and Cookies approved. Date: ____
- [ ] **(owner)** Landing page copy approved.
- [ ] Every footer link goes to a page that exists.
- [ ] Pages stay `noindex` until the owner decides on a public launch.

## 8. Operations
- [ ] Production env vars complete, and `/api/health` returns ok.
- [ ] Uptime monitor on `/api/health` alerts the owner.
- [ ] Restore runbook rehearsed on the dev branch.
- [ ] Production smoke test done with a test workspace, then the test data removed.
- [ ] **(owner)** Beta groups chosen and invited.
