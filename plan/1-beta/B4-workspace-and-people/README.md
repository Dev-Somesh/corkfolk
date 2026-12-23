# B4: Workspaces, boards and people

**Status:** Not started
**Depends on:** B0, B1

## Why it's needed on day 1

Owners create a workspace and boards, invite people and manage their roles. Most functions exist (`workspaces.ts`, `boards-create.ts`, `boards-patch.ts`, `members.ts`, `invites.ts`, `workspace-invites.ts`).

## Designs

In `design/corkfolk.pen`, all screens marked `[Beta]` on: `05 Workspace` and `M05 Workspace` [Beta]: Workspace Home, Role View - Owner, Member, Viewer, Workspace - Create, Create Board, Board - Create, Board - Edit Settings. `06 People & Roles` and `M06` [Beta]: Members & Roles, Member - Invite, Change Role, Remove, Contributor Invite Link, Accept Invite, Invite - Signed Out, Expired or Used, Different Email. `08 Settings` > Profile Settings and `M08` > Settings Home.

Build desktop and phone from the same page with responsive CSS. Look up each screen in [docs/DESIGN-MAP.md](../../../docs/DESIGN-MAP.md).

## Code

`workspace.html`, `create.html`, `admin.html`, `accept-invite.html` and their `src/pages/*.js`; functions listed above plus `me.ts`.

## Tasks

- [ ] Workspace home per role: Owner and Admin see usage, boards and the review queue count; Contributors see their boards and their stories with status; Viewers see read-only boards and how to ask for access.
- [ ] First run: create a workspace (name), then the first board.
- [ ] Create board: name, description, template (Family, Team, Investigation, Community), visibility (private, link, public), consent questions on, roles summary. At the board limit, show "Upgrade to add more" as a disabled path with an explanation (no billing in beta).
- [ ] Board settings: edit name, description, visibility; archive (Owner and Admin). Delete board stays Owner-only with typed confirmation.
- [ ] Members & roles: invite by email with a role, pending invites with resend and revoke, change role (Owner rules from DESIGN-DECISIONS: only the Owner changes an Admin; nobody else can make an Owner), remove a member with a choice about their stories.
- [ ] Contributor invite links: role, expiry (creator chooses), max uses, turn off.
- [ ] Accept invite: signed in, signed out (sign in with the invited email), expired or used, different email.
- [ ] Profile settings (minimal): name and email shown, sign out, link to Privacy. Everything else in settings is After beta.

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

(add a dated line each session)
