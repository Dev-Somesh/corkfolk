---
name: corkfolk-conventions
description: Core Corkfolk architecture, brand tokens, configurable role helpers, static HTML + vanilla ES module rules, and offline demo fallback invariants. Read before editing any Corkfolk frontend file.
---

# Corkfolk Project Conventions

1. **No UI frameworks:** Plain static HTML + vanilla ES modules bundled by Vite (`vite.config.js`). Never add React, Vue, Svelte, or Tailwind.
2. **One demo data file:** `public/stories.js` (defines `BOARD_TEMPLATES`, `BOARD`, `PROGRAM`, `roleOf()`, `safeRoleId()`, `roleTone()`, `getStoryMeta()`). Keep classic `<script>` tags (`vendor/d3.min.js`, `vendor/topojson-client.min.js`, `stories.js`, `assets/countries-110m.js`) + `public/` fallbacks on `board.html` and `map.html` so demo mode works offline and from `file://`.
3. **Configurable roles:** Never hard-code role names or template labels in pages. Use `BOARD.roles`, `BOARD_TEMPLATES`, `roleOf()`, `safeRoleId()`, and `roleTone()`.
4. **New HTML pages:** Must be added to `rollupOptions.input` in `vite.config.js` and carry `<meta name="robots" content="noindex, nofollow" />` (`admin.html`, `submit.html`, `login.html`, `create.html` stay permanently `noindex`).
5. **Palette & Type (from `docs/BRAND.md`):**
   - Light pages: `--paper: #FCFAF5`, `--cork: #EAE1D1`, `--teal: #2AA7B0`, `--ocean: #0E7490`, `--deep: #0B4A5E`, `--green: #4E9F7E`, `--ink: #1E2A30`, `--pin-red: #E2553F`, `--line: rgba(11,74,94,.12)`.
   - Map (indigo): `--map-bg: #343A6E`, `--map-panel: #424A7E`, `--country: #6C76A4`, `--country-stroke: #383F6E`, `--served: #82C79A`.
   - Fonts: `Newsreader` (headings), `Inter` (body/UI), `Caveat` (handwritten notes).
6. **House style:** No em dashes (`—` / `&mdash;`) in user-facing copy. Use `brand/corkfolk-wordmark.svg` on light headers (`>= 24px` tall) and `brand/corkfolk-wordmark-light.svg` on dark headers.
