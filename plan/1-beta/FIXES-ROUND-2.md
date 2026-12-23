# Beta fixes, round 2 (from Claude's review, 23 Dec 2026)

Read `plan/AGENT-RULES.md` first. Work on your own branch, the same one you used before. Don't merge
to main; Claude reviews and merges. Don't touch Neon production or Netlify production.
Run `npm run build`, `npm run typecheck` and `CORKFOLK_DEV=1 npm test` before you push. Add a test
for every fix. Log what you did in your workstream README.

main already has B0 merged. Rebase your branch on `origin/main` first.

## Owner decisions that apply to everyone
- Keep "We aim to respond within 48 hours" wherever it appears. Use the same wording everywhere.
- Every page stays `noindex`. Don't add `index, follow` anywhere.
- Beta sign-up is invite only. Open sign-up is off in Neon Auth production.
- Safety and takedown contact is `corkfolk+safety@someshbhardwaj.dev`. Use it on the takedown page and guidelines. General contact stays `corkfolk@someshbhardwaj.dev`.

## agent1 (B1, B4): beta/agent1
1. `boards-patch.ts`: only a Super Admin can lift a suspension. A workspace Admin setting
   `status:"active"` on a suspended board must get 403. Every path calls `requireBoardRole`.
2. Archived boards: `boards-get.ts` must not show them publicly (404 for the public, still visible
   to members). Submissions to an archived board must be refused.
3. Board delete: only the workspace Owner can delete, and the API needs a confirmation field
   (for example the board slug typed back).
4. Migration numbers: keep yours as `0012_board_archived_status.sql`. agent3 renames theirs.
5. Smaller: removing a member should not hard-delete their stories; don't hide DB errors behind
   empty lists; `boards-create` without a workspaceId must still check the plan policy; make sure
   the demo workspaces in `workspace.js` never show to signed-in users.

## agent2 (B2, B3): beta/agent2
1. Consent: send guardian name, relationship and how they agreed to the server, store them in
   `consent_records`, and validate per-person consent on the server. The browser check is not enough.
2. Map: never fall back to exact lat/lng (`map.js` around 845-855). If the place has no country
   match, don't put a pin on the map. Country level only.
3. "Save as draft" must load back.
4. Error screens: choose them by API error code, not by matching the message text.
5. Build "Contributors edit their own stories only": an API path plus a server check.
6. agent4 also changed `src/pages/submit.js`. Rebase after agent4 merges if Claude asks.

## agent3 (B5, B6): beta/agent3
1. Rename `0012_takedown_b5.sql` to `0014_takedown_b5.sql`.
2. Merge the local `sd2-cdn-purge` work (cache purge after hide or remove) into your branch, or
   call the same purge helper from hide and remove, so a removed story disappears straight away.
3. A takedown can only be decided once. A second decision gets 409.
4. Delete your `sendEarlyAccessInviteEmail`; agent4's version is kept.
5. Owner reply must not set `resolved_by` while the request is still open. Only Owners and Admins
   see the requester's email. Remove the hard-coded role names from the `resolved_role` CHECK.
6. **Early access and invites (new, owner request).** In Super Admin, show everyone who asked for
   early access, with:
   - name, email, date asked, status: Waiting, Invited, Joined (signed in at least once), Active
     (created a board or story);
   - for joined people: last sign-in, boards, stories, workspace;
   - filters by status and a count of each at the top;
   - an Invite button. It creates the Neon Auth account through the Neon API (open sign-up is off,
     so they can't create it themselves), sets `invited_at` and `invited_by`, then sends the invite
     email. If the account or the email fails, show the error and don't mark them Invited.
     Resending is limited to once per 24 hours per person. Every invite is in the audit log.
   - The invite email says "You're invited to the Corkfolk beta. Sign in with this email address to
     get started." Never "your account is ready".
   - Anyone who signs in without an invite sees a friendly "Corkfolk is invite only for now. Ask for
     early access" screen and gets no workspace.
   Use the designs in `design/corkfolk.pen` (page 08 Super Admin) for layout.

## agent4 (B7, B8, B9): beta/agent4
1. Drafts must never save or restore consent or guardian checkboxes. Don't store the contact email
   in the draft either.
2. "Ask for changes": link the contributor to their existing story (or ask them to reply), not to
   the blank form. Only email when the status actually changes.
3. The email footer says "You are an Owner or Editor".
4. The early-access confirmation is only sent the first time an address signs up.
5. Check: the contact email on anonymous submissions belongs to the contributor. Make the form
   label say so.

## Merge order (Claude does this)
agent1, then agent3 (with the cache purge), then agent4, then agent2. Migrations go to Neon dev
first. Production only with the owner's yes.
