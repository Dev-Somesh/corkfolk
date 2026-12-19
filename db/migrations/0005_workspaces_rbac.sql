-- Corkfolk Workspaces, 5-Role RBAC, Per-Board Grants, Staff Table & RLS (0005_workspaces_rbac.sql)
-- Implements C1 from docs/RBAC-AND-PLANS.md:
--   - workspaces, workspace_members (owner|admin|editor|contributor|viewer), board_grants, staff_users
--   - Single-owner-per-workspace DB constraint + constraint trigger (ownership transferred, never empty)
--   - Personal workspace backfill from accounts + boards.workspace_id linkage
--   - has_workspace_role() & has_board_role() RLS helpers with ENABLE + FORCE ROW LEVEL SECURITY

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'workspace_role' AND typnamespace = 'public'::regnamespace) THEN
    CREATE TYPE public.workspace_role AS ENUM ('owner', 'admin', 'editor', 'contributor', 'viewer');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'workspace_status' AND typnamespace = 'public'::regnamespace) THEN
    CREATE TYPE public.workspace_status AS ENUM ('active', 'read_only', 'suspended');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'staff_role' AND typnamespace = 'public'::regnamespace) THEN
    CREATE TYPE public.staff_role AS ENUM ('super_admin', 'support');
  END IF;
END
$$;

