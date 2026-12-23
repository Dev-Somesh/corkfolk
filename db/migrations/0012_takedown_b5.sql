-- Corkfolk B5: Takedown workflow extensions (0012_takedown_b5.sql)
-- Adds about_person, story_link, owner_decision, resolution_note, resolved_role, and due_at (48h target).

ALTER TABLE public.takedown_requests
  ADD COLUMN IF NOT EXISTS about_person text,
  ADD COLUMN IF NOT EXISTS story_link text,
  ADD COLUMN IF NOT EXISTS owner_decision text CHECK (owner_decision IS NULL OR owner_decision IN ('hidden', 'kept', 'replied', 'removed')),
  ADD COLUMN IF NOT EXISTS resolution_note text CHECK (resolution_note IS NULL OR char_length(resolution_note) <= 2000),
  ADD COLUMN IF NOT EXISTS resolved_role text CHECK (resolved_role IS NULL OR resolved_role IN ('owner', 'editor', 'admin', 'superadmin')),
  ADD COLUMN IF NOT EXISTS due_at timestamptz;

UPDATE public.takedown_requests
SET due_at = created_at + interval '48 hours'
WHERE due_at IS NULL;

ALTER TABLE public.takedown_requests
  ALTER COLUMN due_at SET DEFAULT (now() + interval '48 hours');
