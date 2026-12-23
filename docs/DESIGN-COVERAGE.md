# Design coverage

Audit date: 23 Dec 2026. Design file: `design/corkfolk.pen` (page "Corkfolk").
Sources read: root HTML pages, `src/pages/*.js`, `netlify/functions/*.ts`, `netlify/functions/_lib/*.ts`,
`db/migrations/*.sql`, and the docs `LAUNCH-CHECK-2026-12-23.md`, `RBAC-AND-PLANS.md`, `ASSIGNMENTS.md`,
`FEED-GUIDE.md` and `MEDIA-AND-CONSENT.md`.

Status key:
- **Frame name**: a frame for this case is already in the file.
- **in progress**: another design agent is building it now (Super Admin sections, System UI kit and error pages, profile and settings, role views and mobile, CRUD flows). Check again when they finish.
- **missing**: nobody has designed it yet.

Plan names, limits and prices are placeholders until decisions D1 to D6 are made. Check every number against the code and the plan doc.

## Frames in the file (top level, at audit time)

Components, Super Admin, Story Card, Story Card Note, Landing, Workspace Home, SA - Takedowns, SA - Audit Log,
SA - People, SA - Workspace Detail, SA - Early Access, Board, Story Open, Sign In - Email, Sign In - Code, Map,
Guide, Create Board, Story Review Queue, Members & Roles, Plan & Billing, System UI Kit, Takedown Request,
Submit Story, Accept Invite, Legal Page, Role View - Owner, Role View - Member, Role View - Viewer,
Profile Settings, Notification Settings, Security & Sessions, Story - Create, Email Layout (component),
and 23 `Email - *` frames (listed under Emails below).

## Public

| Use case | Who | Frame | Notes |
|---|---|---|---|
| Landing page and hero | Anyone | Landing | |
| FAQ, including wave-based onboarding | Anyone | Landing | A person must review the copy (E1) |
| Early access form: idle, sending, success | Anyone | Landing | Success state not shown as its own state |
| Early access errors: rate limit, server error, bot check failed | Anyone | Early Access - Error (n2v0fD) | One friendly error state is enough |
| Guide page | Anyone | Guide | |
| Privacy and Terms pages | Anyone | Legal Page | Privacy must mention ip_hash and 12-month retention |
| Nav when accounts are not open ("Accounts open soon") | Anyone | Accounts Open Soon (oT1qB) | P0-2 |
| Corkfolk badge, and the badge removed on paid plans | Anyone, Owner | Billing Components (TZTIg), Paid Plan Badge component (ONBH7) | |
| Pricing page | Anyone | Pricing (j8hO4X) | Blocked on D1 (G11) |

## Auth

| Use case | Who | Frame | Notes |
|---|---|---|---|
| Enter email, "Email me a code" | Anyone | Sign In - Email | |
| Enter 6-digit code, paste support | Anyone | Sign In - Code | |
| Wrong or expired code | Anyone | Sign In - Wrong Code (w4XJJl); Sign In - Code Expired / Resend Cooldown (vhCf7) | Not clearly handled in `login.js` either |
| Resend code with cooldown | Anyone | Sign In - Code Expired / Resend Cooldown (vhCf7) | |
| Too many code requests (429) | Anyone | Sign In - Too Many Attempts (WoOeE) | |
| Accept Terms and Privacy on first sign-in | New user | First Sign-In - Accept Terms (NFasv) | G4 |
| Terms changed, accept again (blocking modal) | User | Terms Updated - Accept Again (HFJfu) | |
| Google sign-in button (when enabled) | Anyone | Sign In - Email | Check it is shown only when enabled |
| Session expired, sign in again and return | User | in progress | System UI kit |
| Account suspended or banned (locked screen) | User | Account Suspended (NMb9Q) | |
| Sign out from profile menu | User | in progress | Profile and settings |
| Auth not configured (500) | Anyone | in progress | Error pages |

## Board and map

