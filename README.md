<p align="center"><img src="brand/corkfolk-logo.svg" alt="Corkfolk: stories, pinned where they happened" width="420"></p>

# Corkfolk

[![Netlify Status](https://api.netlify.com/api/v1/badges/93c3c1b9-7baa-4c11-9e02-1e9ec8a9a498/deploy-status)](https://app.netlify.com/projects/corkfolk/deploys)

**Stories, pinned where they happened.**

Corkfolk is a digital cork board of real voices (photos, quotes and video), paired with a world
map that shows where each story comes from. It started life as two design prototypes and is
now growing into its own product.

| Page | What it is |
|------|------------|
| `index.html` | Landing page with an interactive Board &amp; Map preview (including a quick-pin bar), group template showcase, FAQ, and an Early Access signup form (Netlify Forms). |
| `board.html` | **The Board**: stories hang as cards on a cork board. Board view (pan, zoom, gentle sway) and Grid view; region, role, and search filters; full-story modal with YouTube embed; a Pin/Edit modal with group role presets (`BOARD_TEMPLATES`), custom roles, and local image upload (JPG/PNG/WebP/GIF up to 5 MB) for previewing a new story (nothing is saved yet). |
| `map.html` | **The Map**: D3 world map. Pin cards on desktop; balloon pins plus a bottom-sheet picker on touch screens. |
| `guide.html` | Plain-language guide for people adding stories and media. |
| `privacy.html`, `terms.html` | Privacy policy and terms of use (drafts, need a human review). |

Status: **design prototype.** All stories, names, places and numbers in `public/stories.js` are
demo content. Photos are Pexels stock.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # static output in dist/
npm run preview    # serve dist/
```

The source-tree demo pages (`board.html`, `map.html`) also open straight from disk (`file://`); `dist/` from `npm run build` is for HTTP/Netlify hosting. D3 and topojson-client are bundled in
`public/vendor/` (refresh with `npm run vendor`); only Google Fonts, the demo photos, and
cookieless visit counts (GoatCounter) use the network.

## Layout

```
index.html                     landing page (interactive preview + early-access form)
board.html                     the Board (inline CSS + JS)
map.html                       the Map (inline CSS + JS)
guide.html                     content guide for non-technical teammates
privacy.html, terms.html       legal pages
vite.config.js                 multi-page static build entrypoints
brand/                         logo files (see docs/BRAND.md)
  source/                      the original logo trace
public/
  apple-touch-icon.png, og-image.jpg   home-screen icon and link-preview image
  robots.txt, sitemap.xml      crawler and sitemap files (pages stay noindex until launch)
  vendor/                      D3 and topojson-client browser builds (npm run vendor)
  stories.js                   THE data file (global PROGRAM): places, stats, stories
  assets/countries-110m.json   Natural Earth world-atlas TopoJSON
  assets/countries-110m.js     same data wrapped as window.WORLD_ATLAS (works from file://)
scripts/build-atlas.mjs        regenerate the wrapper: npm run atlas
scripts/split_logo.py          rebuild brand/ from the logo trace
scripts/vendor.mjs             copy D3 and topojson-client into public/vendor/
docs/FEED-GUIDE.md             developer reference: story fields, Drive/YouTube links, consent checklist
docs/BRAND.md                  logo, colours, fonts and how to use them
docs/architecture-map.html     end-to-end visual architecture & data flow map (keep updated)
```

## Data

`index.html`, `board.html`, and `map.html` all read `public/stories.js`. At the top, `BOARD` holds the board's settings (roles,
tagline, Map legend words), with ready-made role sets in `BOARD_TEMPLATES` (community,
team, family, event). Below that, `PROGRAM` holds each place's `region` and `stories` list.
Each story: `{ q, text, full, by, role, img, cap, video? }`. See `docs/FEED-GUIDE.md`.

The demo uses a mixed `showcase` role set (Family, Team, Event, Investigation) so its invented
stories can show the range of groups Corkfolk is for.

## Roadmap

1. **Templates and onboarding**: let a new board pick a role set (already in `BOARD_TEMPLATES`)
   through a short questionnaire, and swap the demo content to match.
2. **Real persistence**: stories saved from the Pin/Edit form (today they live only in the tab).
3. **Admin portal** for non-technical editors, with a consent step built in (see FEED-GUIDE).
4. **Own design system**: one set of colour and type tokens across all pages (starting point:
   `docs/BRAND.md`).
5. Split the inline CSS and JS out of the HTML once the design settles.
6. **Before launch**: check the name and logo for trademarks in your markets, and confirm the
   logo artwork can be used commercially. corkfolk.com, .org and .online are registered.

## Brand &amp; Architecture

Logo files, colours, fonts and usage rules are in [docs/BRAND.md](docs/BRAND.md).
For the full end-to-end system, API, database, Neon branch, and storage flow, see [docs/architecture-map.html](docs/architecture-map.html) (keep this diagram updated whenever routes, functions, or schemas change).
