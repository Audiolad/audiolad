import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  applyPlaylistListingSavedState,
  PLAYLIST_CATALOG_LISTING_SELECT,
  buildPlaylistListingSearchOrFilter,
  matchesPlaylistListingAccessFilter,
  loadPlaylistListingAccessByIds,
  mapPlaylistCatalogRowToCandidate,
  signPlaylistListingCovers,
  toPublicPlaylistListingItem,
  type PlaylistCatalogRow,
} from "@/lib/playlists/listing";
import {
  decodePlaylistListingCursor,
  encodePlaylistListingCursor,
  type PlaylistListingAccess,
  type PlaylistListingQuery,
  type PlaylistListingResult,
} from "@/lib/playlists/listing-contract";
import {
  listPlaylistTopicKeysByPlaylistIds,
  normalizePlaylistTopicKeys,
} from "@/lib/playlists/playlist-topics";
import { createSupabasePlaylistSavesStore } from "@/lib/playlists/playlist-saves";
import { chunkIds } from "@/lib/supabase/chunk";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

type Membership = { user_id: string; author_id: string };
type AuthorPlaylistRow = PlaylistCatalogRow & { user_id: string; owner_type: string };
type PublicAuthor = { id: string; name: string; slug: string };

export function isAuthorPlaylist(
  row: AuthorPlaylistRow,
  memberships: Membership[],
): boolean {
  return (
    row.owner_type === "user" && row.is_editorial === false &&
    row.visibility === "public" && Boolean(row.published_at) &&
    Boolean(row.slug?.trim()) &&
    memberships.some((member) => member.user_id === row.user_id)
  );
}

/** Prefer the sole item author if a membership exists; otherwise most published
 * products among the owner's memberships. Equal counts use author ID ascending.
 * Only public display fields leave this resolver; memberships never leave server.
 */
export function resolveAuthorPlaylistCreator(
  authorIds: string[],
  itemAuthorIds: string[],
  authors: PublicAuthor[],
  publishedCounts: ReadonlyMap<string, number>,
): Pick<PublicAuthor, "name" | "slug"> | null {
  const itemAuthors = [...new Set(itemAuthorIds)];
  const preferred = itemAuthors.length === 1 ? itemAuthors[0] : null;
  const eligible = authors.filter((author) => authorIds.includes(author.id) && author.name.trim() && author.slug.trim());
  eligible.sort((a, b) => {
    if (a.id === preferred) return -1;
    if (b.id === preferred) return 1;
    return (publishedCounts.get(b.id) ?? 0) - (publishedCounts.get(a.id) ?? 0) || a.id.localeCompare(b.id);
  });
  const author = eligible[0];
  return author ? { name: author.name, slug: author.slug } : null;
}

