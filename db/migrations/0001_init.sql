-- Corkfolk Neon PostgreSQL Schema (0001_init.sql)
-- Includes multi-tenant boards, accounts/quotas, 80% alerts, CEO super-admin audit log,
-- consent records, and S3-compatible media metadata.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE public.account_plan AS ENUM ('free', 'pro', 'custom');
CREATE TYPE public.account_status AS ENUM ('active', 'suspended', 'banned');
CREATE TYPE public.board_visibility AS ENUM ('public', 'unlisted', 'private');
CREATE TYPE public.board_status AS ENUM ('active', 'suspended');
CREATE TYPE public.member_role AS ENUM ('owner', 'editor');
CREATE TYPE public.story_status AS ENUM ('draft', 'pending_review', 'published', 'rejected', 'archived');
CREATE TYPE public.media_status AS ENUM ('pending', 'ready', 'deleted');
CREATE TYPE public.alert_scope AS ENUM ('board', 'platform');
CREATE TYPE public.alert_severity AS ENUM ('warning', 'critical');

-- 1. Accounts (synced lazily on first authenticated API call from Neon Managed Better Auth)
CREATE TABLE public.accounts (
  user_id               text PRIMARY KEY,
  email                 text NOT NULL,
  display_name          text,
  company_name          text,
  plan_tier             public.account_plan NOT NULL DEFAULT 'free',
  status                public.account_status NOT NULL DEFAULT 'active',
  billing_ref           text,
  max_boards            integer CHECK (max_boards IS NULL OR max_boards > 0),
  max_stories_per_board integer CHECK (max_stories_per_board IS NULL OR max_stories_per_board > 0),
  max_media_per_board   integer CHECK (max_media_per_board IS NULL OR max_media_per_board > 0),
  max_storage_bytes     bigint  CHECK (max_storage_bytes IS NULL OR max_storage_bytes > 0),
  max_editors_per_board integer CHECK (max_editors_per_board IS NULL OR max_editors_per_board > 0),
  last_active_at        timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_email_lower ON public.accounts (lower(email));

-- 2. Boards
CREATE TABLE public.boards (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{2,48}[a-z0-9]$'),
  title               text NOT NULL CHECK (char_length(title) BETWEEN 2 AND 80),
  tagline             text NOT NULL DEFAULT 'stories, pinned where they happened',
  story_noun          text NOT NULL DEFAULT 'story',
  template_key        text NOT NULL DEFAULT 'community',
  visibility          public.board_visibility NOT NULL DEFAULT 'unlisted',
  status              public.board_status NOT NULL DEFAULT 'active',
  allow_indexing      boolean NOT NULL DEFAULT false,
  map_active_label    text NOT NULL DEFAULT 'Has stories',
  map_inactive_label  text NOT NULL DEFAULT 'No stories yet',
  contact_email       text,
  story_count         integer NOT NULL DEFAULT 0 CHECK (story_count >= 0),
  media_count         integer NOT NULL DEFAULT 0 CHECK (media_count >= 0),
  storage_bytes_used  bigint  NOT NULL DEFAULT 0 CHECK (storage_bytes_used >= 0),
  egress_bytes_month  bigint  NOT NULL DEFAULT 0 CHECK (egress_bytes_month >= 0),
  created_by          text NOT NULL REFERENCES public.accounts(user_id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

-- 3. Configurable roles per board
CREATE TABLE public.board_roles (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id   uuid NOT NULL REFERENCES public.boards(id) ON DELETE CASCADE,
  slug       text NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{0,31}$' AND slug <> 'all'),
  label      text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 32),
  plural     text NOT NULL CHECK (char_length(plural) BETWEEN 1 AND 36),
  form_label text,
  icon       text NOT NULL DEFAULT '✦',
  tone       smallint NOT NULL DEFAULT 0 CHECK (tone BETWEEN 0 AND 3),
  sort_order smallint NOT NULL DEFAULT 0,
  UNIQUE (board_id, slug)
);

-- 4. Board owners & editors
CREATE TABLE public.board_members (
  board_id   uuid NOT NULL REFERENCES public.boards(id) ON DELETE CASCADE,
  user_id    text NOT NULL REFERENCES public.accounts(user_id) ON DELETE CASCADE,
  role       public.member_role NOT NULL DEFAULT 'editor',
  invited_by text REFERENCES public.accounts(user_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (board_id, user_id)
);

-- 5. Contributor invite links
CREATE TABLE public.invite_links (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id         uuid NOT NULL REFERENCES public.boards(id) ON DELETE CASCADE,
  label            text NOT NULL DEFAULT 'Contributor invite',
  token_hash       text NOT NULL UNIQUE,
  is_active        boolean NOT NULL DEFAULT true,
  max_submissions  integer CHECK (max_submissions IS NULL OR max_submissions > 0),
  submission_count integer NOT NULL DEFAULT 0 CHECK (submission_count >= 0),
  expires_at       timestamptz,
  created_by       text NOT NULL REFERENCES public.accounts(user_id),
  created_at       timestamptz NOT NULL DEFAULT now()
);

-- 6. Media objects (S3-compatible: Neon Object Storage Day 1 -> Cloudflare R2 at scale)
CREATE TABLE public.story_media (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id        uuid NOT NULL REFERENCES public.boards(id) ON DELETE CASCADE,
  raw_key         text NOT NULL,
  display_key     text,
  thumb_key       text,
  display_url     text,
  thumb_url       text,
  mime_type       text NOT NULL,
  byte_size       integer NOT NULL CHECK (byte_size > 0 AND byte_size <= 5242880),
  processed_bytes integer CHECK (processed_bytes IS NULL OR processed_bytes > 0),
  width           integer,
  height          integer,
  status          public.media_status NOT NULL DEFAULT 'pending',
  uploaded_by     text REFERENCES public.accounts(user_id),
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- 7. Stories
CREATE TABLE public.stories (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id       uuid NOT NULL REFERENCES public.boards(id) ON DELETE CASCADE,
  role_slug      text NOT NULL,
  status         public.story_status NOT NULL DEFAULT 'pending_review',
  quote          text NOT NULL CHECK (char_length(quote) BETWEEN 1 AND 240),
  teaser         text,
  full_story     text,
  byline         text NOT NULL CHECK (char_length(byline) BETWEEN 1 AND 120),
  place_name     text NOT NULL CHECK (char_length(place_name) BETWEEN 1 AND 120),
  country_name   text,
  country_iso    text,
  region         text NOT NULL CHECK (region IN ('Americas', 'Africa', 'Asia', 'Europe', 'Oceania')),
  lat            double precision,
  lng            double precision,
  media_id       uuid REFERENCES public.story_media(id) ON DELETE SET NULL,
  external_img   text,
  photo_caption  text,
  youtube_id     text CHECK (youtube_id IS NULL OR youtube_id ~ '^[\w-]{11}$'),
  card_shape     text NOT NULL DEFAULT 'shape-notebook',
  card_tape      text NOT NULL DEFAULT 't0',
  card_width     smallint NOT NULL DEFAULT 240 CHECK (card_width BETWEEN 180 AND 320),
  invite_link_id uuid REFERENCES public.invite_links(id) ON DELETE SET NULL,
  created_by     text REFERENCES public.accounts(user_id),
  reviewed_by    text REFERENCES public.accounts(user_id),
  reviewed_at    timestamptz,
  published_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- 8. Private consent records (never exposed in public/unlisted payloads)
CREATE TABLE public.consent_records (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  story_id           uuid NOT NULL UNIQUE REFERENCES public.stories(id) ON DELETE CASCADE,
  board_id           uuid NOT NULL REFERENCES public.boards(id) ON DELETE CASCADE,
  subject_name       text,
  contact_email      text,
  is_minor           boolean NOT NULL DEFAULT false,
  guardian_confirmed boolean NOT NULL DEFAULT false,
  checklist          jsonb NOT NULL,
  consent_version    text NOT NULL DEFAULT 'v1',
  ip_hash            text,
  recorded_by        text REFERENCES public.accounts(user_id),
  recorded_at        timestamptz NOT NULL DEFAULT now()
);

-- 9. Board audit log
CREATE TABLE public.audit_log (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id   uuid NOT NULL REFERENCES public.boards(id) ON DELETE CASCADE,
  actor_id   text REFERENCES public.accounts(user_id),
  action     text NOT NULL,
  target_id  uuid,
  meta       jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 10. Quota & 80% capacity alerts
CREATE TABLE public.platform_alerts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope           public.alert_scope NOT NULL,
  board_id        uuid REFERENCES public.boards(id) ON DELETE CASCADE,
  alert_key       text NOT NULL,
  severity        public.alert_severity NOT NULL DEFAULT 'warning',
  message         text NOT NULL,
  metric_value    bigint NOT NULL,
  metric_limit    bigint NOT NULL,
  acknowledged_at timestamptz,
  acknowledged_by text,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- 11. CEO Super Admin audit log
CREATE TABLE public.platform_audit_log (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id text NOT NULL,
  actor_email   text NOT NULL,
  action        text NOT NULL,
  target_type   text NOT NULL,
  target_id     text NOT NULL,
  meta          jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Indexes
CREATE INDEX idx_accounts_email ON public.accounts(lower(email));
CREATE INDEX idx_boards_created_by ON public.boards(created_by);
CREATE INDEX idx_stories_board_status ON public.stories(board_id, status, published_at DESC);
CREATE INDEX idx_board_members_user ON public.board_members(user_id);
CREATE INDEX idx_story_media_pending ON public.story_media(status, created_at) WHERE status = 'pending';
CREATE INDEX idx_platform_alerts_open ON public.platform_alerts(acknowledged_at, created_at DESC) WHERE acknowledged_at IS NULL;

-- Triggers
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_accounts_updated_at
  BEFORE UPDATE ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_boards_updated_at
  BEFORE UPDATE ON public.boards
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_stories_updated_at
  BEFORE UPDATE ON public.stories
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.prevent_removing_last_owner()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_board_exists boolean;
  v_owner_count  integer;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.role = 'owner' AND NEW.role = 'owner' AND OLD.board_id = NEW.board_id THEN
    RETURN NEW;
  END IF;
  IF OLD.role <> 'owner' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.boards WHERE id = OLD.board_id FOR UPDATE
  ) INTO v_board_exists;

  IF NOT v_board_exists THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  SELECT count(*) INTO v_owner_count
  FROM public.board_members
  WHERE board_id = OLD.board_id AND role = 'owner';

  IF v_owner_count = 0 THEN
    RAISE EXCEPTION 'Cannot remove or demote the last owner of board %', OLD.board_id
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER trg_board_members_require_owner
  AFTER DELETE OR UPDATE OF role, board_id ON public.board_members
  FOR EACH ROW EXECUTE FUNCTION public.prevent_removing_last_owner();
