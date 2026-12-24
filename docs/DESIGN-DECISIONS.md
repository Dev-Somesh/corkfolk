# Design decisions

Decided 23 Dec 2026, from the review of the Pen designs (`design/corkfolk.pen`). The owner accepted these recommendations.

## Plans and limits
- **Free plan (provisional):** 3 boards, 50 stories, 10 members, 1 GB of photos. Team and Pro limits and all prices stay marked "placeholder, not final" until billing (D1-D6 in the launch check) is decided.
- **Show members as "6 of 10" everywhere,** home and billing alike, so every limit reads the same way.
- **At a limit, don't dead-end:** the action button becomes "Upgrade to add more". It opens Plan & Billing with the limit explained. Nothing is lost, and drafts are kept.

## Navigation and headers
- **Everyone signed in gets the full App Header and profile menu,** contributors included. That way anyone can always sign out, switch workspace and find their own stories.
- **The public header and footer become shared components,** used by Landing, Sign in, Guide, Takedown Request and the Legal pages.
- **Signed-out visitors see only "Get early access"** while sign-ups are closed. "Start a board" replaces it when sign-ups open.

## Board and map
- **The opened story panel gets Previous and Next buttons,** plus a close button.
- **The map is drawn from the same country data as the live map** (`public/assets/countries-110m.js`).
- **Sample numbers on the map and the list match the board.**
- **The landing hero shows a small real map preview,** not just a badge.
- **Role labels on cards are sample text only.** Live pages read them from the board's roles (`BOARD.roles`, `roleOf()`).

## Super Admin
- **Sidebar counts always match the queue they point to,** for example takedowns waiting.

## Settings and header
- **The notification bell goes into the shared App Header,** left of "New board", with an unread count.
- **The header shows the signed-in person,** not a fixed name, and the Admin tab is visible only to Super Admins.
- **The Profile Menu gets a "Settings" item** that opens Profile settings.
- **Members don't see the Workspace section of Settings.** Only Owners and Admins see it, which keeps menus short for most people.
- **Owner and Admin stay built in and can't be renamed,** because permissions hang on them. All other role names are editable, and pages read them from the workspace's roles, never hard-coded.
- **Promises are only shown once built:** quiet hours, consent withdrawal timing, session length, data export by email link, and 30-day recovery for deleted workspaces. Until then those settings are marked "coming soon" or left out.

## System states
- **One App Header component with role variants** (Super Admin, Owner/Admin, Member, Viewer, signed out). Error pages show the variant for whoever is signed in, so a member never sees admin items.
- **Role tags take their colour from the role's tone** (`roleTone()` in `stories.js`), with one colour per tone, not per role name.
- **Loading skeletons may shimmer,** but only when the person hasn't asked for reduced motion.

## Permissions (create, view, edit, delete)
- **Default roles:** Owner, Admin, Contributor, Viewer. Owner and Admin are fixed; workspaces can rename the others.
- **Owner only:** billing, deleting a board or the workspace, transferring ownership, and changing an Admin's role. Admins can archive boards, approve stories, invite people and manage Contributor and Viewer roles. Admins can't make anyone Owner.
- **Editing a published story** sends the changes for review. The published version stays live until the new one is approved.
- **Deleted stories and boards** are hidden and recoverable for 30 days, then removed for good. This is to be built; until then, copy says "deleted" with a typed confirmation.
- **A per-board role can raise someone,** for example from Viewer to Contributor on one board, but never above Admin. It can't give billing or workspace powers.
- **Version history:** Contributors see the history of their own stories but can't restore. Viewers see none. Admins and Owners can restore.
- **Super Admin access to a workspace is read-only by default.** Edits need a typed reason, show the red "acting as Super Admin" banner, are logged in the audit log, and the Owner is emailed. Story removal by Super Admin normally goes through the takedown queue.
- **Permission areas:** Boards, Stories, People, Roles, Workspace settings, Billing. Actions: view, create, edit own, edit any, delete, approve, manage. "n/a" where an action doesn't apply.
- **The mobile menu shows only what the person's role allows,** the same rule as on desktop.

