-- Corkfolk B6: Early access invite tracking (0013_early_access_invite.sql)
-- Tracks when a Super Admin sends an early access invite from the Super Admin panel.

ALTER TABLE public.early_access_signups
  ADD COLUMN IF NOT EXISTS invited_at timestamptz,
  ADD COLUMN IF NOT EXISTS invited_by text;
