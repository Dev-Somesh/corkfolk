# System design fixes (SD1 to SD7)

From a system design review of `main` at `577b5c3` on 23 Dec 2026. Each task below is a self-contained brief for one agent.

**Before you start:** read [AGENT-RULES.md](AGENT-RULES.md) and [CLAUDE.md](../CLAUDE.md). They win if anything here disagrees. Re-check every finding against the current code first: line numbers and details may have moved since the review. If a finding is already fixed, tick it and say so in your log.

## Summary

| # | Fix | Priority | Depends on | Overlaps with | Status |
|---|---|---|---|---|---|
| SD1 | Board creation ignores the chosen workspace | Before beta | none | B4 | Not started |
| SD2 | Takedowns can be served from CDN cache | Before beta | none | B5 | In review |
| SD3 | One permission model: move board endpoints to `can()` | Before billing | SD1 | B3, B4 | Not started |
| SD4 | One limits model: move to `withinLimit()` | Before billing | SD3 | B4 | Not started |
| SD5 | Limit checks can race | With SD4 | SD4 | none | Not started |
| SD6 | Emails are lost if Resend fails | Before beta (takedown emails) | none | B8, B5 | Not started |
| SD7 | Checks and watch items | Before launch | none | B10 | Not started |

**Suggested split for parallel agents:**
- **Agent A:** SD1, then SD3, then SD4 with SD5. (These touch the same files, so keep them with one agent.)
- **Agent B:** SD2.
- **Agent C:** SD6.
- **Owner, with any agent:** SD7.

**Shared files:** SD1 and SD3 touch `create.js` and `boards-create.ts`, which B4 also owns. SD2 touches the delete and review functions that B3 and B5 use. Pull and rebase often, and keep your changes to the parts your task needs.

---

## SD1: Board creation ignores the chosen workspace

**Problem.** The onboarding screen in `create.html` lets a person pick or create a workspace (`#onboardingWorkspace`). But the `POST /api/boards` body in `src/pages/create.js` (around line 397) has no workspace field, and `netlify/functions/boards-create.ts` doesn't read one. The trigger `assign_board_workspace_before_insert()` in `db/migrations/0005_workspaces_rbac.sql` then always puts the board in the creator's personal workspace.

**Effect.** Team boards end up in the wrong workspace, so team members can't see or manage them.

**Code.** `src/pages/create.js`, `netlify/functions/boards-create.ts`, `db/migrations/0005_workspaces_rbac.sql` (read only).

**Tasks**
- [ ] Send `workspaceId` from `create.js` when one is selected.
- [ ] In `boards-create.ts`, accept an optional `workspaceId` (zod, uuid). If it's given, check that the person may create boards in that workspace (at least `admin`, or whatever `can(user, "create_board", workspace)` allows in `_lib/policy.ts`). Then insert the board with that `workspace_id`.
- [ ] If it isn't given, keep today's behaviour (personal workspace).
- [ ] Return `403` for a workspace the person can't create boards in, and `404` for one they can't see. Don't reveal that a workspace exists.

**Done when**
- [ ] A test creates a board in a non-personal workspace and finds it there.
- [ ] A test shows that a `viewer` or a stranger gets `403`/`404`.
- [ ] Build, typecheck and tests pass.

---

## SD2: Takedowns can be served from CDN cache

**Problem.** `netlify/functions/boards-get.ts` caches public boards on Netlify's CDN (`Netlify-CDN-Cache-Control: public, durable, max-age=60, stale-while-revalidate=300`). Deleting, rejecting, archiving or taking down a story doesn't clear that cache.

**Effect.** A story about a real person can stay publicly visible for up to about 6 minutes after it's removed. That isn't good enough for takedowns.

**Code.** `boards-get.ts`, `stories-delete.ts`, `stories-review.ts`, `superadmin-story-delete.ts`, `takedown-request.ts` (resolve path), `boards-patch.ts` (visibility changes), `me.ts` (account deletion).

**Tasks**
- [x] Add a cache tag per board to the `boards-get` response (for example `Netlify-Cache-Tag: board-<boardId>`).
- [x] Add a small helper in `netlify/functions/_lib/` that purges a board's tag with `purgeCache({ tags: [...] })` from `@netlify/functions`. Catch and log errors (with the request ID), and never let a purge failure undo the delete.
- [x] Call it after any change that removes or hides content: story delete, reject/archive/unpublish, takedown "Hide now", super admin delete, a board changing from public to unlisted or private, and account deletion.
- [x] Check whether `stale-while-revalidate` can still serve stale content after a purge, and adjust the headers if it can.

