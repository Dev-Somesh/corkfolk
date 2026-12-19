-- Corkfolk Data-Driven Plans, Entitlements & Usage Counters (0006_plans_entitlements.sql)
-- Implements C3 from docs/RBAC-AND-PLANS.md:
--   - plans (free, plus, team, org)
--   - plan_entitlements (limits as data; -1 = unlimited, 0 = disabled)
--     Free tier: 1 board, 25 stories, 25 media, 25 MB storage (26214400 bytes), 5 seats, 1 active invite link
--   - usage_counters kept in sync by triggers
--   - platform_alerts workspace linkage + SECURITY DEFINER 80%/100% alert helper
--   - ENABLE + FORCE ROW LEVEL SECURITY on all new tables

-- 1. Plans catalog
CREATE TABLE IF NOT EXISTS public.plans (
  key         text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_-]{1,31}$'),
  name        text NOT NULL,
  description text,
  active      boolean NOT NULL DEFAULT true,
  sort_order  smallint NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_plans_updated_at ON public.plans;
CREATE TRIGGER trg_plans_updated_at
  BEFORE UPDATE ON public.plans
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.plans (key, name, description, active, sort_order)
VALUES
  ('free', 'Free', 'Early-access free tier: 1 board, 25 stories, 25 media, 25 MB storage, 5 seats, 1 active invite link.', true, 0),
  ('plus', 'Plus', 'For families and small groups.', true, 1),
  ('team', 'Team', 'For companies, schools and clubs.', true, 2),
  ('org',  'Organisation', 'Custom limits, SSO and custom domain.', true, 3)
ON CONFLICT (key) DO UPDATE
  SET name = EXCLUDED.name,
      description = EXCLUDED.description,
      active = EXCLUDED.active,
      sort_order = EXCLUDED.sort_order;

-- Link workspaces.plan_key -> plans(key)
UPDATE public.workspaces
SET plan_key = 'free'
WHERE plan_key NOT IN (SELECT key FROM public.plans);

ALTER TABLE public.workspaces
  DROP CONSTRAINT IF EXISTS fk_workspaces_plan_key;
ALTER TABLE public.workspaces
  ADD CONSTRAINT fk_workspaces_plan_key
  FOREIGN KEY (plan_key) REFERENCES public.plans(key);

-- 2. Plan entitlements (limits are data, not code; -1 = unlimited, 0 = disabled)
CREATE TABLE IF NOT EXISTS public.plan_entitlements (
  plan_key    text NOT NULL REFERENCES public.plans(key) ON DELETE CASCADE,
  metric      text NOT NULL CHECK (metric IN (
    'boards',
    'stories',
    'media',
    'storage_bytes',
    'seats',
    'active_invite_links',
    'private_boards',
    'per_board_grants',
    'remove_badge',
    'audit_log_days'
  )),
  limit_value bigint NOT NULL CHECK (limit_value >= -1),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (plan_key, metric)
);

