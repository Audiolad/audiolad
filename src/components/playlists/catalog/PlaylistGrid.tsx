"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import PlaylistCard from "@/components/playlists/catalog/PlaylistCard";
import {
  buildPlaylistListingApiUrl,
  buildAuthorPlaylistListingApiUrl,
  type PlaylistListingItem,
  type PlaylistListingQuery,
} from "@/lib/playlists/listing-contract";
import { platformBottomContentPaddingClass } from "@/lib/navigation/bottom-nav";

type PlaylistGridApiUrlBuilder = (
  query: Partial<PlaylistListingQuery> & { cursor?: string | null },
) => string;

type PlaylistGridProps = {
  items: PlaylistListingItem[];
  nextCursor: string | null;
  query: Omit<PlaylistListingQuery, "cursor">;
  isAuthenticated: boolean;
  signInReturnPath: string;
  buildApiUrl?: PlaylistGridApiUrlBuilder;
  ariaLabel?: string;
  source?: "authors";
  removeUnsaved?: boolean;
  emptyContent?: ReactNode;
};

type PlaylistListingResponse = {
  items?: PlaylistListingItem[];
  nextCursor?: string | null;
};

export default function PlaylistGrid({
  items: initialItems,
  nextCursor: initialNextCursor,
  query,
  isAuthenticated,
  signInReturnPath,
  source,
  buildApiUrl = source === "authors" ? buildAuthorPlaylistListingApiUrl : buildPlaylistListingApiUrl,
  ariaLabel = "Каталог плейлистов",
  removeUnsaved = false,
  emptyContent = null,
}: PlaylistGridProps) {
  const [items, setItems] = useState(initialItems);
  const [nextCursor, setNextCursor] = useState(initialNextCursor);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const inFlightRef = useRef(false);

  const loadMore = useCallback(async () => {
    if (!nextCursor || inFlightRef.current) {
      return;
    }

    inFlightRef.current = true;
    setIsLoading(true);
    setLoadError(null);

    try {
      const response = await fetch(
        buildApiUrl({
          ...query,
          cursor: nextCursor,
        }),
        { headers: { Accept: "application/json" } },
      );

      if (!response.ok) {
        throw new Error("playlist_catalog_page_unavailable");
      }

      const payload = (await response.json()) as PlaylistListingResponse;
      const nextItems = Array.isArray(payload.items) ? payload.items : [];

      setItems((current) => {
        const seen = new Set(current.map((item) => item.id));
        return [
          ...current,
          ...nextItems.filter((item) => !seen.has(item.id)),
        ];
      });
      setNextCursor(payload.nextCursor ?? null);
    } catch {
      setLoadError("Не удалось загрузить ещё.");
    } finally {
      inFlightRef.current = false;
      setIsLoading(false);
    }
  }, [buildApiUrl, nextCursor, query]);

  useEffect(() => {
    const node = sentinelRef.current;

    if (!node || !nextCursor) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void loadMore();
        }
      },
      { rootMargin: "480px 0px" },
    );

    observer.observe(node);

    return () => observer.disconnect();
  }, [loadMore, nextCursor]);

  function handleViewerSavedChange(playlistId: string, saved: boolean) {
    if (removeUnsaved && !saved) {
      setItems((current) => current.filter((item) => item.id !== playlistId));
    }
  }

  if (items.length === 0) {
    return emptyContent ? <>{emptyContent}</> : null;
  }

  return (
    <section
      className={`mt-5 min-w-0 pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)] ${source === "authors" ? "" : platformBottomContentPaddingClass}`}
      aria-label={ariaLabel}
    >
      <ul data-playlist-catalog-grid className="catalog-product-grid">
        {items.map((item) => (
          <li key={item.id} className="h-full min-w-0">
            <PlaylistCard
              item={item}
              isAuthenticated={isAuthenticated}
              signInReturnPath={signInReturnPath}
              onViewerSavedChange={
                removeUnsaved
                  ? (saved) => handleViewerSavedChange(item.id, saved)
                  : undefined
              }
            />
          </li>
        ))}
      </ul>

      <div ref={sentinelRef} aria-hidden="true" className="h-px" />

      {nextCursor ? (
        <div className="mt-5 flex justify-center">
          <button
            type="button"
            onClick={() => void loadMore()}
            disabled={isLoading}
            className="inline-flex min-h-11 items-center rounded-full border border-[#ddcfef] bg-white px-5 py-2 text-sm font-medium text-[#7042c5] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7042c5] disabled:opacity-60"
          >
            {isLoading ? "Загрузка…" : "Загрузить ещё"}
          </button>
        </div>
      ) : null}

      {loadError ? (
        <p className="mt-3 text-center text-sm text-[#b42318]">{loadError}</p>
      ) : null}
    </section>
  );
}
