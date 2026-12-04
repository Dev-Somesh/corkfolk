# Corkfolk — Execution Plan & Subagent Cost-Optimization Strategy

This document sequences the implementation into discrete milestones and maps each task to the **lightest capable model tier** so multi-agent execution minimizes token spend without compromising security or correctness.

---

## 1. Model-Tier Routing Rules (Token Cost Optimization)

| Tier | Antigravity Model | Claude Code Equivalent | Use strictly for | Avoid using for |
|------|-------------------|------------------------|------------------|-----------------|
| **Tier 1 (Cheapest)** | `flash_lite` | `haiku` | File inventory, boilerplate HTML/CSS scaffolding, JSON/YAML config, static test fixtures, `vite.config.js` / `netlify.toml` edits, repetitive UI markup | Security rules, SQL RLS, auth flows, multi-file state logic |
| **Tier 2 (Balanced)** | `flash` | `sonnet` | Extracting `src/styles/*.css` and pure utilities (`sanitize.js`), building UI pages (`create.html`, `submit.html`, `login.html`) from locked specs, writing unit/API tests | Designing RLS policies, auth token verification, image binary processing |
| **Tier 3 (Full / Deep)** | `inherit` / `pro` | `opus` | Architecture decisions, Postgres schema + RLS (`0002_rls.sql`), auth & invite-token verification, signed-upload + Sharp EXIF stripping, final security & accessibility audit | Bulk file scanning or trivial copy updates |

**Coordination discipline:**
- Every subagent receives **only the exact doc/file slice it owns** (e.g., `docs/API-SPEC.md` + `docs/DATABASE.md`), never the whole repo.
- Run independent tasks within a milestone in **parallel** (e.g., CSS extraction + DB migrations + Netlify scaffolding).
- Never spawn a subagent for a 1–2 file quick edit; handle small glue edits in the coordinator.

---

## 2. Project Skills to Create (Phase 2 — Before Execution)

Create workspace skills in `.agents/skills/` (for Antigravity; or mirror in `.claude/skills/` if any work runs in Claude Code) so subagents load only domain-relevant rules on demand (progressive disclosure saves tokens):

1. `.agents/skills/corkfolk-conventions/SKILL.md` — Brand tokens, `BOARD.roles`/`roleOf()`, static HTML + vanilla ES module rules, demo fallback (`stories.js`), and `vite.config.js` registration.
2. `.agents/skills/corkfolk-backend-rls/SKILL.md` — Supabase Postgres + RLS conventions, `is_board_member()` helper, Netlify Functions structure, Turnstile + rate-limit guards, and never leaking `consent_records`.
3. `.agents/skills/corkfolk-media-consent/SKILL.md` — `StorageAdapter` contract, 5 MB + magic-byte validation, EXIF stripping (`sharp`), YouTube ID parsing, and mandatory consent checklist rules.
4. `.agents/skills/corkfolk-ui-accessibility/SKILL.md` — Modern Web Guidance checklist for Corkfolk (native `<dialog>`, `:user-invalid` post-interaction validation, `prefers-reduced-motion` opt-in, `esc()` XSS escaping).

---

## 3. Milestones & Parallel Subagent Schedule (Phase 3)

### M0 — Project Foundation & Config
- **Tasks:** Add `netlify/functions/` TypeScript setup, env template (`.env.example`), `netlify.toml` `/api/*` + `/b/:slug` redirects + security headers, `package.json` dev scripts & dependencies (`@supabase/supabase-js`, `sharp`, `zod`, `vitest`).
- **Agent / Model:** 1x `flash` subagent (Config & Tooling Engineer).

### M1 — Database, RLS & Seed Script
- **Tasks:** Write `supabase/migrations/0001_init.sql`, `0002_rls.sql`, and `scripts/seed-from-stories-js.mjs` + RLS verification tests.
- **Agent / Model:** 1x `pro`/`inherit` subagent (Database & RLS Architect).

### M2 — Shared Frontend Core (`src/styles/` & `src/lib/`) *(runs in parallel with M1)*
- **Tasks:**
  - Subagent A (`flash_lite`): Extract `src/styles/tokens.css`, `cards.css`, `forms.css` matching `docs/BRAND.md`.
  - Subagent B (`flash`): Build `src/lib/sanitize.js`, `src/lib/board-data.js` (API + `stories.js` fallback), `src/lib/upload.js`, `src/lib/auth.js`.
- **Verification:** `npm run build` + unit tests for `sanitize.js` and `board-data.js`.

### M3 — Serverless APIs & Media Pipeline *(depends on M0, M1)*
- **Tasks (parallel):**
  - Subagent A (`pro`/`inherit`): Implement `storage.ts` (`SupabaseStorageAdapter` + `R2StorageAdapter` interface), `media-upload-url.ts`, `media-finalize.ts` (magic bytes, Sharp EXIF strip + WebP resize), `cleanup-media.ts`.
  - Subagent B (`pro`/`inherit`): Implement `boards-get.ts`, `boards-create.ts`, `boards-patch.ts`, `invites.ts`.
  - Subagent C (`pro`/`inherit`): Implement `stories-submit.ts` (editor + invite/Turnstile), `stories-review.ts`, `stories-delete.ts`, `admin-stories.ts`.

### M4 — New Product Pages *(depends on M2, M3 contract)*
- **Tasks (parallel):**
  - Subagent A (`flash`): `login.html` + `src/pages/login.js` and `create.html` + `src/pages/create.js`.
  - Subagent B (`flash`): `submit.html` + `src/pages/submit.js` (invite flow, 5 MB upload preview, consent checklist).
  - Subagent C (`inherit`): `admin.html` + `src/pages/admin.js` (moderation queue, consent viewer, invite manager, role/visibility editor).
  - Subagent D (`flash`): Refactor `board.html` and `map.html` to consume `src/lib/board-data.js` and shared `src/` styles while preserving `file://` demo mode.

### M5 — Legal Copy, Verification & Launch Readiness *(depends on M3, M4)*
- **Tasks:**
  - Subagent A (`flash_lite`): Update `privacy.html`, `terms.html`, `guide.html`, and `vite.config.js` inputs.
  - Subagent B (`pro`/`inherit`): Security & RLS red-team review (check unauthenticated leaks of `consent_records` / `pending_review`, XSS vectors, EXIF strip test, invite token replay), run full `vitest` suite + `npm run build` + headless smoke test across demo & live modes.
