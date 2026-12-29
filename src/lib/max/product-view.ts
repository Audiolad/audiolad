import { readMaxProductShareUrl } from "@/lib/max/share-product";
import { readMiniAppNextStep, type MiniAppNextStep } from "@/lib/mini-app/next-step";

export type MaxProductGallerySlide = {
  id: string;
  image_url: string;
  alt: string;
};

export type MaxProductRecommendationView = {
  authorSlug: string;
  slug: string;
  title: string;
  subtitle: string | null;
  authorName: string | null;
  formatLabel: string;
  coverUrl: string | null;
  priceLabel: string;
  isFree: boolean;
  durationLabel: string | null;
};

export type MaxProductRatingView = {
  enabled: boolean;
  aggregate: {
    totalStars: number;
    ratingCount: number;
  };
  guestCollect?: boolean;
};

export type MaxProductContentTrack = {
  audioItemId: string;
  title: string;
  position: number;
  durationSeconds: number | null;
};

export type MaxProductDetailView = {
  /** MAX mini-app deep link for this product; null hides the share action. */
  shareUrl: string | null;
  /** Practice UUID for the library heart. Null hides the heart. */
  practiceId: string | null;
  isSaved: boolean;
  title: string;
  subtitle: string | null;
  formatLabel: string;
  coverUrl: string | null;
  metaLine: string | null;
  priceLabel: string;
  /** Pre-sale price label. Null when the listing has no compare-at price. */
  compareAtPriceLabel: string | null;
  /** Server listing price in kopecks, for the checkout expected-amount guard. */
  priceMinor: number | null;
  /** Calendar sale end, same instant the web product page prints after «Акция до». */
  promotionEndsAt: string | null;
  isFree: boolean;
  /** Linked listener already has full listen access. Guests stay false. */
  owned: boolean;
  qualifiedListenCount: number;
  gallery: MaxProductGallerySlide[];
  topics: Array<{ key: string; title: string }>;
  contents: MaxProductContentTrack[];
  recommendationsTitle: string;
  recommendations: MaxProductRecommendationView[];
  rating: MaxProductRatingView;
  appreciation: { authorName: string } | null;
  /** Author-saved «Следующий шаг» (audio_post only); null hides the block. */
  nextStep: MiniAppNextStep | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function readNullableString(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value === "string") return value;
  return undefined;
}

