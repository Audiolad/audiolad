-- Isolated test DB only. Run after migration; all fixtures are rolled back.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  author_a uuid;
  author_b uuid;
  author_c uuid;
  pl uuid;
  platform_pl uuid;
  n integer;
BEGIN
  INSERT INTO auth.users (id) VALUES (owner_id), (other_id);
  INSERT INTO public.authors (name, slug) VALUES ('Test A', 'app-test-a-' || owner_id) RETURNING id INTO author_a;
  INSERT INTO public.authors (name, slug) VALUES ('Test B', 'app-test-b-' || owner_id) RETURNING id INTO author_b;
  INSERT INTO public.authors (name, slug) VALUES ('Test C', 'app-test-c-' || owner_id) RETURNING id INTO author_c;
  INSERT INTO public.author_members (author_id, user_id, role) VALUES
    (author_a, owner_id, 'owner'), (author_b, owner_id, 'editor'), (author_c, other_id, 'owner');
  INSERT INTO public.playlists (user_id, title, owner_type, visibility)
    VALUES (owner_id, 'Author page smoke', 'user', 'private') RETURNING id INTO pl;
  -- No pre-existing playlist choice is created by default.
  IF EXISTS (SELECT 1 FROM public.author_page_playlists WHERE playlist_id = pl) THEN
    RAISE EXCEPTION 'must default to hidden';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.set_playlist_author_page_visibility(pl, author_a, true);
  PERFORM public.set_playlist_author_page_visibility(pl, author_a, true);
  PERFORM public.set_playlist_author_page_visibility(pl, author_b, true);
  SELECT count(*) INTO n FROM public.author_page_playlists WHERE playlist_id = pl;
  IF n <> 2 THEN RAISE EXCEPTION 'owner must read private choices and multi-author opt-in'; END IF;
  BEGIN
    PERFORM public.set_playlist_author_page_visibility(pl, author_c, true);
    RAISE EXCEPTION 'non-member was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO public.author_page_playlists VALUES (author_c, pl, NULL, now());
    RAISE EXCEPTION 'direct insert was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE public.author_page_playlists SET position = 1 WHERE playlist_id = pl;
    RAISE EXCEPTION 'direct update was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    DELETE FROM public.author_page_playlists WHERE playlist_id = pl;
    RAISE EXCEPTION 'direct delete was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub', other_id::text, true);
  BEGIN
    PERFORM public.set_playlist_author_page_visibility(pl, author_c, true);
    RAISE EXCEPTION 'non-owner was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  SELECT count(*) INTO n FROM public.author_page_playlists WHERE playlist_id = pl;
  IF n <> 0 THEN RAISE EXCEPTION 'other user saw private choices: role %, uid %, RLS %', current_user, auth.uid(), row_security_active('public.author_page_playlists'); END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  SET LOCAL ROLE anon;
  SELECT count(*) INTO n FROM public.author_page_playlists WHERE playlist_id = pl;
  IF n <> 0 THEN RAISE EXCEPTION 'anon saw private choices'; END IF;
  BEGIN
    PERFORM public.set_playlist_author_page_visibility(pl, author_a, true);
    RAISE EXCEPTION 'anon rpc was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  -- Exercise each public-read gate independently.
  UPDATE public.playlists SET visibility = 'public', slug = 'app-smoke-' || pl, published_at = NULL WHERE id = pl;
  SET LOCAL ROLE anon;
  SELECT count(*) INTO n FROM public.author_page_playlists WHERE playlist_id = pl;
  IF n <> 0 THEN RAISE EXCEPTION 'unpublished rows leaked'; END IF;
  RESET ROLE;
  UPDATE public.playlists SET published_at = now() WHERE id = pl;
  SET LOCAL ROLE anon;
  SELECT count(*) INTO n FROM public.author_page_playlists WHERE playlist_id = pl;
  IF n <> 2 THEN RAISE EXCEPTION 'public choices missing'; END IF;
  RESET ROLE;
  UPDATE public.playlists SET visibility = 'private', slug = NULL, published_at = NULL WHERE id = pl;
  SET LOCAL ROLE anon;
  SELECT count(*) INTO n FROM public.author_page_playlists WHERE playlist_id = pl;
  IF n <> 0 THEN RAISE EXCEPTION 'private rows leaked after unpublish'; END IF;
  RESET ROLE;
  UPDATE public.playlists SET visibility = 'public', slug = 'app-smoke-' || pl, published_at = now() WHERE id = pl;
  SET LOCAL ROLE anon;
  SELECT count(*) INTO n FROM public.author_page_playlists WHERE playlist_id = pl;
  IF n <> 2 THEN RAISE EXCEPTION 'stored choices failed to return'; END IF;
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  SET LOCAL ROLE authenticated;
  PERFORM public.set_playlist_author_page_visibility(pl, author_b, false);
  PERFORM public.set_playlist_author_page_visibility(pl, author_b, false);
  RESET ROLE;
  IF (SELECT count(*) FROM public.author_page_playlists WHERE playlist_id = pl) <> 1 THEN
    RAISE EXCEPTION 'unselect must only remove requested author';
  END IF;
  -- Platform creation attribution is not personal playlist ownership.
  INSERT INTO public.playlists (title, owner_type, is_editorial, created_by, visibility)
    VALUES ('Author page platform smoke', 'platform', true, owner_id, 'private') RETURNING id INTO platform_pl;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.set_playlist_author_page_visibility(platform_pl, author_a, false);
    RAISE EXCEPTION 'platform playlist was allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  DELETE FROM public.authors WHERE id = author_a;
  IF EXISTS (SELECT 1 FROM public.author_page_playlists WHERE playlist_id = pl) THEN
    RAISE EXCEPTION 'author cascade failed';
  END IF;
  SET LOCAL ROLE authenticated;
  PERFORM public.set_playlist_author_page_visibility(pl, author_b, true);
  RESET ROLE;
  DELETE FROM public.playlists WHERE id = pl;
  IF EXISTS (SELECT 1 FROM public.author_page_playlists WHERE playlist_id = pl) THEN
    RAISE EXCEPTION 'playlist cascade failed';
  END IF;
  RAISE NOTICE 'AUTHOR_PAGE_PLAYLISTS_SMOKE_PASS';
END;
$$;
ROLLBACK;
