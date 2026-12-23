# B2: Board and map

**Status:** In review
**Depends on:** B0

## Why it's needed on day 1

The board and the map are the product. They exist but need the new design, the opened-story panel and real empty states.

## Designs

In `design/corkfolk.pen`, all screens marked `[Beta]` on: `03 Board & Map` and `M03 Board & Map`: Board, Story Open, Board - Empty, Map, Map - No Places Yet. Story cards: `00 Foundations` > Story Card, Story Card Note.

Build desktop and phone from the same page with responsive CSS. Look up each screen in [docs/DESIGN-MAP.md](../../../docs/DESIGN-MAP.md).

## Code

`board.html`, `map.html`, `src/pages/board.js`, `src/pages/map.js`, `src/lib/board-data.js`, `public/stories.js` (shapes, `getStoryMeta()`), `public/demo-map.js`, `netlify/functions/boards-get.ts`.

## Tasks

- [x] Restyle the board to the design: title bar (board name, people count), role and place filters, Board/Map switch, Share, "Add a story" (only for roles that may add). Keep the card shapes shared with the map (`shape-*`).
- [x] Opened story: side panel on desktop, full screen on phone, with Previous / Next, close, place, date, photos, story text, the consent note and "Report or request removal" (links to the takedown form with the story prefilled).
- [x] Empty board: the three first-step notes, no demo content. Hide filters when there are no stories.
- [x] Map: indigo palette from the design, countries with stories in green, the selected one lighter, count badges, the list panel for the selected country. Country level only (privacy).
- [x] Phone map: open zoomed to the region of the selected story, edge chips for off-screen countries, a "Whole world" button, a bottom sheet for the list (see DESIGN-DECISIONS, Mobile).
- [x] Map with no places yet: neutral map with the explanation.
- [x] Make sure demo content only appears on the public demo board.

## Done when

- A real board with stories looks like the design on desktop and phone; an empty board shows no demo stories.
- Story panel Previous / Next and close work by keyboard and touch.
- The phone map doesn't stack pins on top of each other.
- Board and map show the same story count.
- `npm run build`, `npm run typecheck` and `CORKFOLK_DEV=1 npm test` pass.

## Not in this workstream

Anything marked `[After beta]` or `[Later]` in Pen, even if it's on the same page. If it's tempting, add it to [2-after-beta](../../2-after-beta/README.md) instead.

## Open questions

(none yet)

## Log

- 2026-12-23: Restyled `board.html` and `map.html` (`src/pages/board.js`, `src/pages/map.js`), added side-panel/mobile-fullscreen story viewer with Prev/Next and keyboard navigation, empty board step cards, country-level map count badges with collision avoidance, phone map edge chips + Whole world button + bottom sheet, and added `tests/b2-board-and-map.test.ts`.
- 2026-12-23 (Round 2): Removed exact lat/lng fallback in `src/pages/map.js` so places without a country match do not place a pin on the map (country level only); added regression test in `tests/b2-board-and-map.test.ts`.