**Done when**
- [x] A test (with the purge helper mocked) shows each removal path calls a purge with the right tag.
- [ ] On a deploy preview: delete a story, reload the public board straight away, and it's gone.

---

## SD3: One permission model (move board endpoints to `can()`)

**Problem.** There are two permission systems:
- `can()` / `requirePolicy` in `_lib/policy.ts` is used only by `workspaces.ts` and `workspace-invites.ts`.
- Board, story, invite, member and review endpoints still check the older per-board owner/editor roles. For example, `stories-review.ts` around line 184 checks `["owner", "editor"]` against board membership.

**Effect.**
- A workspace admin may be refused on a board in their own workspace.
- Per-board grants (`board_grants`) aren't honoured on those endpoints.
- Rules drift because they live in two places.

**Code.** `_lib/policy.ts`, `boards-create.ts`, `boards-patch.ts`, `boards-get.ts` (private and admin reads), `invites.ts`, `members.ts`, `admin-stories.ts`, `stories-review.ts`, `stories-delete.ts`, `stories-submit.ts` (signed-in path), `tests/rbac-policy.test.ts`. See [docs/RBAC-AND-PLANS.md](../docs/RBAC-AND-PLANS.md) for the intended model.

**Tasks**
- [ ] List every endpoint and the role check it uses today, in your log.
- [ ] For each one, load the policy context (`loadWorkspacePolicyContext`) and call `requirePolicy(user, action, resource)`. Add any missing actions to `PolicyAction`.
- [ ] Keep the old board-role check only where the policy model has no equivalent yet, and mark it with a `TODO(SD3)` comment.
- [ ] Make sure the RLS policies still agree (`has_workspace_role`, `has_board_role`). The server decides, and the database is the backstop.
- [ ] Don't hard-code role names in pages (see CLAUDE.md).

**Done when**
- [ ] There's a test matrix with workspace roles (owner, admin, editor, contributor, viewer, stranger) plus a board grant, run against each endpoint, with the expected allow or deny.
- [ ] A workspace admin can review stories on any board in their workspace.
- [ ] No endpoint is left with only the old check unless it's marked and listed in the log.

---

## SD4: One limits model (move to `withinLimit()`)

**Problem.** Limits are split the same way:
- `_lib/quotas.ts` (per **account**: `assertBoardCreationQuota`, `assertStoryQuota`, `assertMediaQuota`) is used by `boards-create`, `stories-submit`, `media-upload-url`, `media-finalize` and `superadmin-boards`.
- `_lib/entitlements.ts` `withinLimit()` (per **workspace**, from `plan_entitlements` and `usage_counters`) is used only by `workspaces` and `workspace-invites`.

**Effect.** Plan limits don't apply to boards, stories or storage, which are the things that cost money. The superadmin gauges and workspace usage can disagree.

**Code.** `_lib/quotas.ts`, `_lib/entitlements.ts`, `db/migrations/0006_plans_entitlements.sql`, the functions listed above, `tests/api-quotas-alerts.test.ts`.

**Tasks**
- [ ] Replace each account quota call with `assertWithinLimit(db, workspaceId, metric, ...)` for the board's workspace.
- [ ] Check that the `usage_counters` triggers in 0006 cover every metric used (boards, stories, storage_bytes, invite_links, seats). Add a numbered migration if one is missing, and include a backfill.
- [ ] Keep the **platform-wide** caps (storage, egress and database size for the Neon free tier) and the 80% alerts. They protect the whole service, not one plan. Decide whether they stay in `quotas.ts` or move, and write the decision down.
- [ ] Remove the account-level functions once nothing uses them.

**Done when**
- [ ] Tests show each write is blocked at 100% of the workspace limit, and that an 80% alert is recorded once, not on every request.
- [ ] Usage shown in `workspace.html` and the superadmin overview matches `usage_counters`.

---

## SD5: Limit checks can race

**Problem.** `withinLimit()` reads usage and compares it to the limit. It only locks the workspace row when called with `lockWorkspace: true`, and no caller passes that today. Two requests at the same moment can both pass at 99%.