export function readMaxProductDetail(value: unknown): MaxProductDetailView | null {
  if (!isRecord(value)) return null;
  const title = readString(value.title);
  const formatLabel = readString(value.formatLabel);
  const priceLabel = readString(value.priceLabel);
  const recommendationsTitle = readString(value.recommendationsTitle);
  const subtitle = readNullableString(value.subtitle);
  const coverUrl = readNullableString(value.coverUrl);
  const metaLine = readNullableString(value.metaLine);
  if (
    !title ||
    formatLabel === null ||
    !priceLabel ||
    !recommendationsTitle ||
    subtitle === undefined ||
    coverUrl === undefined ||
    metaLine === undefined ||
    typeof value.isFree !== "boolean" ||
    !Array.isArray(value.gallery) ||
    !Array.isArray(value.topics) ||
    !Array.isArray(value.contents) ||
    !Array.isArray(value.recommendations) ||
    "description" in value ||
    "usageItems" in value ||
    "faqItems" in value ||
    "relatedListens" in value ||
    "seoTitle" in value ||
    "seoDescription" in value
  ) {
    return null;
  }

  const gallery = value.gallery.flatMap((slide) => {
    if (!isRecord(slide)) return [];
    const id = readString(slide.id);
    const imageUrl = readString(slide.image_url);
    const alt = readString(slide.alt);
    if (!id || imageUrl === null || alt === null) return [];
    return [{ id, image_url: imageUrl, alt }];
  });
  if (gallery.length !== value.gallery.length) return null;

  const topics = value.topics.flatMap((topic) => {
    if (!isRecord(topic)) return [];
    const key = readString(topic.key);
    const topicTitle = readString(topic.title);
    if (!key || !topicTitle) return [];
    return [{ key, title: topicTitle }];
  });
  if (topics.length !== value.topics.length) return null;

  const contents = value.contents.flatMap((track) => {
    if (!isRecord(track)) return [];
    const audioItemId = readString(track.audioItemId)?.trim() ?? "";
    const trackTitle = readString(track.title);
    const position = track.position;
    const durationSeconds = track.durationSeconds;
    if (!audioItemId || !trackTitle || typeof position !== "number") return [];
    if (durationSeconds !== null && typeof durationSeconds !== "number") return [];
    return [{
      audioItemId,
      title: trackTitle,
      position,
      durationSeconds: durationSeconds === null ? null : durationSeconds,
    }];
  });
  if (contents.length !== value.contents.length) return null;

  const recommendations = value.recommendations.flatMap((item) => {
    if (!isRecord(item)) return [];
    const authorSlug = readString(item.authorSlug);
    const slug = readString(item.slug);
    const itemTitle = readString(item.title);
    const itemFormat = readString(item.formatLabel);
    const itemPrice = readString(item.priceLabel);
    const itemSubtitle = readNullableString(item.subtitle);
    const authorName = readNullableString(item.authorName);
    const itemCover = readNullableString(item.coverUrl);
    const durationLabel = readNullableString(item.durationLabel);
    if (
      !authorSlug ||
      !slug ||
      !itemTitle ||
      itemFormat === null ||
      !itemPrice ||
      itemSubtitle === undefined ||
      authorName === undefined ||
      itemCover === undefined ||
      durationLabel === undefined ||
      typeof item.isFree !== "boolean" ||
      "href" in item
    ) {
      return [];
    }
    return [{
      authorSlug,
      slug,
      title: itemTitle,
      subtitle: itemSubtitle,
      authorName,
      formatLabel: itemFormat,
      coverUrl: itemCover,
      priceLabel: itemPrice,
      isFree: item.isFree,
      durationLabel,
    }];
  });
  if (recommendations.length !== value.recommendations.length) return null;

  if (!isRecord(value.rating)) return null;
  const aggregate = value.rating.aggregate;
  if (
    typeof value.rating.enabled !== "boolean" ||
    !isRecord(aggregate) ||
    typeof aggregate.totalStars !== "number" ||
    typeof aggregate.ratingCount !== "number"
  ) {
    return null;
  }

  let appreciation: { authorName: string } | null = null;
  if (value.appreciation !== null) {
    if (!isRecord(value.appreciation)) return null;
    const authorName = readString(value.appreciation.authorName);
    if (!authorName) return null;
    appreciation = { authorName };
  }

  const qualifiedListenCount =
    typeof value.qualifiedListenCount === "number" &&
    Number.isFinite(value.qualifiedListenCount)
      ? Math.max(0, Math.floor(value.qualifiedListenCount))
      : 0;

  return {
    shareUrl: readMaxProductShareUrl(value.shareUrl),
    practiceId:
      typeof value.practiceId === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        value.practiceId,
      )
        ? value.practiceId.toLowerCase()
        : null,
    isSaved: value.isSaved === true,
    title,
    subtitle,
    formatLabel,
    coverUrl,
    metaLine,
    priceLabel,
    compareAtPriceLabel:
      typeof value.compareAtPriceLabel === "string" && value.compareAtPriceLabel.trim()
        ? value.compareAtPriceLabel
        : null,
    priceMinor:
      typeof value.priceMinor === "number" &&
      Number.isSafeInteger(value.priceMinor) &&
      value.priceMinor > 0
        ? value.priceMinor
        : null,
    promotionEndsAt:
      typeof value.promotionEndsAt === "string" && value.promotionEndsAt.trim()
        ? value.promotionEndsAt
        : null,
    isFree: value.isFree,
    owned: value.owned === true,
    qualifiedListenCount,
    gallery,
    topics,
    contents,
    recommendationsTitle,
    recommendations,
    rating: {
      enabled: value.rating.enabled,
      aggregate: {
        totalStars: aggregate.totalStars,
        ratingCount: aggregate.ratingCount,
      },
      ...(value.rating.guestCollect === true ? { guestCollect: true } : {}),
    },
    appreciation,
    nextStep: readMiniAppNextStep(value.nextStep),
  };
}

/** Public product contents expose the playback id only — never storage paths or practice ids. */
export function toMaxProductContentTracks(
  tracks: readonly {
    id: string;
    title: string;
    position: number;
    durationSeconds: number | null;
  }[],
): MaxProductContentTrack[] {
  return tracks.flatMap((track) => {
    const audioItemId = track.id.trim();
    if (!audioItemId) return [];
    return [{
      audioItemId,
      title: track.title,
      position: track.position,
      durationSeconds: track.durationSeconds,
    }];
  });
}
