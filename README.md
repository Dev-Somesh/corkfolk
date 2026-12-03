# Corkfolk

**Stories, pinned where they happened.**

Corkfolk is a digital cork board of real voices (photos, quotes and video), paired with a world
map that shows where each story comes from. It started life as two design prototypes and is
now growing into its own product.

| Page | What it is |
|------|------------|
| `index.html` | Landing page linking the three below. |
| `board.html` | **The Board**: stories hang as cards on a cork board. Board view (pan, zoom, gentle sway) and Grid view; region and role filters; full-story modal with YouTube embed; a Pin/Edit form for previewing a new story (nothing is saved yet). |
| `map.html` | **The Map**: D3 world map. Pin cards on desktop; balloon pins plus a bottom-sheet picker on touch screens. |
| `guide.html` | Plain-language guide for people adding stories and media. |

Status: **design prototype.** All stories, names, places and numbers in `public/stories.js` are
demo content. Photos are Pexels stock.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # static output in dist/
npm run preview    # serve dist/
```

The pages also open straight from disk (`file://`) if you're online (D3, topojson-client and
Google Fonts come from CDNs).

## Layout

```
index.html                     landing page
board.html                     the Board (inline CSS + JS)
map.html                       the Map (inline CSS + JS)
guide.html                     content guide for non-technical teammates
public/
  stories.js                   THE data file (global PROGRAM): places, stats, stories
  assets/countries-110m.json   Natural Earth world-atlas TopoJSON
  assets/countries-110m.js     same data wrapped as window.WORLD_ATLAS (works from file://)
scripts/build-atlas.mjs        regenerate the wrapper: npm run atlas
docs/FEED-GUIDE.md             developer reference: story fields, Drive/YouTube links, consent checklist
```

## Data

Both pages read `public/stories.js`. Each place has `region`, a few stats and a `stories` list.
Each story: `{ q, text, full, by, role, img, cap, video? }`. See `docs/FEED-GUIDE.md`.

The data model still reflects where Corkfolk came from (schools: `role` is `educator` or
`student`, stats are schools/educators/students). Making that generic is on the roadmap below.

## Roadmap

1. **Generalise the data model**: configurable roles, stat labels and region list, so any
   community (not only schools) can run a board.
2. **Real persistence**: stories saved from the Pin/Edit form (today they live only in the tab).
3. **Admin portal** for non-technical editors, with a consent step built in (see FEED-GUIDE).
4. **Own design system**: one set of colour and type tokens across all pages.
5. Gate the sway and pendulum animations behind `prefers-reduced-motion`.
6. Vendor D3 and topojson-client (`npm i d3 topojson-client`) and drop the CDN script tags.
7. Split the inline CSS and JS out of the HTML once the design settles.
8. **Before launch**: check the name for trademarks in your markets, and register
   corkfolk.com / corkfolk.app (both were unregistered on 3 Dec 2026).
