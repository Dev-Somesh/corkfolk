# Corkfolk — Database Schema & Row-Level Security (PostgreSQL / Supabase)

Migrations live in `supabase/migrations/0001_init.sql`, `0002_rls.sql`, etc.

---

## 1. Entity Relationship Overview

```
auth.users ──< board_members >── boards ──< board_roles
                                   │
                                   ├──< invite_links
                                   ├──< stories ──< story_media
                                   │       └──< consent_records (1:1 private)
                                   └──< audit_log
```

---

## 2. Core DDL (`0001_init.sql`)

```sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Enums
CREATE TYPE board_visibility AS ENUM ('public', 'unlisted', 'private');
CREATE TYPE member_role AS ENUM ('owner', 'editor');
CREATE TYPE story_status AS ENUM ('draft', 'pending_review', 'published', 'rejected', 'archived');
CREATE TYPE media_status AS ENUM ('pending', 'ready', 'deleted');

-- 1. Boards
CREATE TABLE public.boards (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug            text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{2,48}[a-z0-9]$'),
  title           text NOT NULL CHECK (char_length(title) BETWEEN 2 AND 80),
  tagline         text NOT NULL DEFAULT 'stories, pinned where they happened',
  story_noun      text NOT NULL DEFAULT 'story',
  template_key    text NOT NULL DEFAULT 'community',
  visibility      board_visibility NOT NULL DEFAULT 'unlisted',
  allow_indexing  boolean NOT NULL DEFAULT false,
  map_active_label   text NOT NULL DEFAULT 'Has stories',
  map_inactive_label text NOT NULL DEFAULT 'No stories yet',
  contact_email   text,
  created_by      uuid NOT NULL REFERENCES auth.users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- 2. Configurable roles per board (replaces hard-coded roles)
CREATE TABLE public.board_roles (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id   uuid NOT NULL REFERENCES public.boards(id) ON DELETE CASCADE,
  slug       text NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{0,31}$'),
  label      text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 32),
  plural     text NOT NULL CHECK (char_length(plural) BETWEEN 1 AND 36),
  form_label text,
  icon       text NOT NULL DEFAULT '✦',
  tone       smallint NOT NULL DEFAULT 0 CHECK (tone BETWEEN 0 AND 3),
  sort_order smallint NOT NULL DEFAULT 0,
  UNIQUE (board_id, slug)
);

-- 3. Board Owners & Editors
CREATE TABLE public.board_members (
  board_id   uuid NOT NULL REFERENCES public.boards(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role       member_role NOT NULL DEFAULT 'editor',
  invited_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (board_id, user_id)
);

-- 4. Contributor Invite Links (no account required to submit; always pending_review)
CREATE TABLE public.invite_links (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id        uuid NOT NULL REFERENCES public.boards(id) ON DELETE CASCADE,
  label           text NOT NULL DEFAULT 'Contributor invite',
  token_hash      text NOT NULL UNIQUE, -- SHA-256 of raw secret token
  is_active       boolean NOT NULL DEFAULT true,
  max_submissions integer CHECK (max_submissions IS NULL OR max_submissions > 0),
  submission_count integer NOT NULL DEFAULT 0,
  expires_at      timestamptz,
  created_by      uuid NOT NULL REFERENCES auth.users(id),
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- 5. Media Objects (images uploaded by owners/editors or invitees)
CREATE TABLE public.story_media (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id     uuid NOT NULL REFERENCES public.boards(id) ON DELETE CASCADE,
  raw_key      text NOT NULL,
  display_key  text,
  thumb_key    text,
  display_url  text,
  thumb_url    text,
  mime_type    text NOT NULL,
  byte_size    integer NOT NULL CHECK (byte_size > 0 AND byte_size <= 5242880),
  width        integer,
  height       integer,
  status       media_status NOT NULL DEFAULT 'pending',
  uploaded_by  uuid REFERENCES auth.users(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- 6. Stories
CREATE TABLE public.stories (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id       uuid NOT NULL REFERENCES public.boards(id) ON DELETE CASCADE,
  role_slug      text NOT NULL,
  status         story_status NOT NULL DEFAULT 'pending_review',
  quote          text NOT NULL CHECK (char_length(quote) BETWEEN 1 AND 240),
  teaser         text,
  full_story     text,
  byline         text NOT NULL CHECK (char_length(byline) BETWEEN 1 AND 120),
  place_name     text NOT NULL CHECK (char_length(place_name) BETWEEN 1 AND 120),
  country_name   text,         -- Matches Natural Earth country name when country-level
  country_iso    text,         -- 3-digit ISO numeric string e.g. '356'
  region         text NOT NULL CHECK (region IN ('Americas', 'Africa', 'Asia', 'Europe', 'Oceania')),
  lat            double precision, -- Optional city pin coords
  lng            double precision,
  media_id       uuid REFERENCES public.story_media(id) ON DELETE SET NULL,
  external_img   text,         -- Optional fallback https URL (e.g. Drive thumbnail)
  photo_caption  text,
  youtube_id     text CHECK (youtube_id IS NULL OR youtube_id ~ '^[\w-]{11}$'),
  card_shape     text NOT NULL DEFAULT 'shape-notebook',
  card_tape      text NOT NULL DEFAULT 't0',
  card_width     smallint NOT NULL DEFAULT 240 CHECK (card_width BETWEEN 180 AND 320),
  invite_link_id uuid REFERENCES public.invite_links(id) ON DELETE SET NULL,
  created_by     uuid REFERENCES auth.users(id),
  reviewed_by    uuid REFERENCES auth.users(id),
  reviewed_at    timestamptz,
  published_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- 7. Private Consent Records (1:1 per story; NEVER exposed to public reads)
CREATE TABLE public.consent_records (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  story_id           uuid NOT NULL UNIQUE REFERENCES public.stories(id) ON DELETE CASCADE,
  board_id           uuid NOT NULL REFERENCES public.boards(id) ON DELETE CASCADE,
  subject_name       text,
  contact_email      text,
  is_minor           boolean NOT NULL DEFAULT false,
  guardian_confirmed boolean NOT NULL DEFAULT false,
  checklist          jsonb NOT NULL, -- {share_story, share_name, share_media, reviewed_wording, no_private_details}
  consent_version    text NOT NULL DEFAULT 'v1',
  ip_hash            text,
  recorded_by        uuid REFERENCES auth.users(id),
  recorded_at        timestamptz NOT NULL DEFAULT now()
);

-- 8. Audit Log (publish, reject, edit, delete actions)
CREATE TABLE public.audit_log (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id    uuid NOT NULL REFERENCES public.boards(id) ON DELETE CASCADE,
  actor_id    uuid REFERENCES auth.users(id),
  action      text NOT NULL, -- e.g. 'story.publish', 'story.delete', 'invite.revoke'
  target_id   uuid,
  meta        jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Indexes
CREATE INDEX idx_stories_board_status ON public.stories(board_id, status, published_at DESC);
CREATE INDEX idx_board_members_user ON public.board_members(user_id);
CREATE INDEX idx_story_media_pending ON public.story_media(status, created_at) WHERE status = 'pending';
```

