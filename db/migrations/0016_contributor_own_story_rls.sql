-- Migration 0016: Let contributors edit their own stories (PATCH /api/stories/:id).
--   - The creator may update a story only while they still hold a board role
--     (contributor or higher), and the row must end up 'pending_review' so a
--     manager re-reviews it before it is public again.
--   - Contributors may write a single audit entry for their own edit.
--   - consent_records.person_consent_status no longer defaults to 'yes'; the API
--     must always send an explicit answer.
-- Contributor delete is NOT allowed: stories_editor_delete (0005) stays the only
-- delete rule. Idempotent.

DROP POLICY IF EXISTS stories_contributor_own_update ON public.stories;
CREATE POLICY stories_contributor_own_update ON public.stories
  FOR UPDATE
  USING (
    created_by = public.corkfolk_current_user()
    AND public.has_board_role(board_id, 'contributor'::public.workspace_role)
  )
  WITH CHECK (
    created_by = public.corkfolk_current_user()
    AND public.has_board_role(board_id, 'contributor'::public.workspace_role)
    AND status = 'pending_review'
  );

DROP POLICY IF EXISTS audit_log_contributor_own_story_insert ON public.audit_log;
CREATE POLICY audit_log_contributor_own_story_insert ON public.audit_log
  FOR INSERT WITH CHECK (
    action = 'story.contributor_edit'
    AND actor_id = public.corkfolk_current_user()
    AND public.has_board_role(board_id, 'contributor'::public.workspace_role)
    AND EXISTS (
      SELECT 1 FROM public.stories s
      WHERE s.id = target_id
        AND s.board_id = audit_log.board_id
        AND s.created_by = public.corkfolk_current_user()
    )
  );

ALTER TABLE public.consent_records
  ALTER COLUMN person_consent_status DROP DEFAULT;
