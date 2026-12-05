# Corkfolk — Execution Plan & Subagent Cost-Optimization Strategy

This document sequences the implementation into discrete milestones and maps each task to the **lightest capable model tier** so multi-agent execution minimizes token spend without compromising security or correctness.

---

## 1. Model-Tier Routing Rules (Token Cost Optimization)

| Tier | Antigravity Model | Claude Code Equivalent | Use strictly for | Avoid using for |
|---|---|---|---|---|
| **Tier 1 (Cheapest)** | `flash_lite` | `haiku` | File inventory, boilerplate HTML/CSS scaffolding, JSON/YAML config, static test fixtures, `vite.config.js` / `netlify.toml` edits, repetitive UI markup | Security rules, SQL/auth flows, multi-file state logic |
| **Tier 2 (Balanced)** | `flash` | `sonnet` | Extracting `src/styles/*.css` and pure utilities (`sanitize.js`), building UI pages (`create.html`, `submit.html`, `login.html`, `superadmin.html` UI) from locked specs, writing unit/API tests | Designing auth verification, super-admin access checks, quota transactions, image binary processing |
| **Tier 3 (Full / Deep)** | `pro` / `inherit` | `opus` | Postgres schema + RLS (`db/migrations/`), Neon Auth JWKS + Super Admin guard, quota + 80% alert transactions, S3 + Sharp EXIF stripping, final security & accessibility audit | Bulk file scanning or trivial copy updates |

---

## 2. Project Skills (`.agents/skills/` or `.claude/skills/`)

1. `corkfolk-conventions` — Brand tokens, `BOARD.roles`/`roleOf()`, static HTML + vanilla ES module rules, demo fallback (`stories.js`), `vite.config.js` registration.
2. `corkfolk-backend-rls` — Neon Postgres + RLS conventions, Neon Auth JWKS verification, CEO Super Admin allowlist, quota & 80% alert accounting, Netlify Functions + Turnstile guards.
3. `corkfolk-media-consent` — S3 `StorageAdapter` (Neon Object Storage Day 1 + R2-ready), 5 MB + magic-byte validation, EXIF stripping (`sharp`), YouTube ID parsing, digital consent & takedown rules.
4. `corkfolk-ui-accessibility` — Native `<dialog>`, `:user-invalid` post-interaction validation, `prefers-reduced-motion` opt-in, `esc()` XSS escaping.

---

## 3. Milestones

- **M0 (Foundation & Config):** `package.json` (`@neondatabase/serverless`, `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, `jose`, `sharp`, `zod`, `vitest`), `tsconfig.json`, `.env.example`, `netlify.toml` (`/api/*`, `/b/:slug`, `/superadmin`, security headers), `health.ts`.
- **M1 (Neon Postgres Schema, RLS & Seed):** `db/migrations/0001_init.sql` (accounts/quotas, boards, roles, members, invites, stories, media, consent, `platform_alerts`, `platform_audit_log`), `0002_rls.sql`, `scripts/seed-from-stories-js.mjs`.
- **M2 (Shared Frontend Core):** `src/styles/{tokens,cards,forms}.css` and `src/lib/{sanitize,templates,auth,upload,board-data}.js`.
- **M3 (Serverless APIs, Media & Super Admin):**
  - `_lib/{db,auth,quotas,storage,turnstile,http}.ts`
  - `media-upload-url.ts`, `media-finalize.ts`, `cleanup-media.ts`
  - `boards-get.ts`, `boards-create.ts`, `boards-patch.ts`, `invites.ts`
  - `stories-submit.ts`, `stories-review.ts`, `stories-delete.ts`, `admin-stories.ts`
  - `superadmin-overview.ts`, `superadmin-users.ts`, `superadmin-boards.ts`, `superadmin-story-delete.ts`, `superadmin-alerts.ts`
- **M4 (Product Pages & Board/Map Refactor):** `login.html`, `create.html`, `submit.html`, `admin.html`, `superadmin.html`, plus refactoring `board.html` and `map.html` while keeping `file://` demo mode working.
- **M5 (Legal Copy, Security Red-Team & Verification):** Update `privacy.html`, `terms.html`, `guide.html`, `vite.config.js`; run Vitest security/RLS/quota/media/superadmin tests, `tsc --noEmit`, `npm run build`, and headless smoke tests.
