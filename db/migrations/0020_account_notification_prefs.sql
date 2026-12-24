-- Corkfolk: per-person email preferences (0020_account_notification_prefs.sql)
-- One row per account. A missing row means the defaults (every optional email on).
-- Each person can only see and change their own row. Takedown notices, invites and
-- sign-in codes are not optional and are never read from this table.
-- Safe to re-run.

CREATE TABLE IF NOT EXISTS public.account_notification_prefs (
  user_id text PRIMARY KEY REFERENCES public.accounts(user_id) ON DELETE CASCADE,
  -- New story waiting for review on a board you manage.
  story_review boolean NOT NULL DEFAULT true,
  -- Your own story was published, sent back for changes, or declined.
  story_updates boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.account_notification_prefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_notification_prefs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS account_notification_prefs_self_select ON public.account_notification_prefs;
CREATE POLICY account_notification_prefs_self_select ON public.account_notification_prefs
  FOR SELECT USING (user_id = public.corkfolk_current_user());

DROP POLICY IF EXISTS account_notification_prefs_self_insert ON public.account_notification_prefs;
CREATE POLICY account_notification_prefs_self_insert ON public.account_notification_prefs
  FOR INSERT WITH CHECK (user_id = public.corkfolk_current_user());

DROP POLICY IF EXISTS account_notification_prefs_self_update ON public.account_notification_prefs;
CREATE POLICY account_notification_prefs_self_update ON public.account_notification_prefs
  FOR UPDATE USING (user_id = public.corkfolk_current_user())
  WITH CHECK (user_id = public.corkfolk_current_user());

DROP POLICY IF EXISTS account_notification_prefs_self_delete ON public.account_notification_prefs;
CREATE POLICY account_notification_prefs_self_delete ON public.account_notification_prefs
  FOR DELETE USING (user_id = public.corkfolk_current_user());

DO $$
BEGIN
  REVOKE ALL ON TABLE public.account_notification_prefs FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'corkfolk_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.account_notification_prefs TO corkfolk_app;
  END IF;
END
$$;
