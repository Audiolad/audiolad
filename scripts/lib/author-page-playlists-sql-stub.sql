-- Minimal dependencies for a fresh, disposable local PostgreSQL cluster only.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
GRANT USAGE ON SCHEMA public, auth TO anon, authenticated;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE TABLE public.authors (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, slug text);
CREATE TABLE public.author_members (
  author_id uuid REFERENCES public.authors(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id), role text DEFAULT 'owner',
  PRIMARY KEY (author_id, user_id)
);
CREATE TABLE public.playlists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES auth.users(id),
  title text, is_editorial boolean DEFAULT false, created_by uuid, owner_type text DEFAULT 'user', visibility text DEFAULT 'private',
  slug text, published_at timestamptz
);
ALTER TABLE public.playlists ENABLE ROW LEVEL SECURITY;
CREATE POLICY playlist_read ON public.playlists FOR SELECT TO anon, authenticated
  USING (visibility = 'public' OR user_id = auth.uid());
ALTER TABLE public.author_members ENABLE ROW LEVEL SECURITY;
CREATE POLICY member_read ON public.author_members FOR SELECT TO authenticated
  USING (user_id = auth.uid());
GRANT SELECT ON public.playlists, public.author_members TO anon, authenticated;