export async function listAuthorPlaylists(
  supabase: SupabaseClient,
  query: PlaylistListingQuery,
  options: { serviceClient?: SupabaseClient; userId?: string | null } = {},
): Promise<PlaylistListingResult> {
  const empty = { items: [], nextCursor: null };
  try {
    // author_members RLS hides other owners even from authenticated readers.
    // Service role is restricted to this lookup; all public content uses RLS.
    const service = options.serviceClient ?? createServiceRoleClient();
    const memberships: Membership[] = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await service.from("author_members")
        .select("user_id, author_id").order("user_id").order("author_id")
        .range(offset, offset + 999);
      if (error) throw error;
      memberships.push(...(data ?? []));
      if ((data?.length ?? 0) < 1000) break;
    }
    const ownerIds = [...new Set(memberships.map((member) => member.user_id))];
    if (!ownerIds.length) return empty;

    const topicKeys = normalizePlaylistTopicKeys(query.topic);
    const search = buildPlaylistListingSearchOrFilter(query.q);
    const cursor = decodePlaylistListingCursor(query.cursor);
    // playlist_topics RLS only exposes topics of listed (listed_at NOT NULL)
    // playlists, so topic filtering and topic hydration for author playlists
    // use the service client. Only playlist_id and public topic keys are read.
    // All candidates are read (paged) and filtered/paginated in memory so that
    // topic and access filters never break the keyset order.
    const candidates: AuthorPlaylistRow[] = [];
    for (const owners of chunkIds(ownerIds)) {
      for (let offset = 0; ; offset += 1000) {
        let request = supabase.from("playlists")
          .select(`${PLAYLIST_CATALOG_LISTING_SELECT}, user_id, owner_type`)
          .eq("owner_type", "user").eq("is_editorial", false)
          .eq("visibility", "public").not("published_at", "is", null)
          .not("slug", "is", null).neq("slug", "")
          .in("user_id", owners);
        if (search) request = request.or(search);
        const { data, error } = await request.order("published_at", { ascending: false })
          .order("id", { ascending: false }).range(offset, offset + 999);
        if (error) throw error;
        candidates.push(...((data ?? []) as unknown as AuthorPlaylistRow[]));
        if ((data?.length ?? 0) < 1000) break;
      }
    }
    let eligible = candidates.filter((row) => isAuthorPlaylist(row, memberships));
    eligible.sort((a, b) => Date.parse(b.published_at!) - Date.parse(a.published_at!) || b.id.localeCompare(a.id));
    const seen = new Set<string>();
    eligible = eligible.filter((row) => (seen.has(row.id) ? false : (seen.add(row.id), true)));

    const eligibleIds = eligible.map((row) => row.id);
    const topicsById = new Map<string, string[]>();
    for (const ids of chunkIds(eligibleIds)) {
      const part = await listPlaylistTopicKeysByPlaylistIds(service, ids);
      for (const [playlistId, keys] of part) topicsById.set(playlistId, keys);
    }
    if (topicKeys.length) {
      eligible = eligible.filter((row) =>
        (topicsById.get(row.id) ?? []).some((key) => topicKeys.includes(key)),
      );
    }

    // playlist_items responses are capped at 1000 rows and a playlist holds up
    // to 100 items, so hydrate access in small batches to avoid truncation.
    const accessByAll = new Map<string, PlaylistListingAccess>();
    for (const ids of chunkIds(eligible.map((row) => row.id), 8)) {
      const part = await loadPlaylistListingAccessByIds(supabase, ids);
      for (const [playlistId, access] of part) accessByAll.set(playlistId, access);
    }
    if (query.access !== "all") {
      eligible = eligible.filter((row) =>
        matchesPlaylistListingAccessFilter(
          { access: accessByAll.get(row.id) ?? "mixed" },
          query.access,
        ),
      );
    }

    if (cursor) {
      eligible = eligible.filter((row) => {
        const ms = Date.parse(row.published_at ?? "");
        if (!Number.isFinite(ms)) return false;
        return ms < cursor.listedAtMs || (ms === cursor.listedAtMs && row.id < cursor.id);
      });
    }

    const rows = eligible.slice(0, 12);
    if (!rows.length) return empty;
    const last = rows[rows.length - 1];
    const nextCursor = eligible.length > 12
      ? encodePlaylistListingCursor(Date.parse(last.published_at!), last.id) : null;
    const pageIds = rows.map((row) => row.id);
    const pageOwners = new Set(rows.map((row) => row.user_id));
    const pageMemberships = memberships.filter((member) => pageOwners.has(member.user_id));
    const authorIds = [...new Set(pageMemberships.map((member) => member.author_id))];
    const authors: PublicAuthor[] = [];
    const publishedCounts = new Map<string, number>();
    for (const ids of chunkIds(authorIds)) {
      const { data, error } = await supabase.from("authors").select("id, name, slug").in("id", ids);
      if (error) throw error;
      authors.push(...(data ?? []));
    }
    const ambiguousAuthorIds = new Set<string>();
    for (const ownerId of pageOwners) {
      const ids = pageMemberships.filter((member) => member.user_id === ownerId)
        .map((member) => member.author_id);
      if (ids.length > 1) ids.forEach((id) => ambiguousAuthorIds.add(id));
    }
    for (const author of authors.filter((item) => ambiguousAuthorIds.has(item.id))) {
      const { count, error } = await supabase.from("practices")
        .select("id", { count: "exact", head: true }).eq("author_id", author.id)
        .eq("status", "published").eq("business_only", false);
      if (error) throw error;
      publishedCounts.set(author.id, count ?? 0);
    }
    const itemAuthors = new Map<string, string[]>();
    // Personal playlists have at most 100 items. Eight IDs keep each response
    // below PostgREST's 1000-row cap, including a full 12-card page.
    for (const ids of chunkIds(pageIds, 8)) {
      const { data: itemRows, error: itemsError } = await supabase
        .from("playlist_items")
        .select("playlist_id, practices!inner(author_id)").in("playlist_id", ids);
      if (itemsError) throw itemsError;
      for (const item of itemRows ?? []) {
        const practices = Array.isArray(item.practices) ? item.practices : [item.practices];
        for (const practice of practices) {
          if (practice?.author_id) {
            const current = itemAuthors.get(item.playlist_id) ?? [];
            current.push(practice.author_id);
            itemAuthors.set(item.playlist_id, current);
          }
        }
      }
    }
    const covers = await signPlaylistListingCovers(rows);
    const access = accessByAll;
    const topics = topicsById;
    const items = rows.flatMap((row) => {
      const creator = resolveAuthorPlaylistCreator(
        pageMemberships.filter((member) => member.user_id === row.user_id).map((member) => member.author_id),
        itemAuthors.get(row.id) ?? [], authors, publishedCounts,
      );
      if (!creator) return [];
      const item = mapPlaylistCatalogRowToCandidate({ ...row, listed_at: row.published_at }, {
        coverUrl: row.cover_path ? covers.get(row.cover_path) ?? null : null,
        access: access.get(row.id) ?? "mixed", topics: topics.get(row.id) ?? [],
      });
      return item ? [{ ...toPublicPlaylistListingItem(item), creator: creator.name }] : [];
    });
    const userId = options.userId !== undefined ? options.userId : (await supabase.auth.getUser()).data.user?.id;
    const savedIds = userId ? await createSupabasePlaylistSavesStore(supabase).listSavedPlaylistIds(userId, pageIds) : [];
    return { items: applyPlaylistListingSavedState(items, new Set(savedIds)), nextCursor };
  } catch {
    // Do not log service rows, owner IDs, credentials or PostgREST request data.
    console.error("playlist_author_listing_unavailable");
    return empty;
  }
}
