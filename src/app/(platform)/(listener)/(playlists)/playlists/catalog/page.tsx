import Link from "next/link";

import PlaylistCatalogSearch from "@/components/playlists/catalog/PlaylistCatalogSearch";
import PlaylistGrid from "@/components/playlists/catalog/PlaylistGrid";
import { buildAuthRouteHref } from "@/lib/auth/routes";
import { loadPlaylistCatalogPage } from "@/lib/playlists/catalog-page";
import { PLAYLIST_CATALOG_SIGN_IN_RETURN_PATH } from "@/lib/playlists/catalog-save";
import { resolvePlaylistCatalogActiveTopicKey } from "@/lib/playlists/listing-filters";

export const dynamic = "force-dynamic";

type PlaylistCatalogPageProps = {
  searchParams: Promise<{
    q?: string;
    topic?: string;
    access?: string;
    sort?: string;
    cursor?: string;
    limit?: string;
  }>;
};

export default async function PlaylistCatalogPage({
  searchParams,
}: PlaylistCatalogPageProps) {
  const params = await searchParams;
  const { query, listing, authorListing, isAuthenticated } =
    await loadPlaylistCatalogPage(params);
  const isSearchActive = query.q.length > 0;
  const activeTopicKey = resolvePlaylistCatalogActiveTopicKey(query.topic);

  return (
    <>
      <h1 className="sr-only">Каталог плейлистов</h1>

      <PlaylistCatalogSearch
        query={query.q}
        sort={query.sort}
        topic={activeTopicKey}
      />

      <nav
        aria-label="Личные плейлисты"
        className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center"
      >
        <Link
          href={
            isAuthenticated
              ? "/playlists?create=1"
              : buildAuthRouteHref("/auth/sign-in", "/playlists?create=1")
          }
          className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#7042c5] px-5 py-3 text-sm font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7042c5]"
        >
          Создать свой плейлист
        </Link>
        <Link
          href="/playlists"
          className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#ddcfef] px-5 py-3 text-sm font-semibold text-[#7042c5] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7042c5]"
        >
          Мои плейлисты
        </Link>
      </nav>

      <div className="listener-playlists-catalog-content">
        {authorListing.items.length > 0 ? (
          <section aria-labelledby="author-playlists-heading" className="mt-6">
            <h2 id="author-playlists-heading" className="text-xl font-semibold">Плейлисты авторов</h2>
            <PlaylistGrid
              key={`authors:${query.q}:${activeTopicKey ?? ""}`}
              items={authorListing.items}
              nextCursor={authorListing.nextCursor}
              query={{ ...query, sort: "newest", limit: 12 }}
              source="authors"
              ariaLabel="Плейлисты авторов"
              isAuthenticated={isAuthenticated}
              signInReturnPath={PLAYLIST_CATALOG_SIGN_IN_RETURN_PATH}
            />
          </section>
        ) : null}
        <h2 className="mt-6 text-xl font-semibold">Плейлисты АудиоЛада</h2>
        {listing.items.length === 0 ? (
          <section className="mt-8">
            <p className="text-[15px] font-medium text-[#5f3f9d]">
              {activeTopicKey
                ? "В этой теме пока нет плейлистов."
                : isSearchActive
                  ? "Ничего не нашлось"
                  : "Пока нет плейлистов в витрине."}
            </p>
          </section>
        ) : (
          <PlaylistGrid
            key={`${query.q}:${query.sort}:${activeTopicKey ?? ""}`}
            items={listing.items}
            nextCursor={listing.nextCursor}
            query={query}
            isAuthenticated={isAuthenticated}
            signInReturnPath={PLAYLIST_CATALOG_SIGN_IN_RETURN_PATH}
          />
        )}
      </div>
    </>
  );
}
