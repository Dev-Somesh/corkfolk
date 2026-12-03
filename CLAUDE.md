# CLAUDE.md — Corkfolk

Corkfolk: a digital cork board of pinned stories plus a world map of where they happened.
Read `README.md` first.

## Ground rules

- **Plain static HTML + vanilla JS.** Vite is only the dev server and multi-page build. Don't add
  a framework without an explicit ask.
- **One data file:** `public/stories.js` (global `PROGRAM`). The Board and the Map both read it.
  Never fork it.
- Pages load `stories.js` and `assets/countries-110m.js` as classic `<script>` tags from
  `public/`, so they still work from `file://`. Keep them classic. Vite's "can't be bundled
  without type=module" warnings for those two are expected.
- New page → add it to `rollupOptions.input` in `vite.config.js` or it won't build.
- Respect `prefers-reduced-motion` for any animation.
- The Board and the Map share card shape classes (`shape-*`, `getStoryMeta()` in `stories.js`).
  Change one, check the other.
- Stories are about real people once this is in use: nothing goes in without consent (see the
  consent checklist in `docs/FEED-GUIDE.md`). Current data is demo content.
- Pages stay `noindex` until a launch decision.
- **This is a standalone product.** Don't brand it with, or link it to, any other organisation.