---

## 3. Row-Level Security Policies (`0002_rls.sql`)

Helper function (`SECURITY DEFINER`, `SET search_path = public`):
```sql
CREATE OR REPLACE FUNCTION public.is_board_member(p_board_id uuid, p_roles member_role[] DEFAULT ARRAY['owner','editor']::member_role[])
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.board_members
    WHERE board_id = p_board_id
      AND user_id = auth.uid()
      AND role = ANY(p_roles)
  );
$$;
```

### Policy Matrix
> **Anti-enumeration rule:** `anon` `SELECT` is permitted **only** when `visibility = 'public'`. `unlisted` and `private` boards have **no** direct `anon` `SELECT` policy so anyone holding the public Supabase anon key cannot enumerate unlisted boards or their stories. Unlisted boards are served exclusively through `GET /api/boards/:slug` (Netlify Function using the Service Role with an exact `slug` match, returning only `status = 'published'` stories).

| Table | `SELECT` | `INSERT` | `UPDATE` | `DELETE` |
|-------|----------|----------|----------|----------|
| `boards` | `visibility = 'public'` OR `is_board_member(id)` (never `unlisted` to `anon`) | Authenticated user (`created_by = auth.uid()`) | Owner only (`is_board_member(id, ARRAY['owner'])`) | Owner only |
| `board_roles` | Readable if parent board has `visibility = 'public'` OR `is_board_member(board_id)` | Member (`owner`/`editor`) | Member (`owner`/`editor`) | Member (`owner`/`editor`) |
| `board_members` | Member of same board (`is_board_member(board_id)`) | Owner only (via server function) | Owner only | Owner only (cannot delete last owner) |
| `invite_links` | Member (`owner`/`editor`) | Member (`owner`/`editor`) | Member (`owner`/`editor`) | Member (`owner`/`editor`) |
| `stories` | `status = 'published'` on a `visibility = 'public'` board OR `is_board_member(board_id)` | Member (`owner`/`editor`), OR Server Service Role (for verified invite token) | Member (`owner`/`editor`) | Member (`owner`/`editor`) |
| `story_media` | `status = 'ready'` linked to a published story on a `visibility = 'public'` board OR `is_board_member(board_id)` | Member OR Server Service Role | Server Service Role | Member (`owner`/`editor`) |
| `consent_records` | **Member (`owner`/`editor`) ONLY** | Member OR Server Service Role | Member (`owner`/`editor`) | Cascade on story delete |
| `audit_log` | **Member (`owner`/`editor`) ONLY** | Server Service Role / Trigger | Never | Never |

---

## 4. Demo Migration Script (`scripts/seed-from-stories-js.mjs`)

- One-time CLI importer reading `public/stories.js` (`BOARD` + `PROGRAM`) and inserting a demo board (`slug = 'demo-school'`, `visibility = 'public'`) so existing demo data can be served identically from Postgres when desired.
