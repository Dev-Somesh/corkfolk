-- Corkfolk: Super Admin notification preferences (0017_superadmin_notification_prefs.sql)
-- One row per Super Admin. Missing row = defaults (all alerts on).
-- Only Super Admin endpoints (service context) read or write this table.

CREATE TABLE IF NOT EXISTS public.superadmin_notification_prefs (
  user_id text PRIMARY KEY,
  takedown_requests boolean NOT NULL DEFAULT true,
  early_access_signups boolean NOT NULL DEFAULT true,
  capacity_alerts boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.superadmin_notification_prefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.superadmin_notification_prefs FORCE ROW LEVEL SECURITY;

-- Zero policies = default-deny for non-owner app roles (service role only).
DO $$
BEGIN
  REVOKE ALL ON TABLE public.superadmin_notification_prefs FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'corkfolk_app') THEN
    REVOKE ALL ON TABLE public.superadmin_notification_prefs FROM corkfolk_app;
  END IF;
END
$$;
