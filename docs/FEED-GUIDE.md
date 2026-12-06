<img src="../brand/corkfolk-wordmark.svg" alt="Corkfolk" height="40">

# Corkfolk: content and media feed guide

A reference for whoever runs a Corkfolk board: how to set it up for your group, and how to add
stories (quotes, photos and video) to the **Board** and the **Map**. The plain-language version
for contributors is [`guide.html`](../guide.html).

| | |
|---|---|
| **Board** | `board.html` |
| **Map** | `map.html` |
| **Contributor guide** | `guide.html` |
| **Data and settings** | `public/stories.js` |
| **Status** | Stories are added by hand, with Google Drive and YouTube links |

---

## Overview

Both pages read **one file**: `public/stories.js`. It holds:

1. **`BOARD`**: settings for your board (roles, tagline, Map legend words).
2. **`PROGRAM`**: the places and their stories.

Add or change something there once and it shows on both the Board (cards and full-story view)
and the Map (pins, popups and story list).

### Roadmap

| Stage | Who adds stories | Media | Publishing |
|-------|------------------|-------|------------|
| **Now** | Whoever runs the board | Google Drive photo links, YouTube links | Edit `stories.js`, then push. Netlify rebuilds. |
| **Next** | Anyone trusted, through a sign-in page | Upload or paste a link; images stored and resized for you | Saved to a database; the site reads it |

---

## 1. Set up your board (`BOARD`)

At the top of `stories.js`:

```js
const BOARD = {
  template: "showcase",
  ...BOARD_TEMPLATES.showcase,        // swap for community, team, family, event or investigation
  mapActiveLabel: "Has stories",
  mapInactiveLabel: "No stories yet"
};
```

`BOARD_TEMPLATES` has ready-made sets: **community**, **team**, **family**, **investigation** and
**event**. Each set provides:

| Setting | What it changes |
|---------|-----------------|
| `tagline` | The line under "Story Board" |
| `storyNoun` | The Pin form label ("Your *family story* / quote") |
| `roles` | Board filter buttons, Pin form buttons, card badges, Map badges |

Each role looks like this:

```js
{ id:"volunteer", label:"Volunteer", plural:"Volunteers", icon:"🤝", tone:1, formLabel:"Volunteer" }
```

- **`id`** is what stories use in their `role` field. Keep it lowercase with no spaces.
- **`label`** and **`plural`** are what people see. `formLabel` is optional and only used on the Pin form.
- **`tone`** (0 to 3) picks the badge colour: blue, green, amber or rose.
- **`icon`** shows on the Pin form and on placeholder images.

Two to four roles work best. To write your own set, copy a template and change it, or put a
`roles: [...]` list straight into `BOARD`. If a story's `role` doesn't match any id, it is shown
as the first role.

---

## 2. Story fields

Each story is an object in a place's `stories` list in `PROGRAM`.

```js
{
  q: "Short headline quote, shown on the card and at the top of the full story.",
  text: "One or two sentence teaser (optional; defaults to q).",
  full: "The full story (optional; filled with placeholder text if missing).",
  by: "Name and place, e.g. Ada K., Lisbon",
  role: "elder",                         // one of the ids in BOARD.roles
  img: "https://… direct image link (Drive thumbnail, public/assets/, or any https image)",
  cap: "Photo caption, also used as alt text (optional).",
  video: "https://www.youtube.com/watch?v=… (optional)"
}
```

| Field | Required | On the Board | On the Map |
|-------|----------|--------------|------------|
| `q` | Yes | Card quote, full-story headline | Popup quote |
| `text` | No | | Teaser in the list |
| `full` | No | Full-story body | Expanded story |
| `by` | Yes | Name line | Name line |
| `role` | No* | Badge and filter | Badge |
| `img` | No* | Card photo, full-story image | Thumbnail |
| `cap` | No | Caption and alt text | |
| `video` | No | ▶ on the card; plays in the full story | Play indicator |

\*If missing, the file fills in placeholders (a role, a coloured image, a caption and full text)
so the layout can be reviewed. **Replace these before anyone outside sees the board.**

### Where stories live

- **Country stories:** `PROGRAM["Country Name"].stories`
- **City pins:** keys like `PROGRAM["__Mumbai"]` (a pin on the Map; also shown on the Board)

