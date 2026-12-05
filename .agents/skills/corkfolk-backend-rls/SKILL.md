---
name: corkfolk-backend-rls
description: Neon PostgreSQL schema, anti-enumeration RLS rules, Neon Auth JWKS + Super Admin allowlist, per-board quota/80% alert accounting, and Netlify Functions security rules for Corkfolk backend work.
---

# Corkfolk Backend & RLS Rules

Read `docs/DATABASE.md` and `docs/API-SPEC.md` before writing SQL or Netlify Functions.

1. **Neon Postgres & Auth:**
   - Use `@neondatabase/serverless` (`DATABASE_URL`) and verify Neon Managed Better Auth JWTs via `jose` against `NEON_AUTH_JWKS_URL`.
   - Set session context `app.current_user_id` inside transactions where RLS applies, AND enforce role checks (`owner`/`editor`) explicitly in every Netlify Function.
2. **Strict Anti-Enumeration:**
   - Direct anonymous reads are permitted **only** for `visibility = 'public'` + `status = 'active'` boards and their `status = 'published'` stories.
   - `unlisted` and `private` boards have **zero** anonymous enumeration path; `unlisted` boards load solely via `GET /api/boards/:slug` (exact `slug` match).
   - `consent_records`, `audit_log`, `platform_alerts`, and `platform_audit_log` are never returned in public/unlisted board payloads.
3. **Quotas & 80% Alerts:**
   - Enforce `accounts` / `boards` limits (`max_boards`, `max_stories_per_board`, `max_media_per_board`, `max_storage_bytes`, `max_editors_per_board`) transactionally on create/finalize; return `403` `QUOTA_EXCEEDED` at `>= 100%`.
   - Insert into `platform_alerts` when any board or platform metric crosses `80%` (e.g., 4 GB storage, 4 GB monthly egress, 800 MB DB).
4. **CEO Super Admin (`/api/superadmin/*`):**
   - Verify valid Neon Auth JWT **and** match `user.email` against `SUPERADMIN_EMAILS` env var on every request (`403` otherwise).
   - Log every mutation to `platform_audit_log`.
5. **Invite-Link Submissions:**
   - Store only `SHA-256(token)` in `invite_links.token_hash`; verify active state, expiration, `max_submissions`, Cloudflare Turnstile, and rate limit; always force `status = 'pending_review'`.
6. **Neon Branching (`dev` -> `production`) & Secret Hygiene:**
   - Both `dev` and `production` are permanent Neon branches (no expiration). Always apply schema changes, seeds, and tests (`npx tsc --noEmit`, `npm test`, `npm run verify:live`) on `dev` (`neon checkout dev`) first.
   - Only promote schema migrations, commit, and push to `production` after all tests pass cleanly.
   - Never print, log, or paste `.env` / `.env.local` connection strings, passwords, `IP_HASH_SALT`, `MEDIA_TOKEN_SECRET`, S3 keys, or Neon API keys into chat, code, or git history. Ensure `.env`, `.env.*` (except `.env.example`), and `.neon` stay in `.gitignore`.
