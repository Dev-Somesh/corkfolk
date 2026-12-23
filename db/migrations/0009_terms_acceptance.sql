-- Corkfolk Terms & Privacy Version Acceptance (0009_terms_acceptance.sql)
-- Implements G4: track accepted Terms & Privacy versions and timestamp per account.

ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS terms_version text,
  ADD COLUMN IF NOT EXISTS privacy_version text,
  ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz;