## Help and policies
- **The public footer links to:** Guide, Help, FAQ, Contact, Privacy, Terms, Cookies, Community guidelines, Takedown request.
- **Support wording:** "A person reads every message". No reply-time promise until the owner sets one.
- **During a takedown review, the story is hidden while we look.** This is to be built; until then the step reads "we review it and may hide it straight away".
- **Accessibility:** we aim for WCAG 2.2 AA. Reduced motion is already respected.
- **Cookie rows we can't confirm yet** (session length, security token) say "to be confirmed" until checked in Neon Auth.

## Sign-in, consent and invites
- **Code expiry, tries left and lockout are set by Neon Auth,** not by us. Screens say "this code has expired" or "too many tries, please wait a few minutes", with no fixed numbers until they're confirmed in Neon.
- **The resend wait** shows a live countdown from what the server returns. There's no fixed 0:42.
- **Invite expiry is chosen by whoever creates the invite** (1 to 365 days, or no expiry). Screens show that invite's own date, not a fixed 7 days.
- **Consent links:** the same private link lets the person withdraw later. "Ask a question" opens a short form that goes to the workspace owner, without sharing the person's email unless they choose to. Links last until the person answers, and the owner can resend one.
- **Takedown, owner side:** hiding the story is one click. Keeping it needs a written reason, which is sent to the requester and is visible to the Super Admin, who can overrule it. Owners and Admins both see this screen.
- **Rate limits already in the code** (board creation: 5 per person per 10 minutes; early access: 5 per hour per network) are described as "you've done that a lot, please try again shortly", with no numbers.

## Billing details (provisional, to be built)
- **The "Made with Corkfolk" badge** shows on Free and is removed on any paid plan.
- **One 14-day grace period** for failed payments and downgrades: an automatic retry on day 3 and a reminder on day 7. Nothing is deleted; over-limit items go read-only.
- **On downgrade, the owner picks what stays active.** If they don't choose, the newest boards and pending invites go read-only first. Custom roles fall back to Contributor.
- **Features that don't exist yet** are marked "coming soon" in copy: invoice PDFs, card retry, export, status page, custom domains.

## Mobile
- **The mobile map opens zoomed to the region of the selected story,** with edge chips for stories off-screen (for example "Canada 2") and a "Whole world" button. Pins sit at real projected positions from the live map code.
- **Every tap target is at least 44 px,** filter pills included.
- **Admin-only screens** (review queue, consent record, bulk admin actions, version restore) are seen by Owners and Admins only.

## Copy rules
- **Only promise what the product does today.** Say "a few minutes" for code expiry, not a fixed number, unless it's confirmed in Neon Auth settings. Say "we aim to respond within 48 hours" for takedowns.
- **Never let copy look like real data:** sample names, emails (example.com) and figures stay clearly sample.

## Owner decisions, 23 Dec 2026
- **Reply time:** "We aim to respond within 48 hours" stays, everywhere it appears (takedowns, guidelines, contact). Template answers or a bot may help later.
- **Search engines:** every page stays noindex until the launch decision.
- **Beta sign-up is invite only.** Neon Auth open sign-up is off. Anyone who asks for early access is listed in Super Admin, where the owner sends invites and sees who has joined.
- **Safety contact:** safety@corkfolk.com, forwarded to the owner's inbox, replacing the personal address once forwarding is confirmed working. A dedicated mailbox may come later.
- **Legal and policy pages** were reviewed by the owner and are fine for the beta.

## Still the owner's call (not decided here)
- **Final plan limits and prices.**
- **Public-facing copy:** a person reads it before it goes live.

## Owner decisions, 24 Dec 2026

- Map is not in the top nav. Board and Map switch from the page bar, and on phones from the bottom tab bar (Board, Map, Add, Me).
- The profile menu holds account items only. Super Admin controls live in one sidebar dashboard, and the Super Admin plan is unlimited.
- Danger buttons use the deeper red #C8432E (hover #B93A26) for readable contrast.
- Menu items for features that are not built yet (billing, notifications inbox, audit log for admins, search) stay hidden until the feature exists.
- Help and policy pages keep the current approved wording where the design differs: "pending owner review" badge, no accessibility standard promise, "may hide" a reported story, consent records visible to owners and editors, no 2-working-day reply promise. The 48-hour takedown promise stays.
- Writes are refused on the server until the current Terms version is accepted.
