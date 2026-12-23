# B10: Launch operations

**Status:** Not started
**Depends on:** All of the above

## Why it's needed on day 1

Small things that decide whether the beta goes smoothly: settings, monitoring, backups, and a way to invite the first groups.

## Designs

In `design/corkfolk.pen`, all screens marked `[Beta]` on: None (operations).

Build desktop and phone from the same page with responsive CSS. Look up each screen in [docs/DESIGN-MAP.md](../../../docs/DESIGN-MAP.md).

## Code

`netlify.toml`, Netlify env vars, Neon (dev and production branches), `docs/DEPLOY-CHECKLIST.md`, `docs/RESTORE-RUNBOOK.md`, `scripts/`.

## Tasks

- [ ] Confirm production env vars are complete (see docs/LAUNCH-CHECK section 5) and that `/api/health` reports ok.
- [ ] Confirm Neon Auth production: email provider Resend, trusted domain corkfolk.com only, localhost off, sign-up policy as the owner decides (open with invite, or closed).
- [ ] Run the restore runbook once on the dev branch and note the time it took.
- [ ] Set up the owner uptime check (a free monitor hitting `/api/health`).
- [ ] Smoke test in production with a test workspace: the full beta flow on a phone and a laptop, then delete the test data.
- [ ] Keep `noindex` on until the owner decides on public launch.
- [ ] Owner tasks: choose the beta groups, approve production changes, send the early-access invites.

## Done when

- Everything in [BETA-CHECKLIST.md](../../BETA-CHECKLIST.md) is ticked.
- `npm run build`, `npm run typecheck` and `CORKFOLK_DEV=1 npm test` pass.

## Not in this workstream

Anything marked `[After beta]` or `[Later]` in Pen, even if it's on the same page. If it's tempting, add it to [2-after-beta](../../2-after-beta/README.md) instead.

## Open questions

(none yet)

## Log

(add a dated line each session)
