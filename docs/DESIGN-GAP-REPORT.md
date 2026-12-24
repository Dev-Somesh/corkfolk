# Design gap report

Audit date: 24 Dec 2026. Compares the Beta screens in `design/corkfolk.pen` (as listed in `docs/DESIGN-MAP.md`) with the code on `origin/main` and the live public pages.

How to read this:
- Counts come from reading the code against each frame's text and structure, plus the live screenshots of public pages. They are not a pixel check. Treat "differs" as "a person should compare side by side".
- Super Admin is being rebuilt on `feat/superadmin-dashboard`, so it is listed as in progress.
- The short version: almost every screen exists in some form, but very few match the design. The app was built before most frames were drawn, so the gap is mostly structure (where things live, which components are used), not missing pages. That kind of gap takes longer to close than it looks.

## Summary

| Area | Beta screens (desktop + phone) | Built and matches | Built but differs | Partly built | Not built | Effort |
|---|---|---|---|---|---|---|
| 01 Public | 9 | 2 | 5 | 2 | 0 | S |
| 02 Auth | 10 | 0 | 6 | 4 | 0 | M |
| 03 Board and Map | 10 | 0 | 6 | 4 | 0 | M |
| 04 Stories | 29 | 0 | 12 | 13 | 4 | L |
| 05 Workspace | 21 | 0 | 6 | 10 | 5 | L |
| 06 People and Roles | 18 | 0 | 8 | 6 | 4 | M |
| 08 Settings | 3 | 0 | 0 | 1 | 2 | L |
| 09 Super Admin (in progress) | 12 | 0 | 0 | 6 | 6 | L |
| 10 Consent and Takedown | 7 | 0 | 5 | 2 | 0 | S |
| 11 Help and Policies | 10 | 0 | 10 | 0 | 0 | S |
| 12 System States | 12 | 0 | 3 | 4 | 5 | M |
| 13 Emails | 14 | 11 wired | | 1 (Neon template) | 2 not wired | S |
| **Total** | **155** | **13** | **61** | **53** | **28** | |

Roughly 8 in 10 Beta screens need work before the checklist line "Every beta screen matches its design" can be ticked.

## Top 10 gaps

1. **No Settings page.** Design `nnbwl` / `DfERA` / `ZoBgO` is a full settings area with a side menu: Profile, Notifications, Security and sessions, Privacy and data, then workspace General, Roles and story fields, Danger zone. Code has no `settings.html`; there is one "Profile settings" panel inside `workspace.html#settings`. Notification settings do not exist anywhere, and the header bell links to `workspace.html#notifications`, which has no target.
2. **Navigation model differs from design.** Design: app header plus an in-page Board / Map toggle on board and map; phone uses a bottom tab bar (Board, Map, Add, Me). Code (`src/lib/chrome.js`): top nav shows Boards, Workspace, Map, Admin, and map.html adds its own Board / Map buttons, so Board and Map appear twice. Settings and Workspace are in the profile menu, Super Admin is in both nav and menu. No bottom tab bar on phone.
3. **Board admin is one tabbed page, not the designed screens.** `admin.html` puts review queue, invite links, members, board settings and takedowns in tabs. Design splits these into Story Review Queue `V28LF`, Admin Actions `cY2FT`, Consent Record `wg9fT`, Members and Roles `abZGz`, Board Edit Settings `jhr52`, Owner Takedown Notice `hEPdU`, each with its own layout.
4. **Members are managed in two places, with different controls.** Role change exists in `workspace.html` (inline select) but not in `admin.html` (Remove only). Designed Invite `GpWe3`, Change Role `W5OMUl` and Remove `e7srjD` are dialogs with reasons and blocked options; code uses inline forms and a generic confirm.
5. **Super Admin.** Six desktop and six phone screens (`a8jc3`, `p2M4gY`, `lNcVY`, `WssVb`, `oJhGW`, `RwXMM`). There is no API to read the audit log (the tables are written to but never listed), so SA Audit Log `lNcVY` cannot be built as designed yet. Rebuild in progress on its own branch.
6. **Story submit and edit states.** `submit.html` has one long form. Designed separate states for Uploading `BkrwJ`, Upload Failed `KDdwm`, Minor `fArd4`, Bot Check `W5XOX4`, Submitted `n375a`, Invite Link Dead `JqvxA`, Board Full `CTZpm` are mostly inline banners. Board Full is only static copy. Edit own story `FaimJ` reuses the create form; Edit Denied `Pyv9r` exists as a panel but not styled to design.
7. **System states on phone.** Confirm Sheets for Delete Board `Gn00T`, Unsaved Changes `GVh92`, Session Expired `K69D2` are not built (desktop dialog is used). 403 `LWk0c` and 500 `V0DVKk` are not real screens; pages show inline banners. Only 404 is a page.
8. **Design-system drift in buttons and pills.** Foundations buttons (`xh25o`, `QesKh`, `slSwv`, `Zkshp`) use 10 x 18 padding, radius 10, about 38 px tall. Code `.btn-primary` is min-height 44 px, padding 9 x 16; map.html has its own `.map-view-btn` and `.btn-add-map`. Several pages add inline styles. This is why buttons look bulkier than the design.
9. **Workspace create and board create flow.** Design has Workspace Create `hWACb`, Create Board `XbrZT` (template choice) and Board Create `hpSvS` as steps. `create.html` is one form plus a modal in `workspace.html`. Role views (`yVYcA`, `CV6or`, `kyGQe`) are one page with sections hidden by role, not the designed layouts. Demo data is still embedded in `src/pages/workspace.js`.
10. **Mobile menus per role.** Five designed menus (`yxEDL`, `r9rkL`, `odayn`, `nE9Fz`, `sUC8y`). Code has one drawer with three link lists; Super Admin gets only an extra link, not its own menu.

