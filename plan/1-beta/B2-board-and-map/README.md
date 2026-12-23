# B2: Board and map

**Status:** Not started
**Depends on:** B0

## Why it's needed on day 1

The board and the map are the product. They exist but need the new design, the opened-story panel and real empty states.

## Designs

In `design/corkfolk.pen`, all screens marked `[Beta]` on: `03 Board & Map` and `M03 Board & Map`: Board, Story Open, Board - Empty, Map, Map - No Places Yet. Story cards: `00 Foundations` > Story Card, Story Card Note.

Build desktop and phone from the same page with responsive CSS. Look up each screen in [docs/DESIGN-MAP.md](../../../docs/DESIGN-MAP.md).

## Code

`board.html`, `map.html`, `src/pages/board.js`, `src/pages/map.js`, `src/lib/board-data.js`, `public/stories.js` (shapes, `getStoryMeta()`), `public/demo-map.js`, `netlify/functions/boards-get.ts`.

## Tasks

- [ ] Restyle the board to the design: title bar (board name, people count), role and place filters, Board/Map switch, Share, "Add a story" (only for roles that may add). Keep the card shapes shared with the map (`shape-*`).
- [ ] Opened story: side panel on desktop, full screen on phone, with Previous / Next, close, place, date, photos, story text, the consent note and "Report or request removal" (links to the takedown form with the story prefilled).
- [ ] Empty board: the three first-step notes, no demo content. Hide filters when there are no stories.
- [ ] Map: indigo palette from the design, countries with stories in green, the selected one lighter, count badges, the list panel for the selected country. Country level only (privacy).
- [ ] Phone map: open zoomed to the region of the selected story, edge chips for off-screen countries, a "Whole world" button, a bottom sheet for the list (see DESIGN-DECISIONS, Mobile).
- [ ] Map with no places yet: neutral map with the explanation.
- [ ] Make sure demo content only appears on the public demo board.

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

(add a dated line each session)
