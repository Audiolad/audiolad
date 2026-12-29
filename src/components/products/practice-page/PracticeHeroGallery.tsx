"use client";

import {
  useCallback,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import { ResponsiveCoverImage } from "@/components/images/ResponsiveImage";
import ProductAddToPlaylistButton from "@/components/playlists/ProductAddToPlaylistButton";
import CatalogProductHeartButton from "@/components/products/CatalogProductHeartButton";
import type { CatalogListingItem } from "@/lib/catalog/listing-contract";
import {
  buildCoverFirstHeroSlides,
  buildWindowedHeroDots,
  shouldRenderProductHeroSlider,
} from "@/lib/catalog/product-hero-gallery";
import type { CatalogSlide } from "@/lib/catalog/dto";

import PracticeProductShareButton from "./PracticeProductShareButton";
import type { PracticePageCoverData } from "./types";

type PracticeHeroGalleryProps = {
  cover: PracticePageCoverData;
  desktopCover?: PracticePageCoverData;
  slides: readonly CatalogSlide[];
  priority?: boolean;
  showMobileDots?: boolean;
  heartProduct?: CatalogListingItem | null;
  isAuthenticated?: boolean;
  signInReturnPath?: string;
  shareTitle?: string;
  sharePath?: string;
  shareSubtitle?: string | null;
  /** Web product pages keep the playlist button. Mini-app hosts can hide it. */
  showAddToPlaylist?: boolean;
  /** Replaces the default heart when the host has its own save flow. */
  heartControl?: ReactNode;
  /** Replaces the web share button when the host has its own share flow. */
  shareControl?: ReactNode;
};

function PracticeHeroCoverPicture({
  cover,
  desktopCover,
  alt,
  priority,
  className,
  draggable,
}: {
  cover: PracticePageCoverData;
  desktopCover?: PracticePageCoverData;
  alt: string;
  priority?: boolean;
  className: string;
  draggable?: boolean;
}) {
  const image = (
    <ResponsiveCoverImage
      src={cover.responsive.src ?? cover.displayUrl}
      alt={alt}
      manifest={cover.responsive.manifest}
      srcSet={cover.responsive.srcSet}
      sizes={
        cover.responsive.srcSet
          ? desktopCover
            ? "(min-width: 1280px) 360px, 100vw"
            : cover.responsive.sizes
          : undefined
      }
      displayWidth={cover.displayWidth}
      priority={priority}
      draggable={draggable}
      className={className}
    />
  );

  if (!desktopCover?.displayUrl && !desktopCover?.responsive.srcSet) {
    return image;
  }

  const desktopSrcSet =
    desktopCover.responsive.srcSet ?? desktopCover.displayUrl ?? undefined;

  if (!desktopSrcSet) {
    return image;
  }

  return (
    <picture>
      <source
        media="(min-width: 1280px)"
        srcSet={desktopSrcSet}
        sizes={desktopCover.responsive.sizes || "(min-width: 1280px) 360px"}
      />
      {image}
    </picture>
  );
}

export default function PracticeHeroGallery({
  cover,
  desktopCover,
  slides,
  priority = false,
  showMobileDots = true,
  heartProduct = null,
  isAuthenticated = false,
  signInReturnPath = "/catalog",
  shareTitle = "",
  sharePath = "",
  shareSubtitle = null,
  showAddToPlaylist = true,
  heartControl = null,
  shareControl = null,
}: PracticeHeroGalleryProps) {
  const pages = buildCoverFirstHeroSlides(
    { displayUrl: cover.displayUrl, alt: cover.alt },
    slides,
  );
  const showSlider = shouldRenderProductHeroSlider(pages);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startScroll: number;
  } | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const syncIndex = useCallback(() => {
    const node = scrollerRef.current;

    if (!node || node.clientWidth <= 0) {
      return;
    }

    const nextIndex = Math.round(node.scrollLeft / node.clientWidth);
    setActiveIndex(Math.min(pages.length - 1, Math.max(0, nextIndex)));
  }, [pages.length]);

  const scrollToIndex = useCallback((index: number) => {
    const node = scrollerRef.current;
    const next = Math.min(pages.length - 1, Math.max(0, index));

    if (!node) {
      return;
    }

    node.scrollTo({
      left: next * node.clientWidth,
      behavior: "smooth",
    });
  }, [pages.length]);

  const handlePointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "touch") {
      return;
    }

    const node = scrollerRef.current;

    if (!node) {
      return;
    }

    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startScroll: node.scrollLeft,
    };
    node.setPointerCapture(event.pointerId);
  }, []);

  const handlePointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const node = scrollerRef.current;

    if (!drag || !node || event.pointerId !== drag.pointerId) {
      return;
    }

    node.scrollLeft = drag.startScroll - (event.clientX - drag.startX);
  }, []);

  const stopDrag = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const node = scrollerRef.current;

    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }

    dragRef.current = null;

    if (node?.hasPointerCapture(event.pointerId)) {
      node.releasePointerCapture(event.pointerId);
    }

    syncIndex();
  }, [syncIndex]);

  const share = shareControl ?? (sharePath ? (
    <PracticeProductShareButton
      title={shareTitle}
      path={sharePath}
      subtitle={shareSubtitle}
    />
  ) : null);
  const heart = heartControl ?? (heartProduct ? (
    <CatalogProductHeartButton
      product={heartProduct}
      isAuthenticated={isAuthenticated}
      signInReturnPath={signInReturnPath}
      className="relative"
    />
  ) : null);
  const coverActions =
    heart || share ? (
      <div
        data-practice-hero-cover-actions
        className="absolute top-2 right-2 z-10 flex items-center gap-1.5"
      >
        {heart}
        {showAddToPlaylist && heartProduct ? (
          <ProductAddToPlaylistButton
            practiceId={heartProduct.id}
            practiceTitle={shareTitle}
            isAuthenticated={isAuthenticated}
            signInReturnPath={signInReturnPath}
          />
        ) : null}
        {share}
      </div>
    ) : null;

  if (!showSlider) {
    return (
      <div className="featured-card__cover relative">
        {cover.displayUrl ? (
          <PracticeHeroCoverPicture
            cover={cover}
            desktopCover={desktopCover}
            alt={cover.alt}
            priority={priority}
            className="h-full w-full rounded-none"
          />
        ) : (
          <div
            className={`flex h-full w-full items-center justify-center bg-gradient-to-br ${cover.gradient}`}
          >
            <span className="text-[90px] text-white">{cover.symbol}</span>
          </div>
        )}
        {coverActions}
      </div>
    );
  }

  const dots = showMobileDots ? (
    <div
      data-practice-hero-dots
      data-practice-hero-dots-total={pages.length}
      data-practice-hero-dots-active={activeIndex}
      className="practice-hero-dots"
      aria-hidden="true"
    >
      {buildWindowedHeroDots(activeIndex, pages.length).map((dot) => (
        <span
          key={dot.index}
          data-practice-hero-dot={dot.index}
          data-practice-hero-dot-active={dot.active ? "true" : "false"}
          className={
            dot.active
              ? "practice-hero-dot practice-hero-dot--active"
              : dot.edge
                ? "practice-hero-dot practice-hero-dot--edge"
                : "practice-hero-dot"
          }
        />
      ))}
    </div>
  ) : null;

  const gallery = (
    <div
      data-practice-hero-gallery
      data-practice-hero-gallery-count={slides.length}
      className="featured-card__cover relative"
    >
      <div
        ref={scrollerRef}
        data-practice-hero-slider
        className="practice-hero-gallery"
        onScroll={syncIndex}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={stopDrag}
        onPointerCancel={stopDrag}
      >
        {pages.map((page, index) => (
          <div
            key={page.id}
            data-practice-hero-slide={page.type}
            className="practice-hero-gallery-slide"
          >
            {page.type === "cover" && page.src ? (
              <PracticeHeroCoverPicture
                cover={cover}
                desktopCover={desktopCover}
                alt={page.alt}
                priority={priority && index === 0}
                draggable={false}
                className="h-full w-full rounded-none"
              />
            ) : page.type === "cover" ? (
              <div className="flex h-full w-full items-center justify-center">
                <span className="text-[90px] text-white">{cover.symbol}</span>
              </div>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={page.src}
                alt={page.alt}
                className="h-full w-full rounded-none"
                draggable={false}
              />
            )}
          </div>
        ))}
      </div>

      <button
        type="button"
        aria-label="Предыдущий слайд"
        data-practice-hero-gallery-prev
        className="absolute top-1/2 left-1.5 z-10 hidden h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-white/80 text-lg leading-none text-[#7042c5] shadow-[0_4px_10px_rgba(91,62,145,0.12)] sm:inline-flex focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7042c5] disabled:opacity-40"
        onClick={() => scrollToIndex(activeIndex - 1)}
        disabled={activeIndex === 0}
      >
        ‹
      </button>
      <button
        type="button"
        aria-label="Следующий слайд"
        data-practice-hero-gallery-next
        className="absolute top-1/2 right-1.5 z-10 hidden h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-white/80 text-lg leading-none text-[#7042c5] shadow-[0_4px_10px_rgba(91,62,145,0.12)] sm:inline-flex focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7042c5] disabled:opacity-40"
        onClick={() => scrollToIndex(activeIndex + 1)}
        disabled={activeIndex >= pages.length - 1}
      >
        ›
      </button>

      <p
        data-practice-hero-gallery-counter
        className="pointer-events-none absolute right-2 bottom-2 z-10 text-[11px] tabular-nums text-[#25135c]/70"
      >
        {activeIndex + 1} / {pages.length}
      </p>

      {coverActions}
    </div>
  );

  if (!showMobileDots) {
    return gallery;
  }

  return <div className="practice-hero-media">{gallery}{dots}</div>;
}
