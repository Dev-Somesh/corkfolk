# Phase 1: Beta (day 1)

The smallest Corkfolk that a few invited groups can use safely and happily. Everything here is free; there is no billing in the beta.

**The beta flow, end to end:**
1. An invited Owner signs in with an emailed code and accepts the Terms.
2. They create a workspace and a board.
3. They invite people as Contributors or Viewers, by email or by link.
4. A Contributor adds a story with photos and records consent for each person in it.
5. The Owner or an Admin reviews it and approves it.
6. It appears on the board and on the map.
7. Anyone can ask for a story to come down, and it's handled within 48 hours.
8. The Super Admin (the owner of Corkfolk) can see and act on all of it.

## Workstreams, in order

| # | Workstream | Depends on | Can run alongside | Status |
|---|---|---|---|---|
| B0 | [Foundations: tokens, header, profile menu, shared pieces](B0-foundations/README.md) | none | none, do this first | Not started |
| B1 | [Sign in with an emailed code](B1-auth/README.md) | B0 | B2, B5, B7, B9 | Not started |
| B2 | [Board and map](B2-board-and-map/README.md) | B0 | B1, B5, B7, B9 | Not started |
| B3 | [Submit stories and review them](B3-stories-and-review/README.md) | B0, B1 | B4, B6 | Not started |
| B4 | [Workspaces, boards and people](B4-workspace-and-people/README.md) | B0, B1 | B3, B6 | Not started |
| B5 | [Takedown requests and safety](B5-takedown-and-safety/README.md) | B0 | B1, B2 | Not started |
| B6 | [Super Admin](B6-super-admin/README.md) | B0, B5 | B3, B4 | Not started |
| B7 | [Errors and system states](B7-system-states/README.md) | B0 | everything | Not started |
| B8 | [Emails for the beta](B8-emails/README.md) | the flows it sends for | B3 to B6 | Not started |
| B9 | [Legal pages and public content](B9-legal-and-content/README.md) | B0, owner's approval | everything | Not started |
| B10 | [Launch operations](B10-launch-ops/README.md) | all | none, do this last | Not started |

**Suggested split for parallel agents, once B0 is merged:**
- **Agent 1:** B1, then B4.
- **Agent 2:** B2, then B3.
- **Agent 3:** B5, then B6.
- **Agent 4:** B7 and B8, then B9.
- **Last, together with the owner:** B10.

Several agents may share one page file (for example `admin.html` is used by B3, B4 and B5). Coordinate by keeping changes to the sections your workstream owns. Pull, and rebase often.

## What the beta leaves out on purpose

Billing and pricing, custom roles, per-board access, version history, export, bulk actions, workspace switching, full settings, notifications, direct consent requests to the people named in a story, the help center, changelog and FAQ. See [2-after-beta](../2-after-beta/README.md) and [3-later](../3-later/README.md).
