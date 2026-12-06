# CLAUDE.md — Corkfolk

Corkfolk: a digital cork board of pinned stories plus a world map of where they happened.
Read `README.md` first.

## Ground rules

- **Plain static HTML + vanilla JS.** Vite is only the dev server and multi-page build. Don't add
  a framework without an explicit ask.
- **One data file:** `public/stories.js` (global `PROGRAM`). The Board and the Map both read it.
  Never fork it.
- Pages load `stories.js`, `assets/countries-110m.js` and `vendor/` (D3, topojson-client) as
  classic `<script>` tags from `public/`, so opening `board.html` / `map.html` from the source tree still works via `file://` (built `dist/` is for HTTP/Netlify serving). Keep them classic. Vite's "can't be bundled
  without type=module" warnings for those two are expected.
- New page → add it to `rollupOptions.input` in `vite.config.js` or it won't build.
- Respect `prefers-reduced-motion` for any animation.
- The Board and the Map share card shape classes (`shape-*`, `getStoryMeta()` in `stories.js`).
  Change one, check the other.
- Stories are about real people once this is in use: nothing goes in without consent (see the
  consent checklist in `docs/FEED-GUIDE.md`). Current data is demo content.
- Pages stay `noindex` until a launch decision.
- **Palette (Corkfolk's own; don't reintroduce the old prototype shades).** Light pages (Board,
  landing, guide): teal `#2AA7B0`, ocean `#0E7490`, deep `#0B4A5E`, green `#4E9F7E`, paper
  `#FCFAF5`, cork `#EAE1D1`, ink `#1E2A30`, pin red `#E2553F`, line `rgba(11,74,94,.1)`.
  Map (indigo): background `#343A6E`, map panel `#424A7E`, countries `#6C76A4` / stroke `#383F6E`,
  active green `#82C79A` (hover `#A8DDB9`, dim `#5D8A70`). Fonts: Newsreader, Inter, Caveat.
- **This is a standalone product.** Don't brand it with, or link it to, any other organisation.
- **Logo:** artwork lives in `brand/` (wordmark for headers, `-light` variant for dark backgrounds,
  full `corkfolk-logo.svg` with tagline, `favicon.svg` is the cork "o"). Regenerate from the trace
  with `scripts/split_logo.py`; don't hand-edit the path data. `public/` holds `apple-touch-icon.png`
  and `og-image.jpg`.
- **Roles are configurable:** never hard-code role names in pages. Use `BOARD.roles`,
  `roleOf()`, `safeRoleId()` and `roleTone()` from `stories.js`.
