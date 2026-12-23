# B4: Workspaces, boards and people

**Status:** In review
**Depends on:** B0, B1

## Why it's needed on day 1

Owners create a workspace and boards, invite people and manage their roles. Most functions exist (`workspaces.ts`, `boards-create.ts`, `boards-patch.ts`, `members.ts`, `invites.ts`, `workspace-invites.ts`).

## Designs

In `design/corkfolk.pen`, all screens marked `[Beta]` on: `05 Workspace` and `M05 Workspace` [Beta]: Workspace Home, Role View - Owner, Member, Viewer, Workspace - Create, Create Board, Board - Create, Board - Edit Settings. `06 People & Roles` and `M06` [Beta]: Members & Roles, Member - Invite, Change Role, Remove, Contributor Invite Link, Accept Invite, Invite - Signed Out, Expired or Used, Different Email. `08 Settings` > Profile Settings and `M08` > Settings Home.

Build desktop and phone from the same page with responsive CSS. Look up each screen in [docs/DESIGN-MAP.md](../../../docs/DESIGN-MAP.md).

## Code

`workspace.html`, `create.html`, `admin.html`, `accept-invite.html` and their `src/pages/*.js`; functions listed above plus `me.ts`.

## Tasks

- [x] Workspace home per role: Owner and Admin see usage, boards and the review queue count; Contributors see their boards and their stories with status; Viewers see read-only boards and how to ask for access.
- [x] First run: create a workspace (name), then the first board.
- [x] Create board: name, description, template (Family, Team, Investigation, Community), visibility (private, link, public), consent questions on, roles summary. At the board limit, show "Upgrade to add more" as a disabled path with an explanation (no billing in beta).
- [x] Board settings: edit name, description, visibility; archive (Owner and Admin). Delete board stays Owner-only with typed confirmation.
- [x] Members & roles: invite by email with a role, pending invites with resend and revoke, change role (Owner rules from DESIGN-DECISIONS: only the Owner changes an Admin; nobody else can make an Owner), remove a member with a choice about their stories.
- [x] Contributor invite links: role, expiry (creator chooses), max uses, turn off.
- [x] Accept invite: signed in, signed out (sign in with the invited email), expired or used, different email.
- [x] Profile settings (minimal): name and email shown, sign out, link to Privacy. Everything else in settings is After beta.

## Done when

- An Owner can go from first sign-in to a board with an invited Contributor in under 3 minutes on a phone.
- Role rules hold in the API, not only the UI (tests for: Admin can't change an Admin; Contributor can't invite; Viewer can't create).
- All four invite states show their designed screen.
- `npm run build`, `npm run typecheck` and `CORKFOLK_DEV=1 npm test` pass.

## Not in this workstream

Anything marked `[After beta]` or `[Later]` in Pen, even if it's on the same page. If it's tempting, add it to [2-after-beta](../../2-after-beta/README.md) instead.

## Open questions

(none yet)

## Log

- 2026-12-23 (Round 3, agent1): `boards-patch.ts` now refuses every change to a suspended board (status, settings, delete), or one whose owner is banned, unless the caller is a Super Admin; only a plain role 403 falls back to the workspace policy path, never `BOARD_SUSPENDED`. Closes the archived-then-active bypass. `boards-create.ts` sets `workspace_id` from the personal workspace and no longer swallows "mock SQL" errors. `workspace.js` shows an error when pending invites fail to load, and `enterDemoMode` refuses to run for a signed-in user. Tests in `tests/round3-agent1.test.ts`. Note: `tests/integration/dev-rls.test.ts` fails in setup on Neon dev because the dev database already has a NOT NULL `person_consent_status` (from another branch's migration); not caused by this change.
- 2026-12-23 (Round 2): `boards-patch.ts` now calls `requireBoardRole` on every path, blocks non-Super-Admin from lifting a board suspension (`403`), restricts board deletion to workspace Owner with `confirmSlug` confirmation (`400`/`403`), and `boards-get.ts` + `stories-submit.ts` hide archived boards from public (`404`) and refuse submissions to archived boards (`403`). Removed hard-delete story option on member removal (`workspaces.ts`, `workspace.html`), removed silent `.catch` on `workspaces.ts` queries, enforced personal workspace plan policy in `boards-create.ts` when `workspaceId` is omitted, and ensured `workspace.js` never shows demo workspaces to signed-in users. Added Round 2 tests in `tests/b4-rbac-api.test.ts`.
- 2026-12-23: Implemented role-aware workspace home (`workspace.html`, `src/pages/workspace.js`, `netlify/functions/workspaces.ts`) with boards & review queue counts, Contributor `My stories` with status tags, Viewer read-only access guidance, pending invites (resend/revoke), story-action choice on member removal, and minimal Profile settings. Added `workspaceId` & disabled `"Upgrade to add more"` board-limit state in `create.html` / `src/pages/create.js` / `netlify/functions/boards-create.ts`. Added Admin+Owner board archiving and Owner-only typed-confirm deletion in `admin.html` / `src/pages/admin.js` / `netlify/functions/boards-patch.ts` / `netlify/functions/boards-get.ts` + migration `db/migrations/0012_board_archived_status.sql` (needs apply on dev/prod). Added dedicated expired/used and different-email states in `accept-invite.html` / `src/pages/accept-invite.js`. Added API RBAC & lifecycle tests in `tests/b4-rbac-api.test.ts`.