## Details by area

Code file shown in brackets. Node ids are desktop first, then phone.

### 01 Public (S)
- Landing `fiQuw` / `yi4AQ` [index.html]: built, differs in spacing and header buttons (button drift above).
- Early Access Error `n2v0fD` / `pC8s2`: partly; one generic error message, not the designed state.
- Accounts Open Soon `oT1qB` / `yRpPD`: built.
- Guide `Q4jmKN` / `QveLW` [guide.html]: built, differs.
- Menu signed out `QB6Cm` [chrome.js drawer]: built.

### 02 Auth (M) [login.html, src/pages/login.js, src/lib/auth.js]
- Sign In Email `VN2Ot` / `VHzkb`, Code `mNgFU` / `wVjnl`: built, differ in layout and button size.
- Wrong Code `w4XJJl` / `ZuvUX`, Too Many Attempts `WoOeE` / `S7xim4`: partly; messages come from `auth.js` as text, not the designed panels.
- Accept Terms `NFasv` / `V9FwPS`: built, differs.

### 03 Board and Map (M) [board.html, map.html]
- Board `qhVoe` / `CtNHm`: differs. Design filters are "Role: Everyone" and "Place: All places" pills with a Board / Map toggle; code uses select boxes and a different header.
- Story Open `F5XRLL` / `Wscj6`: differs.
- Board Empty `b8O6S` / `Cev9c`, Map No Places `AJrfo` / `c14Di`: partly; empty text exists, not the designed layout.
- Map `OuLLb` / `zLRJF`: differs. Duplicate Board / Map navigation; phone has no bottom tab bar or "Whole world" chip.

### 04 Stories (L) [submit.html, admin.html]
- Submit `z4d8m1` / `a5Wdx`, Create `m2s2pP` / `A9NC1`: differ.
- Uploading `BkrwJ` / `nsRZ4`, Upload Failed `KDdwm` / `lHHfH`, Minor `fArd4` / `AI7Zm`, Bot Check `W5XOX4` / `K3zqZ`, Submitted `n375a` / `P5OqJ5`, Invite Dead `JqvxA` / `vXX9Q`: partly (inline banners).
- Board Full `CTZpm` / `jUGkp`: not built as a state (static copy only).
- Edit `FaimJ` / `FgXiY`: partly. Edit Denied `Pyv9r` / `pbPqg`: differs.
- Review Queue `V28LF` / `aZZFq`, Admin Actions `cY2FT` / `IKrPA`, Consent Record `wg9fT` / `KkAy0`: differ (tab inside admin.html).
- Phone Delete Confirm `injtV`: not built.

### 05 Workspace (L) [workspace.html, create.html]
- Workspace Home `KMMV8` / `J8qRaf`: differs.
- Role views `yVYcA`, `CV6or`, `kyGQe` and phone `wmCNp`, `v7m2DL`, `AUeCs`: partly.
- Create steps `hWACb`, `XbrZT`, `hpSvS` and phone `Z3JZ2e`, `MfjvI`, `HIMmt`: partly.
- Board Edit Settings `jhr52` / `A4fHP`: differs (tab in admin.html).
- Phone menus per role (5): not built as designed.

### 06 People and Roles (M) [admin.html, workspace.html, accept-invite.html]
- Members and Roles `abZGz` / `XMTVB`: differs, and split across two pages.
- Invite `GpWe3` / `M0RtPZ`, Change Role `W5OMUl` / `ZZj19`: partly (inline). Remove `e7srjD` / `Bgbxb`: generic confirm.
- Contributor Invite Link `lnpzv` / `S0fIW`: differs.
- Accept Invite and its three states `jlfFp`, `rGNsX`, `MiQCm`, `Kppu1` and phone `lbrZY`, `kpcRp`, `TnlUr`, `VMEkB`: built, differ in layout. Four phone variants counted as not built where only one shared layout exists.

### 08 Settings (L)
- Profile Settings `nnbwl` / `ZoBgO`: partly (single panel in workspace.html). Settings Home `DfERA`: not built. Notifications, Security, Privacy and data, Danger zone: not built.

