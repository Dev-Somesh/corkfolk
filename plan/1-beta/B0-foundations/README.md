# B0: Foundations: tokens, header, profile menu, shared pieces

**Status:** In review
**Depends on:** None. Everything else depends on this.

## Why it's needed on day 1

Every page shares one look and one header. Today each page has its own header with demo links and no profile menu, which is what the owner saw on Super Admin.

## Designs

In `design/corkfolk.pen`, all screens marked `[Beta]` on: `00 Foundations` (Components, System UI Kit, Public Chrome); the phone menus on `M05 Workspace` (`Menu - Owner`, `Admin`, `Contributor`, `Viewer`, `Super Admin`) and `M01 Public` (`Menu (signed out)`).

Build desktop and phone from the same page with responsive CSS. Look up each screen in [docs/DESIGN-MAP.md](../../../docs/DESIGN-MAP.md).

## Code

`src/styles/tokens.css` (new), `src/styles/app.css`, `src/lib/chrome.js` (new: header, profile menu, footer), `src/lib/ui.js` (new: toast, dialog, empty state), every `*.html` page.

## Tasks

- [x] Create `src/styles/tokens.css` from the Pen variables: colours, fonts (Newsreader, Inter, Caveat), spacing, radius, shadow. Replace hard-coded colours in `app.css` with tokens.
- [x] Build the signed-in **App Header** as one script that renders for the signed-in person: logo, nav for their role, "New board" (only for roles that may create), and the profile button with their initials and name. The Admin link shows only for Super Admins. Use `/api/me` for the person, role and workspace.
- [x] Build the **Profile Menu**: name, email, role tag, current workspace, links (Settings, Workspace, Super Admin if allowed), Sign out. Keyboard and screen-reader friendly, closes on Escape and outside click.
- [x] Build the **phone menu** (drawer) with the same role rules as the desktop nav.
- [x] Build the **Public Header and Footer** (signed out): logo, How it works, Sign in, Get early access; footer links from DESIGN-DECISIONS (only link pages that exist; hide the rest until built).
- [x] Build shared UI helpers: **toast** (success, error, info, undo), **dialog / bottom sheet** (confirm, typed confirmation, unsaved changes, session expired), **empty state**, **status, plan and role tags** (role tag colour from `roleTone()`), **loading skeleton** (shimmer only without reduced motion).
- [x] Put the header, menu and footer on every existing page. Remove the old per-page nav, the "Demo board" and "Preview demo" buttons from signed-in pages, and the "CEO Platform Control Panel" wording.
- [x] Add a small style guide page for development only (not in the production build), or a test page, showing each shared piece.

## Done when

- Every page shows the same header; signed-in pages show the person's name and a working profile menu with Sign out.
- A Contributor and a Viewer never see admin links. A non-Super-Admin never sees the Admin link.
- No signed-in page shows demo content or demo buttons.
- Keyboard: Tab reaches every control, Escape closes menus and dialogs, focus is visible.
- Phone width (390 px): header collapses to the drawer, nothing overflows.
- `npm run build`, `npm run typecheck` and `CORKFOLK_DEV=1 npm test` pass.

## Not in this workstream

Anything marked `[After beta]` or `[Later]` in Pen, even if it's on the same page. If it's tempting, add it to [2-after-beta](../../2-after-beta/README.md) instead.

## Open questions

(none yet)

## Log

- 2026-12-23 (Gemini): Updated `tokens.css` and `app.css` from Pen tokens; added `src/lib/chrome.js` (role-aware App Header, Profile Menu, phone drawer, Public Header and Footer) and `src/lib/ui.js` (toasts, dialogs/bottom sheets, empty states, tags, loading skeletons); updated `GET /api/me` to return `isSuperAdmin`, `workspaces`, and `activeWorkspace`; wired shared chrome across all 14 HTML pages and removed signed-in demo links and CEO wording; added dev-only `styleguide.html` and `tests/b0-foundations.test.ts`. Left: none for B0; Settings link points to `/workspace.html#settings` until B5 builds `settings.html`. Questions: none.
