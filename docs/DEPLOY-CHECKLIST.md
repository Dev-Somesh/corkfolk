# Corkfolk Live Environment & Preview Deploy Checklist

Follow these steps to connect live Neon Postgres, Managed Better Auth, S3-compatible Object Storage, and Netlify Functions before shipping a live preview.

## 1. Local Pre-Flight (No Secrets Needed)

1. Verify static types, unit + Playwright tests, bundle, and env contract dry-run:
   ```bash
   npx tsc --noEmit
   npm test
   npm run build
   node scripts/seed-from-stories-js.mjs --dry-run
   npm run verify:dry
   ```

## 2. Provision Neon Postgres + Better Auth

1. Create a Neon project and copy your pooled connection string into `DATABASE_URL`.
2. Apply both SQL migrations in order:
   ```bash
   psql "$DATABASE_URL" -f db/migrations/0001_init.sql
   psql "$DATABASE_URL" -f db/migrations/0002_rls.sql
   ```
3. Enable Neon Managed Better Auth on the project and record:
   - `NEON_AUTH_URL` and `VITE_NEON_AUTH_URL`
   - `NEON_AUTH_JWKS_URL` (usually `${NEON_AUTH_URL}/.well-known/jwks.json`)
4. Set `SUPERADMIN_EMAILS` to a comma-separated list of authorized CEO Super Admin email addresses.

## 3. Configure S3-Compatible Storage (Neon Object Storage or Cloudflare R2)

1. Create a bucket (for example `corkfolk-media`) and generate an S3 access key pair.
2. Configure public read delivery for processed WebP media (CDN domain) and CORS for direct presigned `PUT` uploads from your site origin (`https://corkfolk.com` and deploy preview domains).
3. Populate:
   - `STORAGE_PROVIDER=s3`
   - `STORAGE_S3_ENDPOINT`
   - `STORAGE_S3_REGION=auto`
   - `STORAGE_BUCKET`
   - `STORAGE_ACCESS_KEY_ID`
   - `STORAGE_SECRET_ACCESS_KEY`
   - `STORAGE_PUBLIC_BASE_URL`

## 4. Set Guardrails, Bot Protection, and Secrets

1. Generate two distinct 32+ character random secrets:
   - `IP_HASH_SALT`
   - `MEDIA_TOKEN_SECRET`
2. Optional bot protection: set `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`.
3. Set `ALLOWED_ORIGIN` (for example `https://corkfolk.com`).
4. Verify live backend readiness locally using `.env` or exported environment variables:
   ```bash
   npm run verify:live
   ```

## 5. Seed Demo Board Into Live Database

1. Obtain your owner Better Auth user UUID from Neon Auth, then seed `demo-school`:
   ```bash
   OWNER_USER_ID="<your-uuid>" OWNER_EMAIL="you@example.com" node scripts/seed-from-stories-js.mjs
   ```

## 6. Link Netlify Site & Deploy Preview

1. Create or link the dedicated Corkfolk Netlify site (do not deploy over unrelated projects):
   ```bash
   netlify sites:create --name corkfolk
   netlify link --name corkfolk
   ```
2. Import your environment variables into Netlify (`netlify env:import .env` or via the Netlify UI, plus `VITE_NEON_AUTH_URL` at build time).
3. Build and deploy a draft preview:
   ```bash
   npm run deploy:preview
   ```
4. Run the post-deploy preview smoke and header audit against the returned Netlify draft URL:
   ```bash
   node scripts/verify-live-env.mjs --check-preview https://<draft-id>--corkfolk.netlify.app
   ```