### 09 Super Admin (L, in progress) [superadmin.html]
- Overview `a8jc3` / `p8LEyV`, Takedowns `p2M4gY` / `KI0Ic`, People `WssVb` / `Yye0i`, Workspace Detail `oJhGW` / `gOFuZ`, Early Access `RwXMM` / `F1EAow`: partly on main.
- Audit Log `lNcVY` / `N43Hu`: not built; needs a read API first.
- Design shows an unlimited plan for super admin; check the rebuild treats it that way.

### 10 Consent and Takedown (S) [takedown.html, admin.html]
- Request `M5aYVH` / `sXUFx`, Too Many `GLRcg` / `Go0DH`, Request Sent `X2SyOQ`: built, differ.
- Owner Notice `hEPdU` / `s3jBi`: partly (banner plus tab).

### 11 Help and Policies (S)
- Consent Guide `S72ll`, Guidelines `Q7B2yp`, Cookies `F4yTR`, Legal `W4E2c`, Contact `IT7yc` and phone versions: built, differ in layout and tap target size. The owner has flagged the cookies page.

### 12 System States (M) [404.html, src/lib/ui.js]
- 404 `oYgCb` / `EulJi`: built, differs.
- 403 `LWk0c` / `oC1Zr`, 500 `V0DVKk` / `oGWQ3`: partly (inline banners, no shared screen).
- Dialog `IIQMU` / `Njgk7`: built in ui.js, differs.
- Toasts `Q0KJW`: built in ui.js, used on only three pages.
- Confirm Sheets `Gn00T`, `GVh92`, `K69D2`: not built.

## System states designed but not built
- Toasts: helper exists but most save and delete actions show banners instead.
- Confirmations: phone confirm sheets missing; desktop uses one generic dialog for everything (no reasons, no typed confirm for Delete Board).
- Empty: review queue empty, filter no-results, members empty are text only.
- Loading: skeleton styles exist only in styleguide; no page uses them.
- Error and permission denied: 403 and 500 are not shared screens; session expired is a banner, not the designed sheet.

## Emails
- Wired (11): Workspace Invite, Story Submitted, New Story For Review, Published, Changes Requested, Declined, Takedown Received, Takedown Notice To Owner, Takedown Resolved (reuses the confirmation template, check against `h0MJrw`), Early Access Confirmation, Early Access Invite.
- Not wired (2): Usage Alert 80 `HllGQ` and Usage Alert Limit `hcUYB`. `sendUsageAlertEmail` exists in `netlify/functions/_lib/email.ts` but nothing calls it.
- External (1): Sign-in Code `jgJRx` must be set in the Neon console; confirm it matches.
- Every email still needs the owner to read its wording.

## RBAC views that differ from design
- Super Admin: sees "Admin" in nav and "Super Admin" in the menu; design gives one full dashboard with all controls. No designed Super Admin phone menu.
- Owner and Admin: member management split between workspace.html (role change) and admin.html (remove only).
- Contributor and Viewer: one shared page with sections hidden, not the designed role views. Designed "cannot invite" state with reason is a plain note.

## Navigation inconsistencies
- Map page: top nav Boards and Map links plus its own Board / Map buttons.
- Settings and Workspace sit in the profile menu; Boards, Map and Admin sit in the nav; Super Admin sits in both.
- Bell links to a section that does not exist.
- Phone: drawer instead of the designed bottom tab bar on board and map.
- Admin page asks for a board slug by hand when opened without one.

## Design-system drift (vs 00 Foundations)
- Buttons: design 10 x 18 padding, radius 10 (about 38 px); code 44 px min height, 9 x 16 padding, plus page-only button classes in map.html. Pick one size scale and keep 44 px tap area with an invisible hit area on phone if needed.
- Pills: design filter pills with a caret; code uses native selects and `.cf-pill` at 3 x 10 padding.
- Headers: design has two variants, App Header `y1Cwn3` (72 px, 32 px side padding) and Public Header `cxNk8` (72 px, 48 px). Map and board build their own header rows on top.
- Spacing: many inline `style=` values in workspace.html and chrome.js instead of tokens.

## Recommended build order for Beta
1. Shared foundations: button and pill sizes, one header, one navigation model (Board / Map toggle, profile menu contents, phone tab bar). Everything else depends on this.
2. Shared system states: 403, 500, session expired, confirm dialog and phone sheet, toast use on every save.
3. Sign in states and accept terms.
4. Board and Map, including empty states.
5. Story submit flow states, then edit and edit denied.
6. Review queue, admin actions and consent record as their own screens.
7. Members and invites in one place with the designed dialogs; accept invite states.
8. Workspace home, create flow, role views; remove embedded demo data.
9. Settings page with Profile and Notifications first, then Security, Privacy and Danger zone.
10. Super Admin (after the rebuild branch lands), including an audit log read API.
11. Takedown owner notice, help and policy page polish, usage alert emails.
