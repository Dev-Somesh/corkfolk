-- Corkfolk: give the restricted app role access to tables added after 0002 (0011_app_role_grants.sql)
-- 0002 granted corkfolk_app access to the tables that existed then. Tables created later
-- (0007 early access, 0008 takedown requests, 0010 pending invites) had no grant, so requests
-- running under SET LOCAL ROLE corkfolk_app failed with "permission denied".
-- Row-level security still decides which rows each user can see; these grants only let the
-- policies run. Safe to re-run.

GRANT SELECT, INSERT, UPDATE, DELETE ON public.takedown_requests TO corkfolk_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workspace_pending_invites TO corkfolk_app;

-- Future tables and sequences created by the migration owner get the same access automatically.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO corkfolk_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO corkfolk_app;