Country keys must match the Map's country names, for example `"United States of America"`,
not `"USA"`. Each place also needs a `region` (used by the region filters) and an `iso` code.

The demo board uses the `showcase` role set (Family, Team, Event, Investigation) so its invented
stories can cover several kinds of group. Your own board would normally use one template.

---

## 3. Google Drive: photos

### Folder

```
Corkfolk Media/
  ├── <one folder per role>/
  │     └── portugal-ada-elder.jpg
  └── _permission-forms/   (private, never linked on the site)
```

### Sharing

1. Upload the photo.
2. Right-click, **Share**, General access: *Anyone with the link*, **Viewer**.
3. Copy the link: `https://drive.google.com/file/d/FILE_ID/view?usp=sharing`

### Link to use in `img`

The Pin form converts share links for you. When editing `stories.js` by hand, use Drive's
thumbnail link:

```
https://drive.google.com/thumbnail?id=FILE_ID&sz=w1000
```

Don't use the older `uc?export=view&id=` form. It often shows a "can't scan this file" page
instead of the image.

### Troubleshooting

| Problem | Fix |
|---------|-----|
| Broken image | Check sharing is *Anyone with the link*; use the thumbnail link above |
| Shows sometimes but not always | Drive limits images shown on other sites. For photos that must always load, put them in `public/assets/` |
| Slow | Use a JPG or WebP under about 500 KB |

---

## 4. YouTube: video

Each story can have one photo (`img`) and, optionally, one video (`video`). Either URL shape works:

- `https://www.youtube.com/watch?v=VIDEO_ID`
- `https://youtu.be/VIDEO_ID`

If there's a video but no `img`, the YouTube thumbnail is used automatically.

Checklist:

- Visibility is **Public** or **Unlisted**, not Private
- Permission is in place for everyone on camera (see below)
- **Captions** are turned on

---

## 5. Adding a story, step by step

1. **Collect** the quote, full story, name, role and place (and city, for a city pin).
2. **Check permission** using the checklist below.
3. **Upload** the photo to Drive (and the video to YouTube, if any).
4. **Open** `public/stories.js` and find the right place (or `__City` key).
5. **Add** the story object to that place's `stories` list.
6. **Preview:** `npm run dev`, then open http://localhost:5173/board.html and /map.html.
7. **Publish:** commit and push to `main`. Netlify builds and deploys it.

---

## 6. Permission, privacy and quality

Stories are about real people. Nothing goes live without their agreement.

- [ ] Written permission to share the story, name and photo
- [ ] For anyone under 18, a parent or guardian has agreed as well
- [ ] The name is shown the way the person asked (first name and initial is common)
- [ ] No details they would want kept private (home address, workplace, and so on)
- [ ] The photo is respectful and shows them as they'd want to be seen
- [ ] The quote is accurate and they've read the final wording
- [ ] Videos have captions; photos have a descriptive `cap`

Keep permission forms in a private folder. Never link them from `stories.js`.

---

## 7. Next: the sign-in page (planned)

Goal: trusted people can add, edit and take down stories without touching code.

```
Sign in → New story
  → Choose place, role; write quote, full story, name
  → Upload a photo or paste a Drive / YouTube link
  → Preview the card
  → Send for review
Reviewer approves → it goes live
```

Technical direction:

- **Storage:** a hosted database for stories, plus image storage
- **Sign-in:** email links or the group's own accounts
- **API:** `GET /api/stories` returning today's story shape, plus the `BOARD` settings
- **Moving over:** a one-time import from `stories.js`

Until then, **`public/stories.js` is the source of truth.**

---

## Copy-paste template

```js
{
  q: "",
  text: "",
  full: "",
  by: "",
  role: "",           // one of the ids in BOARD.roles
  img: "https://drive.google.com/thumbnail?id=&sz=w1000",
  cap: "",
  video: ""           // delete this line if there's no video
},
```

---

## Who to contact

| Question | Contact |
|----------|---------|
| Adding stories, Drive or YouTube links | Whoever runs your board |
| Corkfolk itself | corkfolk@someshbhardwaj.dev |

*Last updated: 3 December 2026*
