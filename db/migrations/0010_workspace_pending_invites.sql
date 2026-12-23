-- Corkfolk Pending Workspace Invites for users without an account (0007_workspace_pending_invites.sql)
-- Implements G2: invite token (SHA-256 hashed), expiry, resend, and acceptance.

CREATE TABLE IF NOT EXISTS public.workspace_pending_invites (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  email         text NOT NULL CHECK (char_length(email) BETWEEN 3 AND 254),
  role          public.workspace_role NOT NULL DEFAULT 'editor',
  token_hash    text NOT NULL UNIQUE,
  invited_by    text NOT NULL REFERENCES public.accounts(user_id) ON DELETE CASCADE,
  expires_at    timestamptz NOT NULL,
  accepted_at   timestamptz,
  accepted_by   text REFERENCES public.accounts(user_id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_workspace_pending_invites_ws
  ON public.workspace_pending_invites(workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_workspace_pending_invites_email
  ON public.workspace_pending_invites(lower(email))
  WHERE accepted_at IS NULL;

ALTER TABLE public.workspace_pending_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_pending_invites FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS workspace_pending_invites_manage ON public.workspace_pending_invites;
CREATE POLICY workspace_pending_invites_manage ON public.workspace_pending_invites
  FOR ALL
  TO corkfolk_app
  USING (
    public.has_workspace_role(
      workspace_id,
      ARRAY['owner', 'admin']::public.workspace_role[]
    )
  )
  WITH CHECK (
    public.has_workspace_role(
      workspace_id,
      ARRAY['owner', 'admin']::public.workspace_role[]
    )
  );