DROP TRIGGER IF EXISTS trg_plan_entitlements_updated_at ON public.plan_entitlements;
CREATE TRIGGER trg_plan_entitlements_updated_at
  BEFORE UPDATE ON public.plan_entitlements
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.plan_entitlements (plan_key, metric, limit_value)
VALUES
  -- Free tier (early-access safe limits)
  ('free', 'boards',              1),
  ('free', 'stories',             25),
  ('free', 'media',               25),
  ('free', 'storage_bytes',       26214400),
  ('free', 'seats',               5),
  ('free', 'active_invite_links', 1),
  ('free', 'private_boards',      0),
  ('free', 'per_board_grants',    0),
  ('free', 'remove_badge',        0),
  ('free', 'audit_log_days',      7),

  -- Plus tier
  ('plus', 'boards',              5),
  ('plus', 'stories',             2000),
  ('plus', 'media',               2000),
  ('plus', 'storage_bytes',       5368709120),
  ('plus', 'seats',               15),
  ('plus', 'active_invite_links', 10),
  ('plus', 'private_boards',      1),
  ('plus', 'per_board_grants',    0),
  ('plus', 'remove_badge',        1),
  ('plus', 'audit_log_days',      30),

  -- Team tier
  ('team', 'boards',              -1),
  ('team', 'stories',             20000),
  ('team', 'media',               20000),
  ('team', 'storage_bytes',       53687091200),
  ('team', 'seats',               50),
  ('team', 'active_invite_links', -1),
  ('team', 'private_boards',      1),
  ('team', 'per_board_grants',    1),
  ('team', 'remove_badge',        1),
  ('team', 'audit_log_days',      365),

  -- Organisation tier
  ('org', 'boards',               -1),
  ('org', 'stories',              -1),
  ('org', 'media',                -1),
  ('org', 'storage_bytes',        -1),
  ('org', 'seats',                -1),
  ('org', 'active_invite_links',  -1),
  ('org', 'private_boards',       1),
  ('org', 'per_board_grants',     1),
  ('org', 'remove_badge',         1),
  ('org', 'audit_log_days',       -1)
ON CONFLICT (plan_key, metric) DO UPDATE
  SET limit_value = EXCLUDED.limit_value;

-- 3. Usage counters (per workspace, kept in sync by triggers)
CREATE TABLE IF NOT EXISTS public.usage_counters (
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  metric       text NOT NULL CHECK (metric IN (
    'boards',
    'stories',
    'media',
    'storage_bytes',
    'seats',
    'active_invite_links'
  )),
  value        bigint NOT NULL DEFAULT 0 CHECK (value >= 0),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, metric)
);

CREATE OR REPLACE FUNCTION public.recompute_workspace_usage(p_workspace_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_boards  bigint := 0;
  v_stories bigint := 0;
  v_media   bigint := 0;
  v_storage bigint := 0;
  v_seats   bigint := 0;
  v_invites bigint := 0;
BEGIN
  IF p_workspace_id IS NULL THEN
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.workspaces WHERE id = p_workspace_id) THEN
    RETURN;
  END IF;

  SELECT
    COUNT(*)::bigint,
    COALESCE(SUM(b.story_count), 0)::bigint,
    COALESCE(SUM(b.media_count), 0)::bigint,
    COALESCE(SUM(b.storage_bytes_used), 0)::bigint
  INTO v_boards, v_stories, v_media, v_storage
  FROM public.boards b
  WHERE b.workspace_id = p_workspace_id;

  SELECT COUNT(*)::bigint
  INTO v_seats
  FROM public.workspace_members wm
  WHERE wm.workspace_id = p_workspace_id;

  SELECT COUNT(*)::bigint
  INTO v_invites
  FROM public.invite_links il
  JOIN public.boards b ON b.id = il.board_id
  WHERE b.workspace_id = p_workspace_id
    AND il.is_active = true
    AND (il.expires_at IS NULL OR il.expires_at > now());

  INSERT INTO public.usage_counters (workspace_id, metric, value, updated_at)
  VALUES
    (p_workspace_id, 'boards',              v_boards,  now()),
    (p_workspace_id, 'stories',             v_stories, now()),
    (p_workspace_id, 'media',               v_media,   now()),
    (p_workspace_id, 'storage_bytes',       v_storage, now()),
    (p_workspace_id, 'seats',               v_seats,   now()),
    (p_workspace_id, 'active_invite_links', v_invites, now())
  ON CONFLICT (workspace_id, metric) DO UPDATE
    SET value = EXCLUDED.value,
        updated_at = now();
END;
$$;