| Use case | Who | Frame | Notes |
|---|---|---|---|
| Public board wall | Anyone | Board | |
| Filters and search, "No stories match yet" | Anyone | Board (filters only) | Empty result state missing |
| Board with zero stories | Anyone, Owner | Board - Empty | First-run empty wall |
| Story modal: quote, story, photo, video, listen | Anyone | Story Open | |
| Map with pins and filters | Anyone | Map | Uses real country shapes |
| Map pin popover | Anyone | Map | Check popover is shown |
| Map with no located stories | Anyone | Map - No Places Yet | |
| Map loading or failed | Anyone | in progress | System UI kit |
| Private board, signed out (401) | Guest | in progress | Error pages |
| Private board, no access (403) | Signed-in non-member | in progress | Error pages |
| Board not found (404) | Anyone | in progress | Error pages |
| Suspended board notice | Anyone | missing | |
| Create board form and template choice | Owner, Admin | Create Board | |
| Pick or create workspace inside create flow | Owner | missing | |
| Board limit reached on create | Owner | missing | Upgrade prompt |
| Board settings: title, tagline, roles, map labels, card shape | Owner, Admin | in progress | CRUD flows |
| Visibility public, unlisted, private (locked on plan) | Owner, Admin | in progress | CRUD flows |
| Search engine indexing toggle | Owner | missing | |
| Custom roles for a board | Owner, Admin | in progress | CRUD flows; role names come from `BOARD.roles` |
| Delete board, two-step confirm | Owner, Admin | in progress | CRUD flows, confirm dialog in UI kit |
| Board collaborators: add, remove, last owner guard | Owner | Board - Collaborators | |
| Editors per board limit | Owner | Board - Collaborators | |

## Stories

| Use case | Who | Frame | Notes |
|---|---|---|---|
| Submit story form (invite link or member) | Contributor, guest | Submit Story | |
| Create story inside the app | Contributor, Editor | Story - Create | |
| Consent checklist, subject name and contact | Contributor | Submit Story | Check all fields are shown |
| Minor toggle with guardian confirmation | Contributor | Story - Person Is a Minor | |
| Photo upload progress and "Uploaded" | Contributor | Story - Uploading Photos | |
| Upload errors: too big, wrong type, broken file | Contributor | Story - Upload Failed | |
| Storage full on upload | Contributor | missing | |
| Video link field and invalid link | Contributor | missing | |
| Bot check: challenge, failed, unavailable | Contributor | Story - Bot Check | |
| Submit success "Thanks, under review" | Contributor | Story - Submitted | |
| Submit rate limit (429) | Contributor | missing | |
| Dead invite link: expired, turned off, full | Guest | Story - Invite Link Dead | Needs its own screen |
| Board full (stories limit) | Contributor | Story - Board Full | |
| Viewer tries to submit (403) | Viewer | in progress | Role views |
| Review queue, list and empty | Owner, Admin, Editor | Story Review Queue | Empty state not shown |
| Approve, request changes, decline, archive, edit | Editor and up | Story Review Queue | Edit form in CRUD flows (in progress) |
| Minor without guardian blocks approval | Editor | missing | |
| Private consent record panel | Owner, Editor | Story - Private Consent Record | |
| Hard delete story with confirm | Owner, Editor | in progress | CRUD flows |
| Contributor invite links: create, expiry, cap, revoke, copy | Owner, Admin, Editor | Contributor Invite Link | |
| Admin welcome banner for new owners | Owner | missing | |

## Workspace

| Use case | Who | Frame | Notes |
|---|---|---|---|
| Workspace home with boards and usage | Member | Workspace Home | |
| Create workspace | User | in progress | CRUD flows |
| Workspace switcher | Multi-workspace user | Workspace Switcher Open | |
| Workspace not found or suspended | Member | in progress | Error pages |
| Read-only mode banner when over limits | All | Workspace - Read Only | |
| Rename or delete workspace | Owner | in progress | CRUD flows |
| Transfer ownership | Owner | missing | |
| Export all workspace data | Owner, Admin | Workspace - Export | |
| What each role sees | Owner, Member, Viewer | Role View - Owner, Role View - Member, Role View - Viewer | Admin and Contributor views in progress |

