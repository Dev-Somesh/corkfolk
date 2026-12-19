-- Corkfolk Anti-Enumeration & Multi-Tenant RLS Policies (0002_rls.sql)
-- Server functions set `SET LOCAL app.current_user_id = '<user_id>'` for authenticated requests.
-- Direct anonymous reads are strictly restricted to `visibility = 'public'` + `status = 'active'` boards.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'corkfolk_app') THEN
    CREATE ROLE corkfolk_app NOLOGIN NOINHERIT;
  END IF;
  EXECUTE format('GRANT corkfolk_app TO %I', current_user);
END
$$;

GRANT USAGE ON SCHEMA public TO corkfolk_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO corkfolk_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO corkfolk_app;

ALTER TABLE public.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.boards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.board_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.board_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invite_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.story_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consent_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_audit_log ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.accounts FORCE ROW LEVEL SECURITY;
ALTER TABLE public.boards FORCE ROW LEVEL SECURITY;
ALTER TABLE public.board_roles FORCE ROW LEVEL SECURITY;
ALTER TABLE public.board_members FORCE ROW LEVEL SECURITY;
ALTER TABLE public.invite_links FORCE ROW LEVEL SECURITY;
ALTER TABLE public.story_media FORCE ROW LEVEL SECURITY;
ALTER TABLE public.stories FORCE ROW LEVEL SECURITY;
ALTER TABLE public.consent_records FORCE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log FORCE ROW LEVEL SECURITY;
ALTER TABLE public.platform_alerts FORCE ROW LEVEL SECURITY;
ALTER TABLE public.platform_audit_log FORCE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.corkfolk_current_user()
RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.current_user_id', true), '');
$$;

CREATE OR REPLACE FUNCTION public.is_board_member(
  p_board_id uuid,
  p_roles public.member_role[] DEFAULT ARRAY['owner', 'editor']::public.member_role[]
)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.corkfolk_current_user() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.board_members
    WHERE board_id = p_board_id
      AND user_id = public.corkfolk_current_user()
      AND role = ANY(p_roles)
  );
$$;

-- Accounts: self read/insert/update only (super-admin uses table-owner service connection)
DROP POLICY IF EXISTS accounts_self_select ON public.accounts;
CREATE POLICY accounts_self_select ON public.accounts
  FOR SELECT USING (user_id = public.corkfolk_current_user());

DROP POLICY IF EXISTS accounts_self_insert ON public.accounts;
CREATE POLICY accounts_self_insert ON public.accounts
  FOR INSERT WITH CHECK (user_id = public.corkfolk_current_user());

DROP POLICY IF EXISTS accounts_self_update ON public.accounts;
CREATE POLICY accounts_self_update ON public.accounts
  FOR UPDATE USING (user_id = public.corkfolk_current_user())
  WITH CHECK (user_id = public.corkfolk_current_user());

-- Boards: public + active readable by anyone; unlisted/private NEVER directly queryable without membership
DROP POLICY IF EXISTS boards_public_select ON public.boards;
CREATE POLICY boards_public_select ON public.boards
  FOR SELECT USING (
    (visibility = 'public' AND status = 'active')
    OR public.is_board_member(id)
  );

DROP POLICY IF EXISTS boards_auth_insert ON public.boards;
CREATE POLICY boards_auth_insert ON public.boards
  FOR INSERT WITH CHECK (
    public.corkfolk_current_user() IS NOT NULL
    AND created_by = public.corkfolk_current_user()
  );

DROP POLICY IF EXISTS boards_owner_update ON public.boards;
CREATE POLICY boards_owner_update ON public.boards
  FOR UPDATE USING (public.is_board_member(id, ARRAY['owner']::public.member_role[]))
  WITH CHECK (public.is_board_member(id, ARRAY['owner']::public.member_role[]));

DROP POLICY IF EXISTS boards_owner_delete ON public.boards;
CREATE POLICY boards_owner_delete ON public.boards
  FOR DELETE USING (public.is_board_member(id, ARRAY['owner']::public.member_role[]));

-- Board roles
DROP POLICY IF EXISTS board_roles_select ON public.board_roles;
CREATE POLICY board_roles_select ON public.board_roles
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.boards b
      WHERE b.id = board_id
        AND ((b.visibility = 'public' AND b.status = 'active') OR public.is_board_member(b.id))
    )
  );

