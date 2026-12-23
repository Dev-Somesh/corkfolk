# Corkfolk Backups & Restore Runbook (G14)

## 1. Neon Postgres Point-in-Time Restore (PITR)

- **Project:** `corkfolk` (`muddy-frost-74593007`, `aws-us-east-2`, Postgres 18)
- **Production branch:** `production` (`br-round-shape-beq2n2ad`)
- **Dev branch:** `dev` (`br-long-rain-be51f7j0`)
- **Retention window:** `history_retention_seconds = 21600` (**6 hours** on the Neon Free plan; upgrading to Launch/Scale increases PITR up to 7–30 days).

### Restore Procedure (Branch-First, Zero-Risk)
1. **Identify target timestamp or LSN** within the 6-hour retention window (before the incident).
2. **Create a recovery branch** from `production` at that timestamp:
   - Neon Console: Branches → Create branch → Parent `production` → Time `YYYY-MM-DDTHH:MM:SSZ`
   - Or Neon CLI / MCP `create_branch` with `parent_id: "br-round-shape-beq2n2ad"` and `parent_timestamp`.
3. **Verify data on the recovery branch** using `run_sql` (check row counts, latest `stories`, `accounts`, `workspaces`, and `FORCE ROW LEVEL SECURITY` on `public` tables).
4. **Promote or replay:**
   - For full-DB rollback: update `DATABASE_URL` in Netlify Production env to the recovery branch's pooled connection string, or use Neon's **Restore** (`restore` / reset from branch) on `production`.
   - For targeted row recovery: export affected rows via `pg_dump --data-only` / `COPY` from the recovery branch and insert into `production`.
5. **Delete the temporary recovery branch** once verified.

### Drill Log
- **2026-12-23:** Created temporary branch `restore-drill-2026-12-23` (`br-cold-cloud-be5zsem3`) from `production` (`br-round-shape-beq2n2ad`, LSN `0/1E42368`), verified all 22 `public` tables present, and deleted the temporary drill branch.

---

## 2. Object Storage (`corkfolk-media` & `corkfolk-raw`)

- **Public processed assets:** `corkfolk-media` (`public/<boardId>/<mediaId>/display.webp`, `thumb.webp`)
- **Private raw uploads:** `corkfolk-raw` (`raw/<boardId>/<mediaId>`), deleted immediately after Sharp processing in `media-finalize.ts` or after 24 hours by `cleanup-media.ts`.
- **Backup & Restore:**
  1. Enable bucket versioning or periodic `rclone sync` / S3 replication from `corkfolk-media` to an off-account archival bucket (e.g. Cloudflare R2 with object lock/versioning).
  2. Never restore `story_media` rows pointing to deleted S3 keys without first restoring the `public/<boardId>/<mediaId>/*.webp` objects from the archival bucket.
  3. After restoring objects, run a verification query against `public.story_media WHERE status = 'ready'` and spot-check `display_url` / `thumb_url` HTTP 200 responses.
