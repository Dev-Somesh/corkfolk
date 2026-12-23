# Corkfolk Security Audit Report (23 December 2026)

**Method:** Source audit following the Cloudflare security-audit methodology: trace every untrusted input to every sensitive sink, verify controls on every execution path, treat deployed settings as facts for the owner to verify, and rate severity by attacker impact.

**Scope:** Full source review of `netlify/functions/`, `src/lib/`, `src/pages/`, `db/migrations/`, and `netlify.toml` at `main` (post-`537728f` through S1/S2/S4/S6/G1–G4/G6/G8/G12).

---

## 1. Security Primitives Verified

| Primitive | Implementation | Status |
|---|---|---|
| Authentication | `verifyBearerToken` (`netlify/functions/_lib/auth.ts`) verifies Neon Auth JWTs via `jose` against `NEON_AUTH_JWKS_URL`. | Verified |
| Super Admin | `isSuperAdminUser()` checks `SUPERADMIN_USER_IDS` env allowlist; all `superadmin-*.ts` handlers verify JWT + allowlist before `withServiceContext` and log to `platform_audit_log`. | Verified |
| Database & RLS | `withUserContext()` sets `SET LOCAL ROLE corkfolk_app` and `app.current_user_id`; all 22 tables across `0001`–`0010` have `ENABLE` + `FORCE ROW LEVEL SECURITY`. | Verified |
| Anti-enumeration | Unlisted/private boards are excluded from anonymous list queries; `unlisted` boards resolve only via exact-slug `public.get_board_by_slug(p_slug)`. `consent_records`, `audit_log`, `platform_alerts`, and `takedown_requests` are never returned in public/unlisted payloads. | Verified |
| Media & Storage | `S3StorageAdapter` (`_lib/storage.ts`) routes `raw/*` keys to `STORAGE_RAW_BUCKET` (fails closed outside `CORKFOLK_DEV=1`), enforces 5 MB signed `content-length` + `HeadObjectCommand` pre-check, validates magic bytes, strips EXIF/GPS via Sharp, and deletes raw uploads. | Verified |
| Rate Limiting & Bot Protection | `consumeRateLimit()` (`_lib/turnstile.ts`) uses atomic Postgres upserts in `public.rate_limits`; `verifyTurnstile()` fails closed (`503`) when `TURNSTILE_SECRET_KEY` is unset outside `CORKFOLK_DEV=1`. | Verified |
| Error Handling | `withErrorHandling()` and `errorResponse()` (`_lib/http.ts`) catch all handler errors into the standard `{ error: { code, message } }` JSON envelope and reject `GET`/`HEAD` requests with bodies (`400`). | Verified |

---

## 2. Findings

### Fixed during launch-check remediation
- **S1 (Medium, Fixed `5d40690`):** Added `withErrorHandling()` in `_lib/http.ts` and rejected `GET`/`HEAD` requests with `Content-Length > 0` or `Transfer-Encoding` (`400 BAD_REQUEST`) so malformed requests never surface runtime 502 stack traces.
- **S2 (Low, Fixed `36c2d82`):** Reordered `verifyBearerToken()` before `parseJson()` / Zod validation across `boards-create.ts`, `boards-patch.ts`, `invites.ts`, `members.ts`, `stories-review.ts`, `workspaces.ts`, `media-finalize.ts`, `media-upload-url.ts`, and `stories-submit.ts` so unauthenticated callers cannot map schemas via `400` errors.
- **S4 (Needs validation -> Fail-closed `cba469b`):** Added `STORAGE_RAW_BUCKET=corkfolk-raw` to `.env.example` and made `getStorageAdapter()` fail closed (`503`) when `STORAGE_RAW_BUCKET` is unset outside `CORKFOLK_DEV=1`.
- **S6 (Verified `43f5b90`):** Added unit test confirming `/api/early-access` only executes `INSERT INTO public.early_access_signups`, enforces per-IP rate limits, and fails closed when `TURNSTILE_SECRET_KEY` is missing outside dev mode.
- **Migration numbering collision (Low, Fixed in S9):** `0007_workspace_pending_invites.sql` collided with `0007_early_access.sql`; renamed to `0010_workspace_pending_invites.sql`.

### Open (Informational / Deployed Settings)
- **S5 (Informational):** `netlify.toml` CSP `script-src` still permits `'unsafe-inline'` for inline scripts in `index.html`, `board.html`, and `map.html`. Because auth session state is stored in `localStorage` (`corkfolk.auth.session`), moving remaining inline scripts to external ES modules and dropping `'unsafe-inline'` remains a high-value hardening follow-up.
- **S3 / S7 / S8 (Deployed Settings):** Require owner verification in Netlify UI (see Section 3).

---

## 3. Facts for the Owner to Verify (Netlify & Neon)

1. **`VITE_NEON_AUTH_URL` (S3):** Must be set in Netlify **Builds** scope (not only Functions) before redeploying so `login.html` / `create.html` bundle it.
2. **`CORKFOLK_DEV` (S7):** Must **never** be set in any Netlify production or preview scope.
3. **`DATABASE_URL` scoping (S8):** Scope production `DATABASE_URL` to **Production** deploy context only; use Neon `dev` or leave unset on Deploy Previews.
4. **`STORAGE_RAW_BUCKET`:** Provision `corkfolk-raw` in Neon Object Storage and set `STORAGE_RAW_BUCKET=corkfolk-raw` in Netlify Functions env.
5. **`IP_HASH_SALT` & `MEDIA_TOKEN_SECRET`:** Set independent 32+ byte random secrets in Netlify Functions env.

---

## 4. Refuted / Checked Clean

- **SQL Injection:** Audited all `${...}` interpolations in `netlify/functions/**/*.ts` SQL strings; all dynamic values use `$1..$n` bound parameters, and template interpolations are strictly whitelisted column/clause literals (`w.id = $1::uuid` vs `w.slug = $1`, `FOR UPDATE`).
- **DOM XSS:** Audited all `innerHTML` assignments in `src/pages/*.js` and `src/lib/*.js`; dynamic strings are escaped via `esc()` and image URLs validated via `safeImgUrl()`.
- **Unauthenticated Admin / Cron Exposure:** `cleanup-media` is scheduled (`@daily`) and excluded from `/api/*` routing; all `admin-*`, `superadmin-*`, `workspaces`, `workspace-invites`, and `me` endpoints require valid Bearer JWTs.
- **Sensitive Dotfile Exposure:** `/.env` and `/.git/config` are not present in `dist/` and return `404`.
