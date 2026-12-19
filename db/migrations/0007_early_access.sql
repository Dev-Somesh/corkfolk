-- Corkfolk Early Access Signups (0007_early_access.sql)
-- Stores early-access waitlist/onboarding requests submitted via POST /api/early-access.
-- RLS is enabled and forced with zero policies so non-owner roles (corkfolk_app) cannot read
-- or enumerate signups; early-access.ts writes via withServiceContext().

CREATE TABLE IF NOT EXISTS public.early_access_signups (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  email      text        NOT NULL CHECK (char_length(email) BETWEEN 3 AND 254),
  name       text        CHECK (name IS NULL OR char_length(name) <= 120),
  audience   text        NOT NULL CHECK (char_length(audience) BETWEEN 1 AND 120),
  roles      text        CHECK (roles IS NULL OR char_length(roles) <= 240),
  size       text        CHECK (size IS NULL OR char_length(size) <= 80),
  timing     text        CHECK (timing IS NULL OR char_length(timing) <= 80),
  idea       text        CHECK (idea IS NULL OR char_length(idea) <= 2000),
  ip_hash    text,
  user_agent text        CHECK (user_agent IS NULL OR char_length(user_agent) <= 512),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_early_access_email_lower
  ON public.early_access_signups (lower(email));

CREATE INDEX IF NOT EXISTS idx_early_access_created_at
  ON public.early_access_signups (created_at DESC);

ALTER TABLE public.early_access_signups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.early_access_signups FORCE ROW LEVEL SECURITY;

-- Zero policies = default-deny for non-owner app roles (service role only).
DROP POLICY IF EXISTS early_access_signups_deny_app ON public.early_access_signups;

DO $$
BEGIN
  REVOKE ALL ON TABLE public.early_access_signups FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'corkfolk_app') THEN
    REVOKE ALL ON TABLE public.early_access_signups FROM corkfolk_app;
  END IF;
END
$$;
