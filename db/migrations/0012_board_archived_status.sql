-- Corkfolk Board Archive Status (0012_board_archived_status.sql)
-- Adds 'archived' to board_status so Owners and Admins can archive boards.

ALTER TYPE public.board_status ADD VALUE IF NOT EXISTS 'archived';
