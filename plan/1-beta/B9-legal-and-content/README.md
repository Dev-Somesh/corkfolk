# B9: Legal pages and public content

**Status:** In review
**Depends on:** B0. The owner approves the text.

## Why it's needed on day 1

Corkfolk handles stories about real people. The policies must be real, reviewed and reachable before anyone outside is invited.

## Designs

In `design/corkfolk.pen`, all screens marked `[Beta]` on: `11 Help & Policies` and `M11` [Beta]: Legal Page (Privacy and Terms), Community Guidelines, Acceptable Use & Cookies, Consent Guide, Contact & Support. `01 Public` and `M01` [Beta]: Landing, Early Access - Error, Accounts Open Soon, Guide, Menu (signed out).

Build desktop and phone from the same page with responsive CSS. Look up each screen in [docs/DESIGN-MAP.md](../../../docs/DESIGN-MAP.md).

## Code

`index.html`, `privacy.html`, `terms.html`, `guide.html`, new `guidelines.html`, `cookies.html`, `contact.html` (add to `vite.config.js`).

## Tasks

- [x] Restyle the landing page to the design: hero with the cork board and a small real map preview, who it's for, how it works, consent-first panel, early-access form with all its error states. Signed-out visitors see only "Get early access".
- [x] Legal page layout for Privacy and Terms with the side contents list; content stays marked "Draft, pending review" until the owner approves.
- [x] Community guidelines, cookies (essential cookies plus the cookieless visit counter only), and the consent guide (from FEED-GUIDE.md) with a printable consent form.
- [x] Contact page: topic, message, email; "A person reads every message"; links to the takedown form and safety contact.
- [ ] Owner tasks: approve Privacy, Terms, Guidelines and Cookies text; choose the safety email; read the landing copy.

## Done when

- Every footer link works; no link goes to a page that doesn't exist.
- The owner has approved the legal text (record the date here).
- Landing and legal pages read well on a phone.
- `npm run build`, `npm run typecheck` and `CORKFOLK_DEV=1 npm test` pass.

## Not in this workstream

Anything marked `[After beta]` or `[Later]` in Pen, even if it's on the same page. If it's tempting, add it to [2-after-beta](../../2-after-beta/README.md) instead.

## Open questions

(none yet)

## Log

- 2026-12-23: Added `guidelines.html`, `cookies.html`, `contact.html` (with `src/pages/guidelines.js`, `src/pages/cookies.js`, `src/pages/contact.js`, registered in `vite.config.js`), added side contents TOC + `Draft, pending owner review` pill to `privacy.html` and `terms.html`, added printable consent form to `guide.html`, and added `tests/b9-legal-and-content.test.ts`. Pending owner approval of legal copy.
- 2026-12-23 (round 3 fixes): Safety address `corkfolk+safety@someshbhardwaj.dev` on guidelines, contact and cookies pages; removed the School row from the guide roles table; rebased on main (Privacy and Terms wording from main). Tests in `tests/b9-legal-and-content.test.ts`.
