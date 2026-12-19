-- Corkfolk Postgres-backed rate limiting (0004_rate_limits.sql)
-- Replaces per-isolate in-memory counters with atomic fixed-window buckets in Neon Postgres.
-- RLS is enabled and forced with zero policies so non-owner roles (corkfolk_app) cannot read
-- or reset rate-limit counters; server helpers access this table via withServiceContext().

CREATE TABLE IF NOT EXISTS public.rate_limits (
  bucket_key   text        PRIMARY KEY,
  window_start timestamptz NOT NULL DEFAULT now(),
  hits         integer     NOT NULL DEFAULT 1 CHECK (hits >= 1),
  expires_at   timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_expires_at
  ON public.rate_limits (expires_at);

ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limits FORCE ROW LEVEL SECURITY;

-- Zero policies = default-deny for non-owner app roles (service role only).
DROP POLICY IF EXISTS rate_limits_deny_app ON public.rate_limits;

DO $$
BEGIN
  REVOKE ALL ON TABLE public.rate_limits FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'corkfolk_app') THEN
    REVOKE ALL ON TABLE public.rate_limits FROM corkfolk_app;
  END IF;
END
$$;