## Members and roles

| Use case | Who | Frame | Notes |
|---|---|---|---|
| Members table | Owner, Admin | Members & Roles | |
| Invite by email (modal) | Owner, Admin | in progress | CRUD flows |
| Pending invites: resend, revoke | Owner, Admin | Members & Roles | Check rows are shown |
| All seats in use | Owner | Seats Full (d3Mdoq) | |
| Role cannot invite (disabled, with reason) | Member, Viewer | in progress | Role views |
| Change role, blocked options with reasons | Owner, Admin | in progress | CRUD flows |
| Remove member or leave workspace | Owner, Admin, Member | in progress | CRUD flows |
| Roles locked by plan | Owner | Roles Locked by Plan (tPQ8H) | |
| Accept invite: signed in, joining, joined | Invitee | Accept Invite | |
| Accept invite while signed out | Invitee | Invite - Signed Out (rGNsX) | |
| Invite expired, already used, not found | Invitee | Invite - Expired or Used (MiQCm) | |
| Invite sent to a different email | Invitee | Invite - Different Email (Kppu1) | Switch account prompt |

## Billing and limits

| Use case | Who | Frame | Notes |
|---|---|---|---|
| Plan, usage meters and billing | Owner | Plan & Billing | |
| Upgrade (checkout) | Owner | Checkout (exwjS) | G9, not built |
| Invoices and payment method | Owner | Invoices (wbukc) | G9 |
| Downgrade, showing what goes read-only | Owner | Downgrade Plan (SpB5U) | G10 |
| 14-day grace banner after downgrade | Owner | Downgrade Plan (SpB5U), Payment Failed - Grace Period (ttflM) | |
| Payment failed warnings | Owner | Payment Failed - Grace Period (ttflM) | |
| 80% usage banner | Owner | Usage 80% Banner (eZxVB) | Email designed |
| Limit reached modal | Owner | Limit Reached Modal (j7v89) | Email designed |
| Locked feature upsell pattern | Owner | Feature Locked Upsell (pgJH1) | |

## Super admin

| Use case | Who | Frame | Notes |
|---|---|---|---|
| Overview and platform metrics | Super Admin | Super Admin | |
| Platform alerts (storage, egress) | Super Admin | in progress | Super Admin sections |
| People: list, search | Super Admin | SA - People | |
| Suspend or ban with reason | Super Admin | in progress | Dialog |
| Override plan or limits | Super Admin | in progress | |
| Workspace and board detail, suspend | Super Admin | SA - Workspace Detail | |
| Transfer board ownership | Super Admin | in progress | |
| Emergency story delete with reason | Super Admin | in progress | |
| Takedown queue | Super Admin | SA - Takedowns | |
| Audit log | Super Admin, Owner | SA - Audit Log | Owner view of audit log missing |
| Early access waves | Super Admin | SA - Early Access | |
| Not a super admin (403) | Anyone | in progress | Error pages |
| Demo content must not show on production | Super Admin | Super Admin | The user saw demo data on prod; design should show real empty states |

## Takedown and consent

| Use case | Who | Frame | Notes |
|---|---|---|---|
| "Request edit or removal" link on a story | Anyone | Story Open | Check the link is visible |
| Takedown form, submitting, success | Anyone | Takedown Request | Success state check |
| Takedown rate limit | Anyone | Takedown - Too Many Requests (GLRcg) | |
| Owner handles a takedown: view, complete, reject | Owner, Editor | Owner - Takedown Notice (hEPdU) | Workspace side; super admin side exists |
| Consent request page for a named person (Yes / No landing) | Named person | Consent - Review Request (k3M8w); Thank You (Yes) (w938Qa); Declined (No) (bde67); Link Expired (YvqUq) | Email designed, landing page is not |
| Consent withdrawn confirmation page | Named person | Consent - Withdraw Later (l6T8d) | |