-- Trigger: initialize usage_counters when a workspace is created
CREATE OR REPLACE FUNCTION public.trg_init_workspace_usage()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.recompute_workspace_usage(NEW.id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_workspaces_init_usage ON public.workspaces;
CREATE TRIGGER trg_workspaces_init_usage
  AFTER INSERT ON public.workspaces
  FOR EACH ROW EXECUTE FUNCTION public.trg_init_workspace_usage();

-- Trigger: keep boards / stories / media / storage_bytes / active_invite_links synced from boards
CREATE OR REPLACE FUNCTION public.trg_sync_usage_from_boards()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.recompute_workspace_usage(OLD.workspace_id);
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.workspace_id IS DISTINCT FROM NEW.workspace_id THEN
    PERFORM public.recompute_workspace_usage(OLD.workspace_id);
  END IF;

  PERFORM public.recompute_workspace_usage(NEW.workspace_id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_boards_sync_usage ON public.boards;
CREATE TRIGGER trg_boards_sync_usage
  AFTER INSERT OR DELETE OR UPDATE OF workspace_id, story_count, media_count, storage_bytes_used
  ON public.boards
  FOR EACH ROW EXECUTE FUNCTION public.trg_sync_usage_from_boards();

-- Trigger: keep seats synced from workspace_members
CREATE OR REPLACE FUNCTION public.trg_sync_usage_from_members()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_ws_id uuid;
  v_seats bigint;
BEGIN
  v_ws_id := COALESCE(NEW.workspace_id, OLD.workspace_id);
  IF NOT EXISTS (SELECT 1 FROM public.workspaces WHERE id = v_ws_id) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  SELECT COUNT(*)::bigint INTO v_seats
  FROM public.workspace_members
  WHERE workspace_id = v_ws_id;

  INSERT INTO public.usage_counters (workspace_id, metric, value, updated_at)
  VALUES (v_ws_id, 'seats', v_seats, now())
  ON CONFLICT (workspace_id, metric) DO UPDATE
    SET value = EXCLUDED.value,
        updated_at = now();

  IF TG_OP = 'UPDATE' AND OLD.workspace_id IS DISTINCT FROM NEW.workspace_id THEN
    IF EXISTS (SELECT 1 FROM public.workspaces WHERE id = OLD.workspace_id) THEN
      SELECT COUNT(*)::bigint INTO v_seats
      FROM public.workspace_members
      WHERE workspace_id = OLD.workspace_id;

      INSERT INTO public.usage_counters (workspace_id, metric, value, updated_at)
      VALUES (OLD.workspace_id, 'seats', v_seats, now())
      ON CONFLICT (workspace_id, metric) DO UPDATE
        SET value = EXCLUDED.value,
            updated_at = now();
    END IF;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_workspace_members_sync_usage ON public.workspace_members;
CREATE TRIGGER trg_workspace_members_sync_usage
  AFTER INSERT OR DELETE OR UPDATE OF workspace_id
  ON public.workspace_members
  FOR EACH ROW EXECUTE FUNCTION public.trg_sync_usage_from_members();

-- Trigger: keep active_invite_links synced from invite_links
CREATE OR REPLACE FUNCTION public.trg_sync_usage_from_invites()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_board_id uuid;
  v_ws_id    uuid;
BEGIN
  v_board_id := COALESCE(NEW.board_id, OLD.board_id);
  SELECT workspace_id INTO v_ws_id FROM public.boards WHERE id = v_board_id;
  IF v_ws_id IS NOT NULL THEN
    PERFORM public.recompute_workspace_usage(v_ws_id);
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.board_id IS DISTINCT FROM NEW.board_id THEN
    SELECT workspace_id INTO v_ws_id FROM public.boards WHERE id = OLD.board_id;
    IF v_ws_id IS NOT NULL THEN
      PERFORM public.recompute_workspace_usage(v_ws_id);
    END IF;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_invite_links_sync_usage ON public.invite_links;
CREATE TRIGGER trg_invite_links_sync_usage
  AFTER INSERT OR DELETE OR UPDATE OF board_id, is_active, expires_at
  ON public.invite_links
  FOR EACH ROW EXECUTE FUNCTION public.trg_sync_usage_from_invites();

-- Backfill usage_counters for all existing workspaces
DO $$
DECLARE
  v_ws RECORD;
BEGIN
  FOR v_ws IN SELECT id FROM public.workspaces LOOP
    PERFORM public.recompute_workspace_usage(v_ws.id);
  END LOOP;
END
$$;

-- 4. Workspace quota alert support on platform_alerts
ALTER TABLE public.platform_alerts
  ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES public.workspaces(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_platform_alerts_workspace_open
  ON public.platform_alerts(workspace_id, alert_key)
  WHERE acknowledged_at IS NULL;

CREATE OR REPLACE FUNCTION public.record_workspace_quota_alert(
  p_workspace_id uuid,
  p_board_id     uuid,
  p_alert_key    text,
  p_severity     public.alert_severity,
  p_message      text,
  p_metric_value bigint,
  p_metric_limit bigint
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_existing_id uuid;
  v_inserted_id uuid;
BEGIN
  IF p_workspace_id IS NULL OR p_metric_limit <= 0 THEN
    RETURN NULL;
  END IF;

  -- Only allow recording alerts when metric_value is at >= 80% of metric_limit
  IF p_metric_value * 10 < p_metric_limit * 8 THEN
    RETURN NULL;
  END IF;

  -- Caller must be table owner (service context) or an active member of the workspace
  IF current_user = 'corkfolk_app' AND NOT public.has_workspace_role(p_workspace_id, 'viewer'::public.workspace_role) THEN
    RETURN NULL;
  END IF;

  SELECT id INTO v_existing_id
  FROM public.platform_alerts
  WHERE workspace_id = p_workspace_id
    AND alert_key = p_alert_key
    AND board_id IS NOT DISTINCT FROM p_board_id
    AND acknowledged_at IS NULL
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.platform_alerts (
    scope, workspace_id, board_id, alert_key, severity, message, metric_value, metric_limit
  )
  VALUES (
    CASE WHEN p_board_id IS NOT NULL THEN 'board'::public.alert_scope ELSE 'platform'::public.alert_scope END,
    p_workspace_id,
    p_board_id,
    p_alert_key,
    p_severity,
    p_message,
    p_metric_value,
    p_metric_limit
  )
  RETURNING id INTO v_inserted_id;

  RETURN v_inserted_id;
END;
$$;

-- 5. Enable & FORCE ROW LEVEL SECURITY on plans, plan_entitlements, usage_counters
ALTER TABLE public.plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plan_entitlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usage_counters ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.plans FORCE ROW LEVEL SECURITY;
ALTER TABLE public.plan_entitlements FORCE ROW LEVEL SECURITY;
ALTER TABLE public.usage_counters FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'corkfolk_app') THEN
    REVOKE ALL ON TABLE public.plans, public.plan_entitlements, public.usage_counters FROM corkfolk_app;
    GRANT SELECT ON TABLE public.plans, public.plan_entitlements, public.usage_counters TO corkfolk_app;
    GRANT EXECUTE ON FUNCTION public.record_workspace_quota_alert(uuid, uuid, text, public.alert_severity, text, bigint, bigint) TO corkfolk_app;
  END IF;
END
$$;

DROP POLICY IF EXISTS plans_select_all ON public.plans;
CREATE POLICY plans_select_all ON public.plans
  FOR SELECT USING (true);

DROP POLICY IF EXISTS plan_entitlements_select_all ON public.plan_entitlements;
CREATE POLICY plan_entitlements_select_all ON public.plan_entitlements
  FOR SELECT USING (true);

DROP POLICY IF EXISTS usage_counters_select_member ON public.usage_counters;
CREATE POLICY usage_counters_select_member ON public.usage_counters
  FOR SELECT USING (public.has_workspace_role(workspace_id, 'viewer'::public.workspace_role));
