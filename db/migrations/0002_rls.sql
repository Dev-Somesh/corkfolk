-- Corkfolk Anti-Enumeration & Multi-Tenant RLS Policies (0002_rls.sql)
-- Server functions set `SET LOCAL app.current_user_id = '<user_id>'` for authenticated requests.
-- Direct anonymous reads are strictly restricted to `visibility = 'public'` + `status = 'active'` boards.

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

-- Accounts: self read/update only (super-admin uses server connection)
CREATE POLICY accounts_self_select ON public.accounts
  FOR SELECT USING (user_id = public.corkfolk_current_user());

-- Boards: public + active readable by anyone; unlisted/private NEVER directly queryable without membership
CREATE POLICY boards_public_select ON public.boards
  FOR SELECT USING (
    (visibility = 'public' AND status = 'active')
    OR public.is_board_member(id)
  );

-- Board roles
CREATE POLICY board_roles_select ON public.board_roles
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.boards b
      WHERE b.id = board_id
        AND ((b.visibility = 'public' AND b.status = 'active') OR public.is_board_member(b.id))
    )
  );

-- Board members: visible to members of the same board only
CREATE POLICY board_members_select ON public.board_members
  FOR SELECT USING (public.is_board_member(board_id));

-- Stories: published on public+active board OR board member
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

-- Story media: ready media linked to a published story on public+active board OR board member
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

-- Invite links, consent records, and audit logs: strictly board members only (zero anon access)
CREATE POLICY invite_links_member_select ON public.invite_links
  FOR SELECT USING (public.is_board_member(board_id));

CREATE POLICY consent_records_member_select ON public.consent_records
  FOR SELECT USING (public.is_board_member(board_id));

CREATE POLICY audit_log_member_select ON public.audit_log
  FOR SELECT USING (public.is_board_member(board_id));
