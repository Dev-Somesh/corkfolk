# Phase 2: After beta

Start these once the beta is running and people are using it. Each needs its own brief, using the same layout as the [beta workstreams](../1-beta/B0-foundations/README.md), before an agent starts on it. Screens are marked `[After beta]` in `design/corkfolk.pen`, and [docs/DESIGN-MAP.md](../../docs/DESIGN-MAP.md) lists them.

| # | Workstream | What it covers | Designs (pages) |
|---|---|---|---|
| A1 | **Consent requests to named people** | Email a person named in a story; they answer Yes, No or ask a question on a page with no sign-in. Withdraw later, expired link. New table and functions needed. | `10 Consent & Takedown`, Consent emails in `13 Emails` |
| A2 | **Full settings** | Notifications, security and sessions (devices, sign out everywhere), privacy and data (delete account), workspace settings (name, logo, role names, story fields), workspace danger zone | `08 Settings`, `M08` |
| A3 | **Notifications** | In-app bell and list; choosing email or in-app per event | `08 Settings` > Notifications Panel |
| A4 | **Limits and read-only** | Usage 80% banner, limit reached dialog, seats full, read-only workspace over limits (free tier only, before billing) | `05 Workspace`, `06`, `07 Billing` |
| A5 | **Workspace switching** | People in more than one workspace switch between them | `05 Workspace` > Workspace Switcher Open |
| A6 | **Board archive and delete** | Archive vs delete explained, typed confirmation, 30-day recovery (needs a trash table) | `05 Workspace` > Board - Archive vs Delete |
| A7 | **Super Admin acting in a workspace** | Read-only by default; edits need a reason, show a banner, are audited, and email the Owner | `05` > Role View - Super Admin Impersonating, `09` > Workspace - Super Admin Edit |
| A8 | **Help** | Help center, help articles, FAQ, permissions matrix as a help page | `11 Help & Policies`, `06` > Permissions Matrix |
| A9 | **Terms updates and suspension** | Accept again after Terms change; suspended account screen | `02 Auth` |
| A10 | **More emails** | Welcome, invite reminder, role changed, removed from workspace, account deleted, owner uptime alert | `13 Emails` |
| A11 | **Maintenance page** | Planned downtime screen | `12 System States` |

## Idea: receive safety mail in Corkfolk (owner, 23 Dec 2026)
During the beta, safety and takedown mail goes to `corkfolk+safety@someshbhardwaj.dev` (labelled in the owner's inbox).
Later, consider Resend receiving on a subdomain, passed to a Netlify function that saves each message as a takedown in
Super Admin. Check Resend's current docs first. It must never lose a message silently: retry and alert on failure.
