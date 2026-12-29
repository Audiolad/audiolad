import type { MaxProductRecommendationView } from "@/lib/max/product-view";

/**
 * Safe MAX catalog card DTO shared by the catalog grid and Home shelves.
 * Internal ids, storage paths, and auth fields are not part of this shape.
 */
export type MaxCatalogGallerySlide = {
  id: string;
  image_url: string;
  alt: string;
  position: number;
};

export type MaxCatalogPublicMetrics = {
  qualifiedListenCount: number;
  totalStars: number;
};

export type MaxCatalogProduct = {
  authorSlug: string;
  slug: string;
  title: string;
  subtitle: string | null;
  coverUrl: string | null;
  authorName: string | null;
  formatLabel: string;
  priceLabel: string;
  compareAtPriceLabel?: string | null;
  isFree: boolean;
  publicMetrics: MaxCatalogPublicMetrics;
  /** Absent on recommendation rows; catalog payloads always send an array. */
  gallery?: MaxCatalogGallerySlide[];
};

export function readMaxCatalogProductList(value: unknown): MaxCatalogProduct[] | null {
  if (!Array.isArray(value)) {
    return null;
  }

  return value.flatMap((item) => {
    const product = readMaxCatalogProduct(item);
    return product ? [product] : [];
  });
}

export function readMaxCatalogProducts(payload: unknown): MaxCatalogProduct[] | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return null;
  }

  return readMaxCatalogProductList((payload as { items?: unknown }).items);
}

export function readMaxCatalogProduct(value: unknown): MaxCatalogProduct | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const product = value as Partial<MaxCatalogProduct>;
  if (
    typeof product.slug !== "string" ||
    typeof product.authorSlug !== "string" ||
    product.slug.length === 0 ||
    product.authorSlug.length === 0 ||
    typeof product.title !== "string" ||
    typeof product.formatLabel !== "string" ||
    typeof product.priceLabel !== "string" ||
    typeof product.isFree !== "boolean"
  ) {
    return null;
  }

  const gallery = readMaxCatalogGallery(
    (value as { gallery?: unknown }).gallery,
  );
  if (!gallery) {
    return null;
  }

  const metrics = (value as { publicMetrics?: unknown }).publicMetrics;
  const qualifiedListenCount =
    metrics &&
    typeof metrics === "object" &&
    typeof (metrics as MaxCatalogPublicMetrics).qualifiedListenCount === "number"
      ? Math.max(0, Math.floor((metrics as MaxCatalogPublicMetrics).qualifiedListenCount))
      : 0;
  const totalStars =
    metrics &&
    typeof metrics === "object" &&
    typeof (metrics as MaxCatalogPublicMetrics).totalStars === "number"
      ? Math.max(0, Math.floor((metrics as MaxCatalogPublicMetrics).totalStars))
      : 0;

  return {
    authorSlug: product.authorSlug,
    slug: product.slug,
    title: product.title,
    subtitle: typeof product.subtitle === "string" ? product.subtitle : null,
    coverUrl: typeof product.coverUrl === "string" ? product.coverUrl : null,
    authorName: typeof product.authorName === "string" ? product.authorName : null,
    formatLabel: product.formatLabel,
    priceLabel: product.priceLabel,
    compareAtPriceLabel:
      typeof product.compareAtPriceLabel === "string"
        ? product.compareAtPriceLabel
        : null,
    isFree: product.isFree,
    publicMetrics: { qualifiedListenCount, totalStars },
    gallery,
  };
}

/** Missing gallery is an empty showcase. A non-array gallery is rejected. */
export function readMaxCatalogGallery(
  value: unknown,
): MaxCatalogGallerySlide[] | null {
  if (value == null) {
    return [];
  }

  if (!Array.isArray(value)) {
    return null;
  }

  return value.flatMap((slide, index) => {
    const safe = readMaxCatalogGallerySlide(slide, index);
    return safe ? [safe] : [];
  });
}

function readMaxCatalogGallerySlide(
  value: unknown,
  index: number,
): MaxCatalogGallerySlide | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const slide = value as Record<string, unknown>;
  const id = typeof slide.id === "string" ? slide.id.trim() : "";
  const imageUrl = typeof slide.image_url === "string" ? slide.image_url.trim() : "";
  if (!id || !imageUrl) {
    return null;
  }

  const position =
    typeof slide.position === "number" && Number.isFinite(slide.position)
      ? slide.position
      : index;

  return {
    id,
    image_url: imageUrl,
    alt: typeof slide.alt === "string" ? slide.alt : "",
    position,
  };
}

const EMPTY_MAX_PUBLIC_METRICS: MaxCatalogPublicMetrics = {
  qualifiedListenCount: 0,
  totalStars: 0,
};

/** Opens a PDP recommendation in the catalog product flow (metrics load on detail fetch). */
export function maxRecommendationToCatalogProduct(
  item: MaxProductRecommendationView,
): MaxCatalogProduct {
  return {
    authorSlug: item.authorSlug,
    slug: item.slug,
    title: item.title,
    subtitle: item.subtitle,
    coverUrl: item.coverUrl,
    authorName: item.authorName,
    formatLabel: item.formatLabel,
    priceLabel: item.priceLabel,
    isFree: item.isFree,
    publicMetrics: EMPTY_MAX_PUBLIC_METRICS,
    gallery: [],
  };
}
