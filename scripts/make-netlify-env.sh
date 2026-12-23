#!/usr/bin/env bash
# Builds .env.netlify for Netlify's "Import from a .env file" (production values).
# Reads .env.production.local (from `neon env pull --branch production`), asks for the keys
# that only you have, generates missing secrets, and never prints any value.
# Run from the repo root:  bash scripts/make-netlify-env.sh
set -euo pipefail
cd "$(dirname "$0")/.."

SRC=.env.production.local
OUT=.env.netlify
[ -f "$SRC" ] || { echo "Missing $SRC. Run: neon env pull --branch production (into that file) first."; exit 1; }
git check-ignore -q "$OUT" || { echo "$OUT is not gitignored. Stopping."; exit 1; }

get() { grep -E "^$1=" "$SRC" | tail -1 | cut -d= -f2- | sed -E 's/^["'\'']//; s/["'\'']$//'; }
need() { [ -n "$2" ] || { echo "Missing $1 in $SRC"; exit 1; }; }

DB=$(get DATABASE_URL);            need DATABASE_URL "$DB"
case "$DB" in *-pooler*) ;; *) echo "Warning: DATABASE_URL is not the pooled one (no -pooler in host)." ;; esac
AUTH=$(get NEON_AUTH_BASE_URL);    need NEON_AUTH_BASE_URL "$AUTH"
JWKS=$(get NEON_AUTH_JWKS_URL);    need NEON_AUTH_JWKS_URL "$JWKS"
AKID=$(get AWS_ACCESS_KEY_ID);     need AWS_ACCESS_KEY_ID "$AKID"
ASEC=$(get AWS_SECRET_ACCESS_KEY); need AWS_SECRET_ACCESS_KEY "$ASEC"
REGION=$(get AWS_REGION); REGION=${REGION:-us-east-2}
ENDPOINT=$(get AWS_ENDPOINT_URL_S3)
ENDPOINT=${ENDPOINT:-https://br-round-shape-beq2n2ad.storage.c-9.us-east-2.aws.neon.tech}

secret_from_file_or_new() { # $1 = file name
  if [ -s "$1" ]; then tr -d ' \n' < "$1"; else openssl rand -hex 32; fi
}
SALT=$(secret_from_file_or_new IP_HASH_SALT)
MTOK=$(secret_from_file_or_new MEDIA_TOKEN_SECRET)
[ "$SALT" != "$MTOK" ] || { echo "IP_HASH_SALT and MEDIA_TOKEN_SECRET must differ."; exit 1; }

echo "Paste each value and press Enter. Typing is hidden. Leave blank to skip for now."
read -rsp "Turnstile SITE key: " TS_SITE; echo
read -rsp "Turnstile SECRET key: " TS_SECRET; echo
read -rsp "Resend API key (optional): " RESEND; echo
read -rp  "Email from address (optional, e.g. Corkfolk <hello@corkfolk.com>): " EMAIL_FROM

umask 077
{
  echo "DATABASE_URL=$DB"
  echo "NEON_AUTH_BASE_URL=$AUTH"
  echo "NEON_AUTH_URL=$AUTH"
  echo "NEON_AUTH_JWKS_URL=$JWKS"
  echo "VITE_NEON_AUTH_URL=$AUTH"
  echo "AWS_ENDPOINT_URL_S3=$ENDPOINT"
  echo "AWS_REGION=$REGION"
  echo "AWS_ACCESS_KEY_ID=$AKID"
  echo "AWS_SECRET_ACCESS_KEY=$ASEC"
  echo "STORAGE_BUCKET=corkfolk-media"
  echo "STORAGE_RAW_BUCKET=corkfolk-raw"
  echo "STORAGE_PUBLIC_BASE_URL=${ENDPOINT%/}/corkfolk-media"
  echo "IP_HASH_SALT=$SALT"
  echo "MEDIA_TOKEN_SECRET=$MTOK"
  echo "ALLOWED_ORIGIN=https://corkfolk.com"
  echo "PLATFORM_STORAGE_CAP_BYTES=5368709120"
  echo "PLATFORM_EGRESS_CAP_BYTES=5368709120"
  echo "PLATFORM_DB_CAP_BYTES=1073741824"
  [ -n "$TS_SITE" ]    && echo "TURNSTILE_SITE_KEY=$TS_SITE" && echo "VITE_TURNSTILE_SITE_KEY=$TS_SITE"
  [ -n "$TS_SECRET" ]  && echo "TURNSTILE_SECRET_KEY=$TS_SECRET"
  [ -n "$RESEND" ]     && echo "RESEND_API_KEY=$RESEND"
  [ -n "$EMAIL_FROM" ] && echo "EMAIL_FROM=$EMAIL_FROM"
  true
} > "$OUT"

rm -f IP_HASH_SALT MEDIA_TOKEN_SECRET
echo "Wrote $OUT with $(grep -c = "$OUT") variables (values not shown). Loose secret files removed."
echo "Import it in Netlify, then delete it: rm $OUT"
