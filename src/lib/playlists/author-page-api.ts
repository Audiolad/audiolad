import type { SupabaseClient } from "@supabase/supabase-js";
import { isUuid } from "@/lib/playlists/validation";

export type PlaylistAuthorPageChoice = { id: string; name: string; show: boolean };

export function parseAuthorPageChoice(body: unknown): { authorId: string; show: boolean } | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const value = body as Record<string, unknown>;
  if (Object.keys(value).some((key) => key !== "authorId" && key !== "show") ||
      typeof value.authorId !== "string" || !isUuid(value.authorId) || typeof value.show !== "boolean") return null;
  return { authorId: value.authorId, show: value.show };
}

export async function handlePlaylistAuthorPages(request: Request, id: string, supabase: SupabaseClient) {
  const fail = (error: string, status: number) => Response.json({ error }, { status });
  const reply = (value: unknown) => Response.json(value, { headers: { "Cache-Control": "private, no-store" } });
  if (!isUuid(id)) return fail("not_found", 404);
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return fail("unauthorized", 401);
  const { data: playlist, error: playlistError } = await supabase.from("playlists")
    .select("id").eq("id", id).eq("user_id", user.id).eq("owner_type", "user").maybeSingle();
  if (playlistError) return fail("internal_error", 500);
  if (!playlist) return fail("not_found", 404);

  if (request.method === "PATCH") {
    let body: unknown;
    try { body = await request.json(); } catch { return fail("invalid_request", 400); }
    const parsed = parseAuthorPageChoice(body);
    if (!parsed) return fail("invalid_request", 400);
    const { data: member, error: memberError } = await supabase.from("author_members")
      .select("author_id").eq("user_id", user.id).eq("author_id", parsed.authorId).maybeSingle();
    if (memberError) return fail("internal_error", 500);
    if (!member) return fail("forbidden", 403);
    const { error } = await supabase.rpc("set_playlist_author_page_visibility", {
      p_playlist_id: id, p_author_id: parsed.authorId, p_show: parsed.show,
    });
    if (error) return fail(error.code === "42501" ? "forbidden" : "internal_error", error.code === "42501" ? 403 : 500);
    return reply({ ok: true });
  }

  const { data: members, error: memberError } = await supabase.from("author_members")
    .select("author_id, authors!inner(id, name)").eq("user_id", user.id);
  if (memberError) return fail("internal_error", 500);
  if (!members?.length) return reply({ authors: [] });
  const { data: choices, error: choicesError } = await supabase.from("author_page_playlists")
    .select("author_id").eq("playlist_id", id);
  if (choicesError) return fail("internal_error", 500);
  const selected = new Set((choices ?? []).map((row) => row.author_id));
  const authors: PlaylistAuthorPageChoice[] = (members ?? []).flatMap((row) => {
    const author = Array.isArray(row.authors) ? row.authors[0] : row.authors;
    return author ? [{ id: author.id, name: author.name, show: selected.has(author.id) }] : [];
  });
  authors.sort((a, b) => a.name.localeCompare(b.name, "ru") || a.id.localeCompare(b.id));
  return reply({ authors });
}