DROP POLICY IF EXISTS board_roles_owner_write ON public.board_roles;
CREATE POLICY board_roles_owner_write ON public.board_roles
  FOR ALL USING (
    public.is_board_member(board_id, ARRAY['owner']::public.member_role[])
    OR EXISTS (
      SELECT 1 FROM public.boards b
      WHERE b.id = board_id AND b.created_by = public.corkfolk_current_user()
    )
  )
  WITH CHECK (
    public.is_board_member(board_id, ARRAY['owner']::public.member_role[])
    OR EXISTS (
      SELECT 1 FROM public.boards b
      WHERE b.id = board_id AND b.created_by = public.corkfolk_current_user()
    )
  );

-- Board members: visible to members of the same board; managed by owners
DROP POLICY IF EXISTS board_members_select ON public.board_members;
CREATE POLICY board_members_select ON public.board_members
  FOR SELECT USING (public.is_board_member(board_id));

DROP POLICY IF EXISTS board_members_owner_write ON public.board_members;
CREATE POLICY board_members_owner_write ON public.board_members
  FOR ALL USING (
    public.is_board_member(board_id, ARRAY['owner']::public.member_role[])
    OR EXISTS (
      SELECT 1 FROM public.boards b
      WHERE b.id = board_id AND b.created_by = public.corkfolk_current_user()
    )
  )
  WITH CHECK (
    public.is_board_member(board_id, ARRAY['owner']::public.member_role[])
    OR EXISTS (
      SELECT 1 FROM public.boards b
      WHERE b.id = board_id AND b.created_by = public.corkfolk_current_user()
    )
  );

-- Stories: published on public+active board OR board member
DROP POLICY IF EXISTS stories_select ON public.stories;
CREATE POLICY stories_select ON public.stories
  FOR SELECT USING (
    (
      status = 'published'
      AND EXISTS (
        SELECT 1 FROM public.boards b
        WHERE b.id = board_id AND b.visibility = 'public' AND b.status = 'active'
      )
    )
    OR public.is_board_member(board_id)
  );

DROP POLICY IF EXISTS stories_member_write ON public.stories;
CREATE POLICY stories_member_write ON public.stories
  FOR ALL USING (public.is_board_member(board_id))
  WITH CHECK (public.is_board_member(board_id));

-- Story media: ready media linked to a published story on public+active board OR board member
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
          AND b.visibility = 'public'
          AND b.status = 'active'
      )
    )
    OR public.is_board_member(board_id)
  );

DROP POLICY IF EXISTS story_media_member_write ON public.story_media;
CREATE POLICY story_media_member_write ON public.story_media
  FOR ALL USING (public.is_board_member(board_id))
  WITH CHECK (public.is_board_member(board_id));

-- Invite links, consent records, and audit logs: strictly board members only (zero anon access)
DROP POLICY IF EXISTS invite_links_member_select ON public.invite_links;
CREATE POLICY invite_links_member_select ON public.invite_links
  FOR SELECT USING (public.is_board_member(board_id));

DROP POLICY IF EXISTS invite_links_member_write ON public.invite_links;
CREATE POLICY invite_links_member_write ON public.invite_links
  FOR ALL USING (public.is_board_member(board_id))
  WITH CHECK (public.is_board_member(board_id));

DROP POLICY IF EXISTS consent_records_member_select ON public.consent_records;
CREATE POLICY consent_records_member_select ON public.consent_records
  FOR SELECT USING (public.is_board_member(board_id));

DROP POLICY IF EXISTS consent_records_member_write ON public.consent_records;
CREATE POLICY consent_records_member_write ON public.consent_records
  FOR ALL USING (public.is_board_member(board_id))
  WITH CHECK (public.is_board_member(board_id));

DROP POLICY IF EXISTS audit_log_member_select ON public.audit_log;
CREATE POLICY audit_log_member_select ON public.audit_log
  FOR SELECT USING (public.is_board_member(board_id));

DROP POLICY IF EXISTS audit_log_member_insert ON public.audit_log;
CREATE POLICY audit_log_member_insert ON public.audit_log
  FOR INSERT WITH CHECK (public.is_board_member(board_id));

-- Platform alerts and audit log: zero policies = default-deny for non-owner app roles (service role only)
DROP POLICY IF EXISTS platform_alerts_deny_app ON public.platform_alerts;
DROP POLICY IF EXISTS platform_audit_log_deny_app ON public.platform_audit_log;
