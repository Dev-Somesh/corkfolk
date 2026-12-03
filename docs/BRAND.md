<p align="center"><img src="../brand/corkfolk-logo.svg" alt="Corkfolk: stories, pinned where they happened" width="460"></p>

# Corkfolk brand guide

A short reference for anyone making pages, slides or posts for Corkfolk. Corkfolk is a
standalone product: don't pair its logo with any other organisation's branding.

## Name and tagline

- **Name:** Corkfolk (one word, capital C only). Not "CorkFolk" or "Cork Folk".
- **Tagline:** *Stories, pinned where they happened.* (sentence case, with the full stop)

## Logo files

All files are in [`brand/`](../brand). Use them as they are; don't redraw, recolour or stretch them.

| File | Use it for | Preview |
|------|-----------|---------|
| `corkfolk-logo.svg` | Full logo with tagline: footers, slides, documents, social posts | <img src="../brand/corkfolk-logo.svg" height="60"> |
| `corkfolk-wordmark.svg` | Site headers and anywhere space is tight, on light backgrounds | <img src="../brand/corkfolk-wordmark.svg" height="28"> |
| `corkfolk-wordmark-light.svg` | The wordmark on dark backgrounds, such as the Map's indigo | (cream letters) |
| `corkfolk-mark.svg` | The pin on its own, as an illustration or a large avatar | <img src="../brand/corkfolk-mark.svg" height="60"> |
| `corkfolk-lockup.svg` | Pin and wordmark side by side, no tagline | <img src="../brand/corkfolk-lockup.svg" height="40"> |
| `favicon.svg` | Browser tab icon, small avatars, app icons | <img src="../brand/favicon.svg" height="32"> |

Also in `public/`: `apple-touch-icon.png` (180 x 180, phone home screens) and `og-image.jpg`
(1200 x 630, the picture shown when a link is shared).

### Using the logo

- **Minimum size:** wordmark at least 24px tall on screen; full logo at least 160px wide. Below
  that, use `favicon.svg`.
- **Clear space:** leave space around the logo at least as wide as the cork "o".
- **Backgrounds:** paper (`#FCFAF5`) or white is best. On dark backgrounds use the `-light`
  wordmark. Avoid busy photos behind the logo.
- **Don't:** change the colours, add shadows or outlines, rotate it, or set "Corkfolk" in
  another font as a stand-in for the logo.

### Changing the logo

The SVGs are generated from the original trace in `brand/source/`. To update them, replace the
trace and run:

```bash
python3 scripts/split_logo.py brand/source/corkfolk-logo-trace.svg brand 20
```

The last number drops tiny trace fragments (in square pixels). Raise it for smaller files,
lower it for more detail.

## Colours

**Light pages** (Board, landing, guide, legal pages)

| Name | Hex | Used for |
|------|-----|----------|
| Teal | `#2AA7B0` | Accents, highlights |
| Ocean | `#0E7490` | Links, buttons, headings in italics |
| Deep | `#0B4A5E` | Section headings |
| Green | `#4E9F7E` | Secondary accents |
| Paper | `#FCFAF5` | Page background |
| Cork | `#EAE1D1` | Board and hero backgrounds |
| Ink | `#1E2A30` | Body text |
| Pin red | `#E2553F` | Pins, small alerts |
| Line | `rgba(11,74,94,.1)` | Borders and dividers |

**The Map** (indigo)

| Name | Hex |
|------|-----|
| Background | `#343A6E` |
| Map panel | `#424A7E` |
| Countries / stroke | `#6C76A4` / `#383F6E` |
| Active green (hover, dim) | `#82C79A` (`#A8DDB9`, `#5D8A70`) |

**From the logo** (for illustrations only, not interface colours): cork orange around
`#E39744`, logo ink `#2D2D33`, tagline yellow `#F0A11C`.

## Type

- **Newsreader** (serif, 500): headings.
- **Inter** (400, 600, 700): body text, buttons, labels.
- **Caveat** (handwriting, 600): small notes and captions, used sparingly.

All three come from Google Fonts.

## Voice

Plain, warm and human. Short sentences, no jargon. Talk about people and places, not features.

## Before using the logo publicly

The logo started as an AI-generated image that was then traced. Before printing it, using it in
paid materials or filing a trademark, check that the tool that made it allows commercial use,
and have a person review any public-facing material.