-- 1. Workspaces
CREATE TABLE IF NOT EXISTS public.workspaces (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  slug          text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$'),
  owner_user_id text NOT NULL REFERENCES public.accounts(user_id) ON DELETE CASCADE,
  plan_key      text NOT NULL DEFAULT 'free',
  status        public.workspace_status NOT NULL DEFAULT 'active',
  is_personal   boolean NOT NULL DEFAULT false,
  grace_until   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_workspaces_owner ON public.workspaces(owner_user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_workspaces_personal_owner
  ON public.workspaces(owner_user_id)
  WHERE is_personal = true;

DROP TRIGGER IF EXISTS trg_workspaces_updated_at ON public.workspaces;
CREATE TRIGGER trg_workspaces_updated_at
  BEFORE UPDATE ON public.workspaces
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 2. Workspace members (5-role hierarchy)
CREATE TABLE IF NOT EXISTS public.workspace_members (
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id      text NOT NULL REFERENCES public.accounts(user_id) ON DELETE CASCADE,
  role         public.workspace_role NOT NULL DEFAULT 'viewer',
  invited_by   text REFERENCES public.accounts(user_id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_workspace_members_user ON public.workspace_members(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_members_single_owner
  ON public.workspace_members(workspace_id)
  WHERE role = 'owner';

DROP TRIGGER IF EXISTS trg_workspace_members_updated_at ON public.workspace_members;
CREATE TRIGGER trg_workspace_members_updated_at
  BEFORE UPDATE ON public.workspace_members
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Enforce that every live workspace always retains an owner (ownership is transferred, never left empty)
CREATE OR REPLACE FUNCTION public.prevent_removing_last_workspace_owner()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_ws_exists      boolean;
  v_account_exists boolean;
  v_owner_count    integer;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.role = 'owner' AND NEW.role = 'owner' AND OLD.workspace_id = NEW.workspace_id THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF OLD.role <> 'owner' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.workspaces WHERE id = OLD.workspace_id FOR UPDATE
  ) INTO v_ws_exists;
  IF NOT v_ws_exists THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  -- Allow cascade cleanup when the owner's account row itself is deleted
  SELECT EXISTS (
    SELECT 1 FROM public.accounts WHERE user_id = OLD.user_id
  ) INTO v_account_exists;
  IF NOT v_account_exists THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  SELECT count(*) INTO v_owner_count
  FROM public.workspace_members
  WHERE workspace_id = OLD.workspace_id AND role = 'owner';

  IF v_owner_count = 0 THEN
    RAISE EXCEPTION 'Cannot remove or demote the last owner of workspace %', OLD.workspace_id
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_workspace_members_require_owner ON public.workspace_members;
CREATE CONSTRAINT TRIGGER trg_workspace_members_require_owner
  AFTER DELETE OR UPDATE OF role, workspace_id ON public.workspace_members
  DEFERRABLE INITIALLY IMMEDIATE
  FOR EACH ROW EXECUTE FUNCTION public.prevent_removing_last_workspace_owner();

-- Safe ownership transfer helper
CREATE OR REPLACE FUNCTION public.transfer_workspace_ownership(
  p_workspace_id uuid,
  p_new_owner_id text
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_old_owner_id text;
BEGIN
  IF p_new_owner_id IS NULL OR trim(p_new_owner_id) = '' THEN
    RAISE EXCEPTION 'New owner user_id is required' USING ERRCODE = 'check_violation';
  END IF;

  SELECT owner_user_id INTO v_old_owner_id
  FROM public.workspaces
  WHERE id = p_workspace_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Workspace % not found', p_workspace_id USING ERRCODE = 'no_data_found';
  END IF;

  IF v_old_owner_id = p_new_owner_id THEN
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.accounts WHERE user_id = p_new_owner_id) THEN
    RAISE EXCEPTION 'Target account % does not exist', p_new_owner_id USING ERRCODE = 'foreign_key_violation';
  END IF;

  SET CONSTRAINTS trg_workspace_members_require_owner DEFERRED;

  UPDATE public.workspace_members
  SET role = 'admin'
  WHERE workspace_id = p_workspace_id AND role = 'owner';

  INSERT INTO public.workspace_members (workspace_id, user_id, role, invited_by)
  VALUES (p_workspace_id, p_new_owner_id, 'owner', v_old_owner_id)
  ON CONFLICT (workspace_id, user_id) DO UPDATE
    SET role = 'owner';

  UPDATE public.workspaces
  SET owner_user_id = p_new_owner_id
  WHERE id = p_workspace_id;
END;
$$;

-- 3. Per-board grants (raises a user's role on one board only; never above admin)
CREATE TABLE IF NOT EXISTS public.board_grants (
  board_id   uuid NOT NULL REFERENCES public.boards(id) ON DELETE CASCADE,
  user_id    text NOT NULL REFERENCES public.accounts(user_id) ON DELETE CASCADE,
  role       public.workspace_role NOT NULL CHECK (role <> 'owner'),
  granted_by text REFERENCES public.accounts(user_id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (board_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_board_grants_user ON public.board_grants(user_id);

DROP TRIGGER IF EXISTS trg_board_grants_updated_at ON public.board_grants;
CREATE TRIGGER trg_board_grants_updated_at
  BEFORE UPDATE ON public.board_grants
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. Platform staff table (keyed by auth sub / user_id, never by email)
CREATE TABLE IF NOT EXISTS public.staff_users (
  user_id    text PRIMARY KEY,
  role       public.staff_role NOT NULL,
  granted_by text,
  expires_at timestamptz,
  notes      text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_staff_users_updated_at ON public.staff_users;
CREATE TRIGGER trg_staff_users_updated_at
  BEFORE UPDATE ON public.staff_users
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 5. Link boards to workspaces & backfill personal workspaces from accounts
ALTER TABLE public.boards
  ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES public.workspaces(id) ON DELETE CASCADE;

INSERT INTO public.workspaces (name, slug, owner_user_id, plan_key, status, is_personal)
SELECT
  left(
    COALESCE(
      NULLIF(trim(a.company_name), ''),
      NULLIF(trim(a.display_name), ''),
      NULLIF(split_part(a.email, '@', 1), ''),
      'Personal'
    ) || '''s workspace',
    120
  ),
  'ws-' || substr(md5(a.user_id), 1, 16),
  a.user_id,
  CASE a.plan_tier
    WHEN 'pro' THEN 'plus'
    WHEN 'custom' THEN 'org'
    ELSE 'free'
  END,
  CASE a.status
    WHEN 'banned' THEN 'suspended'::public.workspace_status
    WHEN 'suspended' THEN 'suspended'::public.workspace_status
    ELSE 'active'::public.workspace_status
  END,
  true
FROM public.accounts a
ON CONFLICT (owner_user_id) WHERE is_personal = true DO NOTHING;

INSERT INTO public.workspace_members (workspace_id, user_id, role, invited_by)
SELECT w.id, w.owner_user_id, 'owner'::public.workspace_role, w.owner_user_id
FROM public.workspaces w
WHERE w.is_personal = true
ON CONFLICT (workspace_id, user_id) DO NOTHING;

UPDATE public.boards b
SET workspace_id = w.id
FROM public.workspaces w
WHERE w.owner_user_id = b.created_by
  AND w.is_personal = true
  AND b.workspace_id IS NULL;

-- Preserve existing non-owner board_members as per-board grants without widening workspace access
INSERT INTO public.board_grants (board_id, user_id, role, granted_by)
SELECT
  bm.board_id,
  bm.user_id,
  CASE bm.role
    WHEN 'owner' THEN 'admin'::public.workspace_role
    ELSE 'editor'::public.workspace_role
  END,
  bm.invited_by
FROM public.board_members bm
JOIN public.boards b ON b.id = bm.board_id
WHERE bm.user_id <> b.created_by
ON CONFLICT (board_id, user_id) DO NOTHING;

ALTER TABLE public.boards
  ALTER COLUMN workspace_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_boards_workspace ON public.boards(workspace_id);

-- Auto-create personal workspace on new account sign-up and default boards.workspace_id on insert
CREATE OR REPLACE FUNCTION public.ensure_personal_workspace_for_account()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_ws_id uuid;
  v_name  text;
  v_slug  text;
  v_plan  text;
BEGIN
  v_name := left(
    COALESCE(
      NULLIF(trim(NEW.company_name), ''),
      NULLIF(trim(NEW.display_name), ''),
      NULLIF(split_part(NEW.email, '@', 1), ''),
      'Personal'
    ) || '''s workspace',
    120
  );
  v_slug := 'ws-' || substr(md5(NEW.user_id), 1, 16);
  v_plan := CASE NEW.plan_tier
    WHEN 'pro' THEN 'plus'
    WHEN 'custom' THEN 'org'
    ELSE 'free'
  END;

  INSERT INTO public.workspaces (name, slug, owner_user_id, plan_key, status, is_personal)
  VALUES (v_name, v_slug, NEW.user_id, v_plan, 'active', true)
  ON CONFLICT (owner_user_id) WHERE is_personal = true DO UPDATE
    SET owner_user_id = EXCLUDED.owner_user_id
  RETURNING id INTO v_ws_id;

  INSERT INTO public.workspace_members (workspace_id, user_id, role, invited_by)
  VALUES (v_ws_id, NEW.user_id, 'owner', NEW.user_id)
  ON CONFLICT (workspace_id, user_id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_accounts_personal_workspace ON public.accounts;
CREATE TRIGGER trg_accounts_personal_workspace
  AFTER INSERT ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.ensure_personal_workspace_for_account();

CREATE OR REPLACE FUNCTION public.assign_board_workspace_before_insert()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_ws_id uuid;
BEGIN
  IF NEW.workspace_id IS NOT NULL THEN
    RETURN NEW;
  END IF;

  SELECT id INTO v_ws_id
  FROM public.workspaces
  WHERE owner_user_id = NEW.created_by AND is_personal = true
  LIMIT 1;

  IF v_ws_id IS NULL THEN
    SELECT id INTO v_ws_id
    FROM public.workspaces
    WHERE owner_user_id = NEW.created_by
    ORDER BY created_at ASC
    LIMIT 1;
  END IF;

  IF v_ws_id IS NULL THEN
    INSERT INTO public.workspaces (name, slug, owner_user_id, plan_key, status, is_personal)
    VALUES (
      'Personal workspace',
      'ws-' || substr(md5(NEW.created_by), 1, 16),
      NEW.created_by,
      'free',
      'active',
      true
    )
    ON CONFLICT (owner_user_id) WHERE is_personal = true DO UPDATE
      SET owner_user_id = EXCLUDED.owner_user_id
    RETURNING id INTO v_ws_id;

    INSERT INTO public.workspace_members (workspace_id, user_id, role, invited_by)
    VALUES (v_ws_id, NEW.created_by, 'owner', NEW.created_by)
    ON CONFLICT (workspace_id, user_id) DO NOTHING;
  END IF;

  NEW.workspace_id := v_ws_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_boards_assign_workspace ON public.boards;
CREATE TRIGGER trg_boards_assign_workspace
  BEFORE INSERT ON public.boards
  FOR EACH ROW EXECUTE FUNCTION public.assign_board_workspace_before_insert();

-- 6. Role hierarchy & RLS helpers
CREATE OR REPLACE FUNCTION public.workspace_role_rank(p_role public.workspace_role)
RETURNS integer
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_role
    WHEN 'owner'       THEN 5
    WHEN 'admin'       THEN 4
    WHEN 'editor'      THEN 3
    WHEN 'contributor' THEN 2
    WHEN 'viewer'      THEN 1
    ELSE 0
  END;
$$;

CREATE OR REPLACE FUNCTION public.has_workspace_role(
  p_workspace_id uuid,
  p_min_role public.workspace_role DEFAULT 'viewer'
)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.corkfolk_current_user() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.workspace_members wm
      WHERE wm.workspace_id = p_workspace_id
        AND wm.user_id = public.corkfolk_current_user()
        AND public.workspace_role_rank(wm.role) >= public.workspace_role_rank(p_min_role)
    );
$$;

CREATE OR REPLACE FUNCTION public.has_board_role(
  p_board_id uuid,
  p_min_role public.workspace_role DEFAULT 'viewer'
)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.corkfolk_current_user() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.boards b
      WHERE b.id = p_board_id
        AND (
          public.has_workspace_role(b.workspace_id, p_min_role)
          OR EXISTS (
            SELECT 1
            FROM public.board_grants bg
            WHERE bg.board_id = b.id
              AND bg.user_id = public.corkfolk_current_user()
              AND public.workspace_role_rank(bg.role) >= public.workspace_role_rank(p_min_role)
          )
          OR EXISTS (
            SELECT 1
            FROM public.board_members bm
            WHERE bm.board_id = b.id
              AND bm.user_id = public.corkfolk_current_user()
              AND public.workspace_role_rank(
                CASE bm.role
                  WHEN 'owner' THEN 'owner'::public.workspace_role
                  ELSE 'editor'::public.workspace_role
                END
              ) >= public.workspace_role_rank(p_min_role)
          )
        )
    );
$$;

CREATE OR REPLACE FUNCTION public.get_my_staff_role()
RETURNS public.staff_role
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT su.role
  FROM public.staff_users su
  WHERE su.user_id = public.corkfolk_current_user()
    AND (su.expires_at IS NULL OR su.expires_at > now())
  LIMIT 1;
$$;

-- Keep legacy is_board_member aligned with workspace roles + board grants + board_members
CREATE OR REPLACE FUNCTION public.is_board_member(
  p_board_id uuid,
  p_roles public.member_role[] DEFAULT ARRAY['owner', 'editor']::public.member_role[]
)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.corkfolk_current_user() IS NOT NULL
    AND (
      ('owner'::public.member_role = ANY(p_roles) AND public.has_board_role(p_board_id, 'admin'::public.workspace_role))
      OR ('editor'::public.member_role = ANY(p_roles) AND public.has_board_role(p_board_id, 'editor'::public.workspace_role))
    );
$$;

-- 7. Enable & FORCE ROW LEVEL SECURITY on all new tables and update board-scoped policies
ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.board_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_users ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.workspaces FORCE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_members FORCE ROW LEVEL SECURITY;
ALTER TABLE public.board_grants FORCE ROW LEVEL SECURITY;
ALTER TABLE public.staff_users FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'corkfolk_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.workspaces, public.workspace_members, public.board_grants TO corkfolk_app;
    REVOKE ALL ON TABLE public.staff_users FROM PUBLIC;
    REVOKE ALL ON TABLE public.staff_users FROM corkfolk_app;
    GRANT EXECUTE ON FUNCTION public.workspace_role_rank(public.workspace_role) TO corkfolk_app;
    GRANT EXECUTE ON FUNCTION public.has_workspace_role(uuid, public.workspace_role) TO corkfolk_app;
    GRANT EXECUTE ON FUNCTION public.has_board_role(uuid, public.workspace_role) TO corkfolk_app;
    GRANT EXECUTE ON FUNCTION public.get_my_staff_role() TO corkfolk_app;
  END IF;
END
$$;

-- Workspaces policies
DROP POLICY IF EXISTS workspaces_select ON public.workspaces;
CREATE POLICY workspaces_select ON public.workspaces
  FOR SELECT USING (
    public.has_workspace_role(id, 'viewer'::public.workspace_role)
    OR owner_user_id = public.corkfolk_current_user()
  );

DROP POLICY IF EXISTS workspaces_insert ON public.workspaces;
CREATE POLICY workspaces_insert ON public.workspaces
  FOR INSERT WITH CHECK (
    public.corkfolk_current_user() IS NOT NULL
    AND owner_user_id = public.corkfolk_current_user()
  );

DROP POLICY IF EXISTS workspaces_update ON public.workspaces;
CREATE POLICY workspaces_update ON public.workspaces
  FOR UPDATE USING (public.has_workspace_role(id, 'admin'::public.workspace_role))
  WITH CHECK (public.has_workspace_role(id, 'admin'::public.workspace_role));

DROP POLICY IF EXISTS workspaces_delete ON public.workspaces;
CREATE POLICY workspaces_delete ON public.workspaces
  FOR DELETE USING (public.has_workspace_role(id, 'owner'::public.workspace_role));

-- Workspace members policies (admins cannot create/promote/modify/remove owners or other admins; nobody raises own role)
DROP POLICY IF EXISTS workspace_members_select ON public.workspace_members;
CREATE POLICY workspace_members_select ON public.workspace_members
  FOR SELECT USING (public.has_workspace_role(workspace_id, 'viewer'::public.workspace_role));

DROP POLICY IF EXISTS workspace_members_insert ON public.workspace_members;
CREATE POLICY workspace_members_insert ON public.workspace_members
  FOR INSERT WITH CHECK (
    public.has_workspace_role(workspace_id, 'owner'::public.workspace_role)
    OR (
      public.has_workspace_role(workspace_id, 'admin'::public.workspace_role)
      AND role IN ('editor', 'contributor', 'viewer')
    )
    OR (
      -- Initial workspace owner bootstrap when creating a new workspace
      role = 'owner'
      AND user_id = public.corkfolk_current_user()
      AND EXISTS (
        SELECT 1 FROM public.workspaces w
        WHERE w.id = workspace_id AND w.owner_user_id = public.corkfolk_current_user()
      )
    )
  );

DROP POLICY IF EXISTS workspace_members_update ON public.workspace_members;
CREATE POLICY workspace_members_update ON public.workspace_members
  FOR UPDATE USING (
    public.has_workspace_role(workspace_id, 'owner'::public.workspace_role)
    OR (
      public.has_workspace_role(workspace_id, 'admin'::public.workspace_role)
      AND role IN ('editor', 'contributor', 'viewer')
      AND user_id <> public.corkfolk_current_user()
    )
  )
  WITH CHECK (
    public.has_workspace_role(workspace_id, 'owner'::public.workspace_role)
    OR (
      public.has_workspace_role(workspace_id, 'admin'::public.workspace_role)
      AND role IN ('editor', 'contributor', 'viewer')
      AND user_id <> public.corkfolk_current_user()
    )
  );

DROP POLICY IF EXISTS workspace_members_delete ON public.workspace_members;
CREATE POLICY workspace_members_delete ON public.workspace_members
  FOR DELETE USING (
    public.has_workspace_role(workspace_id, 'owner'::public.workspace_role)
    OR (
      public.has_workspace_role(workspace_id, 'admin'::public.workspace_role)
      AND role IN ('editor', 'contributor', 'viewer')
    )
  );

-- Board grants policies
DROP POLICY IF EXISTS board_grants_select ON public.board_grants;
CREATE POLICY board_grants_select ON public.board_grants
  FOR SELECT USING (
    user_id = public.corkfolk_current_user()
    OR EXISTS (
      SELECT 1 FROM public.boards b
      WHERE b.id = board_id
        AND public.has_workspace_role(b.workspace_id, 'admin'::public.workspace_role)
    )
  );

DROP POLICY IF EXISTS board_grants_write ON public.board_grants;
CREATE POLICY board_grants_write ON public.board_grants
  FOR ALL USING (
    user_id <> public.corkfolk_current_user()
    AND EXISTS (
      SELECT 1 FROM public.boards b
      WHERE b.id = board_id
        AND public.has_workspace_role(b.workspace_id, 'admin'::public.workspace_role)
    )
  )
  WITH CHECK (
    role <> 'owner'
    AND user_id <> public.corkfolk_current_user()
    AND EXISTS (
      SELECT 1 FROM public.boards b
      WHERE b.id = board_id
        AND public.has_workspace_role(b.workspace_id, 'admin'::public.workspace_role)
    )
  );

-- staff_users: zero policies = default-deny for corkfolk_app (service role only)
DROP POLICY IF EXISTS staff_users_deny_app ON public.staff_users;

-- Update boards, board_roles, stories, story_media, invite_links, consent_records, audit_log policies
-- to enforce the 5-role workspace RBAC hierarchy via has_board_role / has_workspace_role
DROP POLICY IF EXISTS boards_public_select ON public.boards;
CREATE POLICY boards_public_select ON public.boards
  FOR SELECT USING (
    (visibility = 'public' AND status = 'active')
    OR public.has_board_role(id, 'viewer'::public.workspace_role)
  );

DROP POLICY IF EXISTS boards_auth_insert ON public.boards;
CREATE POLICY boards_auth_insert ON public.boards
  FOR INSERT WITH CHECK (
    public.corkfolk_current_user() IS NOT NULL
    AND created_by = public.corkfolk_current_user()
    AND (
      workspace_id IS NULL
      OR public.has_workspace_role(workspace_id, 'admin'::public.workspace_role)
    )
  );

DROP POLICY IF EXISTS boards_owner_update ON public.boards;
CREATE POLICY boards_owner_update ON public.boards
  FOR UPDATE USING (public.has_board_role(id, 'admin'::public.workspace_role))
  WITH CHECK (public.has_board_role(id, 'admin'::public.workspace_role));

DROP POLICY IF EXISTS boards_owner_delete ON public.boards;
CREATE POLICY boards_owner_delete ON public.boards
  FOR DELETE USING (public.has_board_role(id, 'admin'::public.workspace_role));

DROP POLICY IF EXISTS board_roles_select ON public.board_roles;
CREATE POLICY board_roles_select ON public.board_roles
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.boards b
      WHERE b.id = board_id
        AND (
          (b.visibility = 'public' AND b.status = 'active')
          OR public.has_board_role(b.id, 'viewer'::public.workspace_role)
        )
    )
  );

DROP POLICY IF EXISTS board_roles_owner_write ON public.board_roles;
CREATE POLICY board_roles_owner_write ON public.board_roles
  FOR ALL USING (
    public.has_board_role(board_id, 'admin'::public.workspace_role)
    OR EXISTS (
      SELECT 1 FROM public.boards b
      WHERE b.id = board_id AND b.created_by = public.corkfolk_current_user()
    )
  )
  WITH CHECK (
    public.has_board_role(board_id, 'admin'::public.workspace_role)
    OR EXISTS (
      SELECT 1 FROM public.boards b
      WHERE b.id = board_id AND b.created_by = public.corkfolk_current_user()
    )
  );

DROP POLICY IF EXISTS stories_select ON public.stories;
CREATE POLICY stories_select ON public.stories
  FOR SELECT USING (
    (
      status = 'published'
      AND (
        EXISTS (
          SELECT 1 FROM public.boards b
          WHERE b.id = board_id AND b.visibility = 'public' AND b.status = 'active'
        )
        OR public.has_board_role(board_id, 'viewer'::public.workspace_role)
      )
    )
    OR public.has_board_role(board_id, 'editor'::public.workspace_role)
    OR (
      created_by = public.corkfolk_current_user()
      AND public.has_board_role(board_id, 'contributor'::public.workspace_role)
    )
  );

DROP POLICY IF EXISTS stories_member_write ON public.stories;
DROP POLICY IF EXISTS stories_editor_write ON public.stories;
DROP POLICY IF EXISTS stories_contributor_insert ON public.stories;

CREATE POLICY stories_contributor_insert ON public.stories
  FOR INSERT WITH CHECK (
    public.has_board_role(board_id, 'editor'::public.workspace_role)
    OR (
      public.has_board_role(board_id, 'contributor'::public.workspace_role)
      AND status = 'pending_review'
      AND created_by = public.corkfolk_current_user()
    )
  );

CREATE POLICY stories_editor_write ON public.stories
  FOR UPDATE USING (public.has_board_role(board_id, 'editor'::public.workspace_role))
  WITH CHECK (public.has_board_role(board_id, 'editor'::public.workspace_role));

DROP POLICY IF EXISTS stories_editor_delete ON public.stories;
CREATE POLICY stories_editor_delete ON public.stories
  FOR DELETE USING (public.has_board_role(board_id, 'editor'::public.workspace_role));

DROP POLICY IF EXISTS story_media_select ON public.story_media;
CREATE POLICY story_media_select ON public.story_media
  FOR SELECT USING (
    (
      status = 'ready'
      AND EXISTS (
        SELECT 1 FROM public.stories s
        JOIN public.boards b ON b.id = s.board_id
        WHERE s.media_id = story_media.id
          AND s.status = 'published'
          AND (
            (b.visibility = 'public' AND b.status = 'active')
            OR public.has_board_role(b.id, 'viewer'::public.workspace_role)
          )
      )
    )
    OR public.has_board_role(board_id, 'editor'::public.workspace_role)
    OR (
      uploaded_by = public.corkfolk_current_user()
      AND public.has_board_role(board_id, 'contributor'::public.workspace_role)
    )
  );

DROP POLICY IF EXISTS story_media_member_write ON public.story_media;
CREATE POLICY story_media_member_write ON public.story_media
  FOR ALL USING (public.has_board_role(board_id, 'editor'::public.workspace_role))
  WITH CHECK (public.has_board_role(board_id, 'editor'::public.workspace_role));

DROP POLICY IF EXISTS invite_links_member_select ON public.invite_links;
CREATE POLICY invite_links_member_select ON public.invite_links
  FOR SELECT USING (public.has_board_role(board_id, 'editor'::public.workspace_role));

DROP POLICY IF EXISTS invite_links_member_write ON public.invite_links;
CREATE POLICY invite_links_member_write ON public.invite_links
  FOR ALL USING (public.has_board_role(board_id, 'editor'::public.workspace_role))
  WITH CHECK (public.has_board_role(board_id, 'editor'::public.workspace_role));

DROP POLICY IF EXISTS consent_records_member_select ON public.consent_records;
CREATE POLICY consent_records_member_select ON public.consent_records
  FOR SELECT USING (public.has_board_role(board_id, 'editor'::public.workspace_role));

DROP POLICY IF EXISTS consent_records_member_write ON public.consent_records;
CREATE POLICY consent_records_member_write ON public.consent_records
  FOR ALL USING (public.has_board_role(board_id, 'editor'::public.workspace_role))
  WITH CHECK (public.has_board_role(board_id, 'editor'::public.workspace_role));

DROP POLICY IF EXISTS audit_log_member_select ON public.audit_log;
CREATE POLICY audit_log_member_select ON public.audit_log
  FOR SELECT USING (public.has_board_role(board_id, 'editor'::public.workspace_role));

DROP POLICY IF EXISTS audit_log_member_insert ON public.audit_log;
CREATE POLICY audit_log_member_insert ON public.audit_log
  FOR INSERT WITH CHECK (public.has_board_role(board_id, 'editor'::public.workspace_role));
