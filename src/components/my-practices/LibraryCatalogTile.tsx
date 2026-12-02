"use client";

import { useRef, useState } from "react";

import AddToPlaylistSheet from "@/components/playlists/AddToPlaylistSheet";
import CatalogProductGridCard from "@/components/products/CatalogProductGridCard";
import { unifiedCatalogEntryToCatalogCard } from "@/lib/library/unified-catalog-card";
import type { UnifiedCatalogLibraryEntry } from "@/lib/library/unified-entry";

type LibraryCatalogTileProps = {
  entry: UnifiedCatalogLibraryEntry;
  highlighted?: boolean;
  onHeartSavedChange?: (saved: boolean) => void;
};

export default function LibraryCatalogTile({
  entry,
  highlighted = false,
  onHeartSavedChange,
}: LibraryCatalogTileProps) {
  const card = unifiedCatalogEntryToCatalogCard(entry);
  const [sheetOpen, setSheetOpen] = useState(false);
  const playlistButtonRef = useRef<HTMLButtonElement | null>(null);

  return (
    <div
      data-library-catalog-tile
      data-library-highlighted={highlighted ? "true" : "false"}
      className={
        highlighted ? "rounded-[20px] ring-2 ring-[#7042c5]/30" : undefined
      }
    >
      <CatalogProductGridCard
        product={card}
        isAuthenticated
        signInReturnPath="/my-practices"
        playback={entry.canListen ? "default" : "none"}
        onHeartSavedChange={onHeartSavedChange}
      />
      {entry.practice ? (
        <>
          <button
            ref={playlistButtonRef}
            type="button"
            aria-haspopup="dialog"
            aria-label={`Добавить «${entry.title}» в свой плейлист`}
            className="mt-2 inline-flex min-h-11 w-full items-center justify-center rounded-full border border-[#ddcfef] px-3 text-sm font-medium text-[#7042c5] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7042c5]"
            onClick={() => setSheetOpen(true)}
          >
            В плейлист
          </button>
          <AddToPlaylistSheet
            practiceId={entry.practiceId}
            practiceTitle={entry.title}
            open={sheetOpen}
            onClose={() => {
              setSheetOpen(false);
              queueMicrotask(() => playlistButtonRef.current?.focus());
            }}
          />
        </>
      ) : null}
    </div>
  );
}
