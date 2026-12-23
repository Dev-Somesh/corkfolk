# Beta fixes, round 3 (from Claude's review, 23 Dec 2026)

Same rules as round 2: read `plan/AGENT-RULES.md`, stay on your own branch, rebase on `origin/main`
first (main now has the +safety address change), don't touch production, and run build, typecheck
and `CORKFOLK_DEV=1 npm test` before pushing.

**New rule:** any change that touches database permissions (RLS) needs a test that runs against the
real Neon dev database as `corkfolk_app`, not only mocks. Round 2 had a feature that passed mocked
tests but does nothing on the real database.

## agent1: beta/agent1
1. **Suspension bypass (blocker).** In `boards-patch.ts`, if the board is `suspended`, refuse every
   change (status, settings, delete) unless the user is a Super Admin. Only fall back on a plain
   role 403, never on `BOARD_SUSPENDED` or a banned owner. Test: Admin sets archived then active on a
   suspended board, both must fail.
2. `boards-create.ts`: when the personal workspace is looked up, set `workspace_id` on the new board.
   Remove the "mock SQL" error swallowing from the handler.
3. `workspace.js` around 811 and 837: show an error when invites fail to load, not an empty list.
4. Prove the demo workspaces (`enterDemoMode`, around line 1091) can't show to a signed-in user, with
   a test.

## agent2: beta/agent2 (merge after agent4, so rebase then)
1. **Contributor edits (blocker).** Add migration `0016_contributor_own_story_rls.sql`: let the
   creator update their own story only while they still hold a board role, and force
   `status='pending_review'`. If you keep contributor delete, add a matching delete rule, otherwise
   revert that change. PATCH returns 404 or 409 when no row changed. Test against Neon dev as
   `corkfolk_app`.
2. **Leak (blocker).** The "not your story" error from GET `/api/stories/:id` must contain no story
   details.
3. A contributor edit of a published story purges the board cache (use `_lib/cache.ts` once agent3
   merges, or call the same helper) and writes the audit log. Manager edits are logged too. Check
   `countryIso` is a 2 letter code.
4. `personConsentStatus` is required. No default to "yes".
5. Delete `resolveCoordsForProgramKey` in `map.js` and make sure no public endpoint returns exact
   lat/lng.

## agent3: beta/agent3
1. **Invite-only bypass (blocker).** Move the invite check into `syncAndLoadAccount` /
   `withRequestAuth` so no endpoint creates an `accounts` row for someone who isn't invited and isn't
   a Super Admin. Existing accounts keep working. Test: an uninvited session calling
   `/api/workspaces` first still gets `INVITE_ONLY` everywhere.
2. **Safety address (blocker).** `takedown.html` uses `corkfolk+safety@someshbhardwaj.dev`.
3. Only Owners and Admins see the requester's email and decide takedowns. Editors don't. Fix the
   legacy branch that sets `resolved_by` while the request is open.
4. Check the Neon create-user call against Neon's docs (the CLI has `neon neon-auth user create`,
   which uses the same API). Put the exact endpoint and body in a comment with the doc link.
5. Make the resend limit and the takedown decision race-safe with a conditional UPDATE
   (`... WHERE invited_at IS NULL OR invited_at < now() - interval '24 hours' RETURNING`).
6. Use agent4's `sendEarlyAccessInviteEmail` instead of building the email inline (agent4 merges
   after you, so leave a TODO and Claude will wire it, or import it if it exists).
7. Fix the header comment in `0014_takedown_b5.sql`.

## agent4: beta/agent4
1. **Invite email wording (blocker).** `sendEarlyAccessInviteEmail` says: "You're invited to the
   Corkfolk beta. Sign in with this email address to get started." No "your spot is ready" or
   "create your first workspace".
2. **Safety address.** Use `corkfolk+safety@someshbhardwaj.dev` for takedowns and safety in
   `guidelines.html`, `contact.html` and `cookies.html`. Rebase on main to pick up Privacy and Terms.
3. "Ask for changes" and "declined" emails: pass the story link when the contributor has an account,
   otherwise say "reply to this email". Status goes to `pending_review`, not `draft`, so it doesn't get
   stuck.
4. Remove the "School / Educator, Student" row from the roles table in `guide.html` (around line 151).
5. Remove the dead `isMinorCheck.checked` check in `submit.js` around line 326.

## Merge order (Claude does this)
agent1, agent3, agent4, then agent2 (rebased on the others).
