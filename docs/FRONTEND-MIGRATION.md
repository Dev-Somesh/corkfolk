# Corkfolk — Frontend Architecture & Page Plan

Corkfolk remains **plain static HTML + vanilla ES modules** bundled by Vite (`vite.config.js`), with zero UI framework overhead.

---

## 1. Refactoring Existing Pages into Shared Modules

Today `board.html` (1,300+ lines) and `map.html` (940+ lines) duplicate CSS tokens, URL safety checks (`safeImgUrl`, `esc`), and story loading. Extract shared logic into `src/`:

```
src/
  styles/
    tokens.css          # Palette, fonts, spacing, shadows (light + indigo)
    cards.css           # Shared .frame, .shape-*, .badge.tone-*, .washi styles
    forms.css           # Accessible form controls, :user-invalid, hints
  lib/
    sanitize.js         # esc(), safeImgUrl(), youtubeId(), resolveDriveUrl()
    board-data.js       # Loads /api/boards/:slug when ?b=slug is set; falls back to window.PROGRAM + BOARD
    auth.js             # Lightweight Supabase Auth REST/SDK wrapper (session, magic link, bearer token)
    upload.js           # 5 MB + MIME check, signed upload + finalize helper
    templates.js        # Reads BOARD_TEMPLATES + onboarding questionnaire presets
  pages/
    board.js            # Board & Grid view logic (imported by board.html)
    map.js              # D3 World Map logic (imported by map.html)
    create.js           # Onboarding questionnaire (create.html)
    submit.js           # Invite-link contributor form (submit.html)
    admin.js            # Review queue, role editor, invite manager, consent log (admin.html)
    login.js            # Magic link / OAuth sign-in (login.html)
```

> **Important (`CLAUDE.md` invariant):** Keep `public/stories.js`, `public/assets/countries-110m.js`, and `public/vendor/` as classic `<script>` fallbacks on `board.html` and `map.html` so demo mode still works with zero backend and from `file://`.

---

## 2. New Pages to Add (and Register in `vite.config.js`)

| Page | Purpose | Access | Key Interactions |
|------|---------|--------|------------------|
| `login.html` | Sign in via email magic link or Google OAuth | Public | Redirects back to `create.html` or `admin.html?b=:slug` |
| `create.html` | Group onboarding & board creator | Authenticated | 3-step questionnaire: group template (`BOARD_TEMPLATES`), role badges, visibility (`unlisted` / `public` / `private`), slug check → `POST /api/boards` |
| `submit.html` | Contributor story submission (`?b=:slug&t=:token`) | Invite Link + Turnstile | Quote, full story, place/country picker, 5 MB photo upload or YouTube link, mandatory consent checklist → submits as `pending_review` |
| `admin.html` | Board editor & moderation portal (`?b=:slug`) | Owner / Editor | Pending-review queue (approve/edit/reject), live story list, consent record drawer, invite link generator/revoker, role & visibility settings |

---

## 3. Navigation & Legal Updates

1. **`netlify.toml` clean URL rewrites:**
   - `/b/:slug` → `/board.html?b=:slug` (`200`)
   - `/b/:slug/map` → `/map.html?b=:slug` (`200`)
   - `/b/:slug/submit` → `/submit.html?b=:slug` (`200`)
   - `/b/:slug/admin` → `/admin.html?b=:slug` (`200`)
2. **`privacy.html` & `terms.html` updates (before launch):**
   - Document Supabase (auth/database), object storage (Supabase Storage / R2), Turnstile, and EXIF stripping.
   - Disclose `ip_hash` in `consent_records` (personal data under GDPR) with its legal basis/purpose and retention period.
   - Document contributor story ownership, consent records, and right-to-erasure takedown workflow.
3. **Launch SEO switch:**
   - Remove `<meta name="robots" content="noindex, nofollow">` from `index.html`, `board.html`, `map.html`, `guide.html`, `privacy.html`, `terms.html` only when ready to go live; keep `admin.html`, `submit.html`, `login.html`, and `unlisted`/`private` boards permanently `noindex`.
