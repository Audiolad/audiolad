import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toPlaylistListingItem, type PlaylistListingItem } from "@/lib/playlists/listing-contract";
import { loadPlaylistListingAccessByIds, signPlaylistListingCovers, type PlaylistCatalogRow } from "@/lib/playlists/listing";
import { createSupabasePlaylistSavesStore } from "@/lib/playlists/playlist-saves";

export async function loadAuthorPagePlaylists(
  supabase: SupabaseClient, authorId: string, authorName: string, userId: string | null,
): Promise<PlaylistListingItem[]> {
  const { data, error } = await supabase.from("author_page_playlists")
    .select("position, created_at, playlist_id, playlists!inner(id, title, slug, visibility, published_at, cover_path, items_count, duration_seconds, saves_count)")
    .eq("author_id", authorId)
    .eq("playlists.visibility", "public")
    .not("playlists.published_at", "is", null).not("playlists.slug", "is", null)
    .order("position", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: false }).order("playlist_id", { ascending: true });
  if (error) {
    console.error("author_page_playlists_load_error", error.code);
    return [];
  }
  const rows = (data ?? []).flatMap((entry) => {
    const row = Array.isArray(entry.playlists) ? entry.playlists[0] : entry.playlists;
    // Explicit read gate also applies to the owner, whose RLS can read private choices.
    return row?.visibility === "public" && row.published_at && row.slug?.trim() ? [row] : [];
  });
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id);
  const [covers, access, saved] = await Promise.all([
    signPlaylistListingCovers(rows as PlaylistCatalogRow[]),
    loadPlaylistListingAccessByIds(supabase, ids),
    userId ? createSupabasePlaylistSavesStore(supabase).listSavedPlaylistIds(userId, ids).catch(() => {
      console.error("author_page_playlist_saves_load_error");
      return [] as string[];
    }) : Promise.resolve([]),
  ]);
  const savedIds = new Set(saved);
  return rows.map((row) => toPlaylistListingItem({
    source: { ...row, slug: row.slug!, coverUrl: row.cover_path ? covers.get(row.cover_path) ?? null : null },
    creator: authorName, access: access.get(row.id) ?? "mixed", viewer: { saved: savedIds.has(row.id), playing: false },
  }));
}
