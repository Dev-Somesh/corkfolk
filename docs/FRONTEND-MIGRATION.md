# Corkfolk — Frontend Architecture & Page Plan

Corkfolk remains **plain static HTML + vanilla ES modules** bundled by Vite (`vite.config.js`), with zero UI framework overhead.

---

## 1. Shared Modules (`src/`)

```
src/
  styles/
    tokens.css          # Palette, fonts, spacing, shadows (light + indigo)
    cards.css           # Shared .frame, .shape-*, .badge.tone-*, .washi styles
    forms.css           # Accessible form controls, :user-invalid, hints, alert banners
  lib/
    sanitize.js         # esc(), safeImgUrl(), youtubeId(), resolvePhotoUrl(), slugify()
    board-data.js       # Loads /api/boards/:slug when ?b=slug or /b/:slug is set; falls back to window.PROGRAM + BOARD
    auth.js             # Neon Managed Better Auth client helper (session, magic link, OAuth, access token)
    upload.js           # 5 MB + MIME check, signed upload + finalize helper
    templates.js        # Reads BOARD_TEMPLATES + onboarding questionnaire presets
  pages/
    board.js            # Board & Grid view logic (imported by board.html)
    map.js              # D3 World Map logic (imported by map.html)
    create.js           # Onboarding questionnaire & board creator (create.html)
    submit.js           # Invite-link contributor form (submit.html)
    admin.js            # Moderation queue, quota/80% banner, consent viewer, invite manager (admin.html)
    login.js            # Neon Auth magic link / OAuth sign-in (login.html)
    superadmin.js       # CEO Super Admin control panel (superadmin.html)
```

> **Important (`CLAUDE.md` invariant):** Keep `public/stories.js`, `public/assets/countries-110m.js`, and `public/vendor/` as classic `<script>` fallbacks on `board.html` and `map.html` so demo mode still works with zero backend and from `file://`.

---

## 2. New Pages to Add (and Register in `vite.config.js`)

| Page | Purpose | Access | Key Interactions |
|---|---|---|---|
| `login.html` | Sign in via email magic link or Google OAuth | Public | Redirects back to `create.html`, `admin.html`, or `superadmin.html` |
| `create.html` | Group onboarding & board creator | Authenticated (`active` account) | Pick template (`BOARD_TEMPLATES`), customize roles, set visibility (`unlisted`/`public`/`private`), slug check → `POST /api/boards` |
| `submit.html` | Contributor story submission (`?b=:slug&t=:token`) | Invite Link + Turnstile | Quote, full story, place/country picker, 5 MB photo upload or YouTube link, mandatory consent checklist → submits as `pending_review` |
| `admin.html` | Board editor & moderation portal (`?b=:slug`) | Board `owner` / `editor` | Quota & 80% warning bar, pending-review queue, live story manager, consent record viewer, invite link manager, role & visibility settings |
| `superadmin.html` | **CEO Super Admin CPanel** (`/superadmin`) | Platform Super Admin only (`SUPERADMIN_EMAILS`) | Platform capacity gauges & 80% alerts, all users & companies directory, plan & quota overrides, suspend/ban controls, emergency story takedown, audit log |

---

## 3. Legal & Indexing Rules

- **`privacy.html` & `terms.html` updates:** Document Netlify hosting/Functions, Neon (Postgres + Managed Better Auth + Object Storage / R2 upgrade path), Turnstile, EXIF stripping, `ip_hash` GDPR disclosure + 12-month retention, and takedown workflow.
- **Indexing:** Keep `admin.html`, `submit.html`, `login.html`, `create.html`, `superadmin.html`, and all `unlisted`/`private` boards permanently `noindex, nofollow`.
