# Corkfolk build plan

This is where the work to launch Corkfolk is organised. It is written for the coding agents (Claude, Gemini or Antigravity) and for the owner, who reviews and decides.

**Start here:**
1. Read [AGENT-RULES.md](AGENT-RULES.md). It applies to every task.
2. Pick the first open workstream in [1-beta/README.md](1-beta/README.md), following the order and dependencies there.
3. Check [SYSTEM-DESIGN-FIXES.md](SYSTEM-DESIGN-FIXES.md) (SD1 to SD7). SD1, SD2 and SD6 are needed before the beta, and they overlap with B3, B4, B5 and B8.
4. Before calling the beta done, check [BETA-CHECKLIST.md](BETA-CHECKLIST.md).

## The three phases

| Phase | What it means | Where |
|---|---|---|
| **1. Beta** (day 1) | The smallest Corkfolk that real invited groups can use safely. People sign in, create a board, invite people, submit stories with consent, review them and see them on the board and map. Anyone can ask for a takedown. We can watch over it all. | [1-beta/](1-beta/) |
| **2. After beta** | Things the beta will ask for soon: fuller settings, notifications, workspace switching, read-only limits, help center, direct consent requests to named people. | [2-after-beta/](2-after-beta/README.md) |
| **3. Later** | Paid plans and billing, custom roles, per-board access, version history, export, bulk actions, pricing page, changelog. | [3-later/](3-later/README.md) |

**Everything in the beta is free.** No billing code ships until the owner decides plans and prices (D1 to D6 in [docs/LAUNCH-CHECK-2026-12-23.md](../docs/LAUNCH-CHECK-2026-12-23.md)).

## Sources of truth

| What | Where |
|---|---|
| **What a screen looks like** | `design/corkfolk.pen` (open in Pen). Each screen's name ends in `[Beta]`, `[After beta]` or `[Later]`. Desktop pages are `00` to `13`, phone pages are `M01` to `M12`. |
| **Which code builds a screen, and who sees it** | [docs/DESIGN-MAP.md](../docs/DESIGN-MAP.md) |
| **Product decisions behind the designs** | [docs/DESIGN-DECISIONS.md](../docs/DESIGN-DECISIONS.md) |
| **Every flow and whether it's designed** | [docs/DESIGN-COVERAGE.md](../docs/DESIGN-COVERAGE.md) |
| **Roles and plans model** | [docs/RBAC-AND-PLANS.md](../docs/RBAC-AND-PLANS.md) |
| **API and database** | [docs/API-SPEC.md](../docs/API-SPEC.md), [docs/DATABASE.md](../docs/DATABASE.md) |
| **Consent rules** | [docs/FEED-GUIDE.md](../docs/FEED-GUIDE.md), [docs/MEDIA-AND-CONSENT.md](../docs/MEDIA-AND-CONSENT.md) |
| **Project rules** | [CLAUDE.md](../CLAUDE.md) |

## How the work is tracked

- **Status lives in each workstream's README:** a task list with `[ ]` and `[x]`. Tick a box only when the acceptance check for it passes.
- **Each workstream has a status line at the top:** Not started, In progress (agent name and date), In review, or Done.
- **Claim a workstream before you start,** by setting its status line, so two agents don't take the same one.
- **When you finish a session,** add a dated line to the workstream's "Log" section: what changed, what's left, anything the owner must decide.

## What only the owner can do

- Read and approve the legal text: Privacy, Terms, Community guidelines, Cookies.
- Choose the real safety contact email for takedowns.
- Decide plans, prices and limits.
- Pick the beta groups and send their invites.
- Approve any change to production data or settings.
- Review all public-facing copy before it goes live.
