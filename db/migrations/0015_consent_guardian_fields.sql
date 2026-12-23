-- Migration 0015: Store guardian details and per-person consent metadata in consent_records.

ALTER TABLE public.consent_records
  ADD COLUMN IF NOT EXISTS guardian_name text,
  ADD COLUMN IF NOT EXISTS guardian_relationship text,
  ADD COLUMN IF NOT EXISTS guardian_method text,
  ADD COLUMN IF NOT EXISTS people_named text,
  ADD COLUMN IF NOT EXISTS person_consent_status text NOT NULL DEFAULT 'yes',
  ADD COLUMN IF NOT EXISTS consent_method text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'consent_records_person_consent_status_check'
  ) THEN
    ALTER TABLE public.consent_records
      ADD CONSTRAINT consent_records_person_consent_status_check
      CHECK (person_consent_status IN ('yes', 'no', 'not_sure'));
  END IF;
END $$;
