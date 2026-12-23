# Rules for every agent

Read these before any task. They apply on top of [CLAUDE.md](../CLAUDE.md), which always wins if anything here disagrees.

## Building

- **Plain HTML, CSS and vanilla JS.** Vite is only the dev server and build. No framework unless the owner asks.
- **New HTML page:** add it to `rollupOptions.input` in `vite.config.js`, or it won't build.
- **One page serves desktop and phone.** Build responsive CSS from the desktop screen (`Desktop / …`) and its phone version (`Mobile / …`) in Pen. Don't make separate mobile pages.
- **Shared look:** colours, fonts and spacing come from the design tokens in workstream B0 (`src/styles/tokens.css`). Don't hard-code colours that have a token.
- **Shared pieces** (header, profile menu, footer, buttons, banners, toasts, dialogs, empty states) come from B0. Reuse them, don't copy them.
- **Roles are configurable.** Never hard-code role names. Use `BOARD.roles`, `roleOf()`, `safeRoleId()` and `roleTone()` from `stories.js`, and the workspace's roles from the API.
- **Respect `prefers-reduced-motion`** for any animation.
- **Accessibility:** labels on every field, visible focus, 44 px minimum tap targets, colour contrast at least WCAG AA.
- **No demo content on signed-in pages or for real boards.** Use the empty states. Demo content belongs only on the public demo board.
- **Pages stay `noindex`** until the owner decides to launch publicly.

## Copy

- **Plain, warm words. No em dashes.**
- **Only promise what the product does today.** If a design shows something not built, leave it out or mark it "coming soon". See the copy rules in [docs/DESIGN-DECISIONS.md](../docs/DESIGN-DECISIONS.md).
- **Corkfolk is standalone.** Never mention or link any other organisation, and never mention schools, students or educators.
- **Sample data uses `example.com` emails** and obviously sample names.

## Safety and data

- **Never print, log or commit secrets.** Read them from env files (`.env.local` is the dev database, `.env.production.local` is production; both are gitignored).
- **Use the Neon `dev` branch for all work and tests.** Production database or Neon Auth changes need the owner's explicit yes in chat, every time.
- **Migrations:** add a new numbered file in `db/migrations/`, apply and test it on dev, and list it in your workstream log. Production is applied by the owner or with their go-ahead.
- **Every table holding workspace data has row-level security** and is reached through `corkfolk_app` (`SET LOCAL ROLE`). New tables need grants (see `0011_app_role_grants.sql`) and policies, plus a test proving a stranger can't read them.
- **Stories are about real people.** Nothing is published without recorded consent. Takedown and privacy paths must always work.

## Checks before you say a task is done

```
npm run build
npm run typecheck
CORKFOLK_DEV=1 npm test
```

All three must pass. New behaviour needs a test. CI runs the same on every push.

## Git

- **Commit as the project identity:** `git -c user.name=Dev-Somesh -c user.email=itdeveloper06@gmail.com commit …`
- **Small commits with clear messages.** One workstream per branch is ideal: `beta/B2-board-map`.
- **Don't commit** `.env*`, `.claude/`, generated previews or temporary files.
- **Don't push to `main` without the owner's go-ahead** unless they've already given it for this work.

## When you're unsure

Write the question in your workstream's "Open questions" section and carry on with the parts that don't depend on it. Don't invent product rules: check [docs/DESIGN-DECISIONS.md](../docs/DESIGN-DECISIONS.md) first.
