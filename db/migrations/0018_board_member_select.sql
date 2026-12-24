-- Migration 0018: Let the people who belong to a board read it, including right after
-- creating it (INSERT ... RETURNING).
--
-- Why: boards_public_select (0005) checks has_board_role(id, 'viewer'), which looks the
-- board up again by id. Inside the INSERT statement that creates the board, that lookup
-- can't see the new row yet, so RETURNING on an unlisted or private board failed with
-- "new row violates row-level security policy".
--
-- Fix: a second SELECT policy that checks the row's own columns (created_by,
-- workspace_id) plus board grants and board_members, without re-reading boards.
-- Policies are OR-ed, so public visibility (boards_public_select) is unchanged and
-- nothing becomes visible to people with no tie to the board. Idempotent.

CREATE OR REPLACE FUNCTION public.can_view_board_row(
  p_board_id uuid,
  p_workspace_id uuid,
  p_created_by text
)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.corkfolk_current_user() IS NOT NULL
    AND (
      p_created_by = public.corkfolk_current_user()
      OR (
        p_workspace_id IS NOT NULL
        AND public.has_workspace_role(p_workspace_id, 'viewer'::public.workspace_role)
      )
      OR EXISTS (
        SELECT 1 FROM public.board_grants bg
        WHERE bg.board_id = p_board_id
          AND bg.user_id = public.corkfolk_current_user()
      )
      OR EXISTS (
        SELECT 1 FROM public.board_members bm
        WHERE bm.board_id = p_board_id
          AND bm.user_id = public.corkfolk_current_user()
      )
    );
$$;

REVOKE ALL ON FUNCTION public.can_view_board_row(uuid, uuid, text) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'corkfolk_app') THEN
    GRANT EXECUTE ON FUNCTION public.can_view_board_row(uuid, uuid, text) TO corkfolk_app;
  END IF;
END
$$;

DROP POLICY IF EXISTS boards_member_select ON public.boards;
CREATE POLICY boards_member_select ON public.boards
  FOR SELECT USING (public.can_view_board_row(id, workspace_id, created_by));
