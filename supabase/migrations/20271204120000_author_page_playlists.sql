BEGIN;

-- Explicit opt-in per author profile. No backfill; private choices are retained.
CREATE TABLE IF NOT EXISTS public.author_page_playlists (
  author_id uuid NOT NULL REFERENCES public.authors(id) ON DELETE CASCADE,
  playlist_id uuid NOT NULL REFERENCES public.playlists(id) ON DELETE CASCADE,
  position integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (author_id, playlist_id)
);
CREATE INDEX IF NOT EXISTS author_page_playlists_playlist_idx
  ON public.author_page_playlists (playlist_id);
COMMENT ON TABLE public.author_page_playlists IS
  'Playlists explicitly chosen by their owner for individual author pages; private choices persist.';

ALTER TABLE public.author_page_playlists ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.author_page_playlists FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.author_page_playlists TO anon, authenticated;
GRANT ALL ON public.author_page_playlists TO service_role;

DROP POLICY IF EXISTS "Public author page playlists" ON public.author_page_playlists;
CREATE POLICY "Public author page playlists" ON public.author_page_playlists
  FOR SELECT TO anon, authenticated USING (
    EXISTS (SELECT 1 FROM public.playlists AS p
      WHERE p.id = playlist_id AND p.visibility = 'public'
        AND p.published_at IS NOT NULL AND p.slug IS NOT NULL)
  );
-- Owners need to read saved choices even while the playlist is private.
DROP POLICY IF EXISTS "Owner author page playlist choices" ON public.author_page_playlists;
CREATE POLICY "Owner author page playlist choices" ON public.author_page_playlists
  FOR SELECT TO authenticated USING (
    EXISTS (SELECT 1 FROM public.playlists AS p
      WHERE p.id = playlist_id AND p.user_id = auth.uid() AND p.owner_type = 'user')
    AND EXISTS (SELECT 1 FROM public.author_members AS m
      WHERE m.author_id = author_page_playlists.author_id AND m.user_id = auth.uid())
  );

CREATE OR REPLACE FUNCTION public.set_playlist_author_page_visibility(
  p_playlist_id uuid, p_author_id uuid, p_show boolean
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF p_show IS NULL THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE = '22023';
  END IF;
  -- Locks serialize with playlist ownership changes and membership removal.
  PERFORM 1 FROM public.playlists AS p
    WHERE p.id = p_playlist_id AND p.user_id = auth.uid() AND p.owner_type = 'user'
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.author_members AS m
    WHERE m.author_id = p_author_id AND m.user_id = auth.uid() FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF p_show THEN
    INSERT INTO public.author_page_playlists (author_id, playlist_id)
      VALUES (p_author_id, p_playlist_id) ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM public.author_page_playlists
      WHERE author_id = p_author_id AND playlist_id = p_playlist_id;
  END IF;
END;
$$;
COMMENT ON FUNCTION public.set_playlist_author_page_visibility(uuid, uuid, boolean) IS
  'Only a user playlist owner who belongs to the selected author may change its author-page choice.';
REVOKE ALL ON FUNCTION public.set_playlist_author_page_visibility(uuid, uuid, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_playlist_author_page_visibility(uuid, uuid, boolean)
  TO authenticated;

COMMIT;
