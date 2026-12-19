-- Corkfolk Unlisted & Public Board Exact-Slug RPC (0003_unlisted_board_rpc.sql)
-- Allows anonymous and non-member callers to load an active public or unlisted board
-- (plus its roles and published stories) strictly by exact slug match, while keeping
-- direct table RLS restricted to public boards or board members (anti-enumeration).

CREATE OR REPLACE FUNCTION public.get_board_by_slug(p_slug text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'board', jsonb_build_object(
      'id', b.id,
      'slug', b.slug,
      'title', b.title,
      'tagline', b.tagline,
      'story_noun', b.story_noun,
      'template_key', b.template_key,
      'visibility', b.visibility,
      'status', b.status,
      'allow_indexing', b.allow_indexing,
      'map_active_label', b.map_active_label,
      'map_inactive_label', b.map_inactive_label
    ),
    'roles', COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'slug', r.slug,
            'label', r.label,
            'plural', r.plural,
            'form_label', r.form_label,
            'icon', r.icon,
            'tone', r.tone,
            'sort_order', r.sort_order
          )
          ORDER BY r.sort_order ASC, r.label ASC
        )
        FROM public.board_roles r
        WHERE r.board_id = b.id
      ),
      '[]'::jsonb
    ),
    'stories', COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', s.id,
            'role_slug', s.role_slug,
            'quote', s.quote,
            'teaser', s.teaser,
            'full_story', s.full_story,
            'byline', s.byline,
            'place_name', s.place_name,
            'country_name', s.country_name,
            'country_iso', s.country_iso,
            'region', s.region,
            'lat', s.lat,
            'lng', s.lng,
            'external_img', s.external_img,
            'photo_caption', s.photo_caption,
            'youtube_id', s.youtube_id,
            'card_shape', s.card_shape,
            'card_tape', s.card_tape,
            'card_width', s.card_width,
            'display_url', sm.display_url,
            'thumb_url', sm.thumb_url
          )
          ORDER BY s.published_at ASC NULLS LAST, s.created_at ASC
        )
        FROM public.stories s
        LEFT JOIN public.story_media sm
          ON sm.id = s.media_id AND sm.status = 'ready'
        WHERE s.board_id = b.id
          AND s.status = 'published'
      ),
      '[]'::jsonb
    )
  )
  FROM public.boards b
  JOIN public.accounts a ON a.user_id = b.created_by
  WHERE b.slug = p_slug
    AND b.visibility IN ('public', 'unlisted')
    AND b.status = 'active'
    AND a.status <> 'banned'
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_board_by_slug(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_board_by_slug(text) TO corkfolk_app;