## Settings

| Use case | Who | Frame | Notes |
|---|---|---|---|
| Profile and display name | User | Profile Settings | |
| Notification settings | User | Notification Settings | |
| Sessions and security | User | Security & Sessions | |
| Export my data | User | in progress | Profile and settings |
| Delete my account, blocked while owning a shared workspace | User | in progress | Profile and settings |
| Profile menu top right | User | in progress | The user noted it is missing in the live app |

## System states

| Use case | Who | Frame | Notes |
|---|---|---|---|
| Toasts, confirm dialogs, loading skeletons | All | System UI Kit | |
| 400, 405 fallback toast | All | in progress | |
| 500 with reference ID | All | in progress | Error pages |
| 503 maintenance | All | in progress | Error pages |
| Offline, retry | All | in progress | |

## Emails

All use the `Email Layout` component (`vETbR`), based on `renderEmailLayout` in `netlify/functions/_lib/email.ts`.
"Sent by code" means a sender exists today. Everything else still needs code.

| Email | To | Frame (id) | Notes |
|---|---|---|---|
| Sign-in code | User | Email - Sign-in Code (jgJRx) | Sent by Neon Auth, not our code; its template must be set in Neon |
| Welcome | New user | Email - Welcome (Hee7W) | |
| Workspace invite | Invitee | Email - Workspace Invite (PSSwC) | Sent by code |
| Invite reminder | Invitee | Email - Invite Reminder (r0DhNm) | Resend uses the invite template today |
| Story submitted | Contributor | Email - Story Submitted (mM5Ll) | |
| New story for review | Owner, Admin, Editor | Email - New Story For Review (CyIrF) | |
| Story published | Contributor | Email - Story Published (AJStt) | Sent by code |
| Changes requested | Contributor | Email - Changes Requested (v0Scm) | |
| Story declined | Contributor | Email - Story Declined (wdqwO) | |
| Consent request (Yes / No) | Named person | Email - Consent Request (lm21E) | |
| Consent received | Named person | Email - Consent Received (z3ST1r) | |
| Takedown received | Requester | Email - Takedown Received (WTUzh) | Sent by code |
| Takedown notice | Board owner | Email - Takedown Notice To Owner (PwvWt) | Sent by code |
| Takedown resolved | Requester | Email - Takedown Resolved (h0MJrw) | Sent by code (completed variant) |
| Role changed | Member | Email - Role Changed (tqu4Z) | |
| Removed from workspace | Member | Email - Removed From Workspace (G3e0CO) | |
| Usage at 80% | Owner, Admin | Email - Usage Alert 80 (HllGQ) | Sent by code |
| Usage at limit | Owner, Admin | Email - Usage Alert Limit (hcUYB) | Sent by code |
| Plan changed / receipt | Owner | Email - Plan Receipt (Xv5Tv) | Placeholder amounts |
| Weekly digest | Owner, Admin, Editor | Email - Weekly Digest (VIWON) | |
| Early access confirmation | Signup | Email - Early Access Confirmation (HfxMs) | |
| Early access invite | Signup | Email - Early Access Invite (P1oed) | |
| Account deleted | User | Email - Account Deleted (SRIcw) | |
| Payment failed, grace period reminders | Owner | Email - Payment Failed (QFOgc), Email - Grace Period Reminder (K21Gt) | Needed once billing exists |
| Owner uptime alert | Ops | Email - Owner Uptime Alert (G6NL8b) | Plain text is fine |

## Mobile

| Use case | Who | Frame | Notes |
|---|---|---|---|
| Board wall, full-screen story, filter drawer | Anyone | in progress | Role views and mobile |
| Map with pinch, tap pin, bottom sheet | Anyone | in progress | |
| Submit with camera upload | Contributor | in progress | |
| Code entry with one-time-code autofill | User | in progress | |
| Admin and workspace tables as cards | Admin | in progress | |

All example names and addresses in the designs are made up. Any copy in these frames must be read by a person before real users see it.