**Tasks**
- [ ] In every write path that checks a limit (after SD4), pass `lockWorkspace: true` inside the same transaction as the insert. Or switch to an atomic conditional update on `usage_counters` (`UPDATE ... SET value = value + $n WHERE value + $n <= limit RETURNING`).
- [ ] Keep the lock short: check, insert, commit. No network calls (S3, email) while holding it.

**Done when**
- [ ] A test fires several parallel creates at a workspace one below its limit, and exactly one succeeds.

---

## SD6: Emails are lost if Resend fails

**Problem.** Emails are sent inline during the request, and failures are swallowed. For example, `stories-review.ts` around line 472 ends `sendStoryPublishedEmail(...).catch(() => {})`. Invite, takedown and usage alert emails work the same way. If Resend is down or slow, the email is lost and nobody knows.

**Effect.** Takedown confirmations and owner notices matter most. A lost owner notice can break the 48-hour promise.

**Code.** `_lib/email.ts`, every caller of `send*Email`, `cleanup-media.ts` (an existing scheduled function to copy).

**Tasks**
- [ ] Add a numbered migration for an `email_outbox` table: id, kind, recipient, payload (jsonb, no secrets), status, attempts, next_attempt_at, last_error (redacted), created_at.
  - Give it RLS with no app policies (service context only, like `platform_*` tables), the grants from 0011, and a stranger-can't-read test.
- [ ] Write the outbox row **in the same transaction** as the change that causes the email.
- [ ] Add a scheduled function (every few minutes) that sends pending rows with backoff. Mark a row failed after N attempts and raise a `platform_alerts` row.
- [ ] You may still try a send straight away after commit for speed, as long as the outbox row is the record of truth.
- [ ] Delete or anonymise sent rows after a short retention period (they hold email addresses).

**Done when**
- [ ] A test with a failing sender shows the row is retried and then sent.
- [ ] A test with a sender that always fails shows the row ends as failed and an alert is raised.
- [ ] Takedown confirmation and owner notice go through the outbox.

---

## SD7: Checks and watch items

No code needed unless a check fails.

- [ ] **Region:** confirm the Neon project region and the Netlify Functions region are the same or close. Every API call makes several database round trips. Write the regions in `docs/DEPLOY-CHECKLIST.md`.
- [ ] **Image processing time:** time `media-finalize` on a large (about 5 MB, 40 MP) photo on a deploy preview. If it gets close to the function time limit, note it as a later task (a background function or queue).
- [ ] **Rate limiting:** `rate_limits` writes to Postgres on every hit. That's fine for the beta. Note it in [2-after-beta](2-after-beta/README.md) as something to move to a cache or edge limit if traffic grows.
- [ ] **Architecture map:** update [docs/architecture-map.html](../docs/architecture-map.html) as SD1 to SD6 land. Today it shows `can()` and `withinLimit()` guarding board creation, invites and review, which is only true after SD3 and SD4.

---

## Log

Add a short entry when you finish a task: the date, the task, what changed, any new migration, and the test commands you ran.

- **2026-12-23 — SD2 (Gemini):** Added `netlify/functions/_lib/cache.ts` (`boardCacheTag`, `purgeBoardCache`, `setCachePurgerForTests`) using `purgeCache({ tags })` from `@netlify/functions`, catching and logging purge errors with the request ID without undoing mutations. Updated `netlify/functions/boards-get.ts` to emit `Netlify-Cache-Tag: board-<boardId>` for public boards and `Cache-Control: public, max-age=0, must-revalidate` (so browsers revalidate with Netlify CDN instead of serving stale from browser cache; `Netlify-CDN-Cache-Control: public, durable, max-age=60, stale-while-revalidate=300` is purged immediately by `purgeCache`). Wired `purgeBoardCache` into `stories-delete.ts`, `stories-review.ts`, `superadmin-story-delete.ts`, `takedown-request.ts` (resolve), `boards-patch.ts`, `me.ts` (account deletion), `superadmin-boards.ts` (suspend), and `superadmin-users.ts` (ban). Added `tests/sd2-cdn-purge.test.ts` and updated `tests/seo-cache-geo.test.ts`. No new migration. Verified with `npm run build`, `npm run typecheck`, and `CORKFOLK_DEV=1 npm test`. **Owner check:** verify on a Netlify deploy preview by deleting a story and reloading the public board straight away.
