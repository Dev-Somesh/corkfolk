-- Corkfolk Public Takedown & Edit Requests (0008_takedown_requests.sql)
-- Implements G6: public takedown/edit requests with Turnstile + rate limit,
-- owner email notification, and moderation visibility in Board admin.

CREATE TABLE IF NOT EXISTS public.takedown_requests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id        uuid NOT NULL REFERENCES public.boards(id) ON DELETE CASCADE,
  story_id        uuid REFERENCES public.stories(id) ON DELETE SET NULL,
  requester_email text NOT NULL CHECK (char_length(requester_email) BETWEEN 3 AND 254),
  requester_name  text,
  request_type    text NOT NULL CHECK (request_type IN ('edit', 'removal')),
  reason          text NOT NULL CHECK (char_length(reason) BETWEEN 5 AND 2000),
  status          text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  ip_hash         text,
  resolved_by     text REFERENCES public.accounts(user_id) ON DELETE SET NULL,
  resolved_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_takedown_requests_board_status
  ON public.takedown_requests(board_id, status, created_at DESC);

ALTER TABLE public.takedown_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.takedown_requests FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS takedown_requests_board_staff ON public.takedown_requests;
CREATE POLICY takedown_requests_board_staff ON public.takedown_requests
  FOR ALL
  TO corkfolk_app
  USING (
    EXISTS (
      SELECT 1 FROM public.board_members bm
      WHERE bm.board_id = takedown_requests.board_id
        AND bm.user_id = current_setting('app.current_user_id', true)
        AND bm.role IN ('owner', 'editor')
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.board_members bm
      WHERE bm.board_id = takedown_requests.board_id
        AND bm.user_id = current_setting('app.current_user_id', true)
        AND bm.role IN ('owner', 'editor')
    )
  );
