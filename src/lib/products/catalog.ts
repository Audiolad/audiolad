import { BUSINESS_ONLY_COLUMN } from "@/lib/products/business-only";
import type { SupabaseClient } from "@supabase/supabase-js";

import { catalogTypeQueryFilter } from "@/lib/catalog/type-filter";
import type { CatalogClassFilter } from "@/lib/catalog/listing-contract";
import type { CatalogSection } from "@/lib/catalog/catalog-sections";

import { filterPublicPracticeRows } from "@/lib/fixtures/test-fixture-marker";
import {
  getAudioPostDisplayLabel,
  getDisplayFormat,
} from "@/lib/author-products/format";
import {
  getProductKindLabel,
  isAudioPostProductKind,
  isMusicProductKind,
  normalizeProductKind,
  type ProductKind,
} from "@/lib/author-products/product-kind";
import {
  isProductGalleryEligible,
  parsePublicationClass,
  type PublicationClass,
} from "@/lib/author-products/publication-class";
import type { CatalogSlide } from "@/lib/catalog/dto";
import { loadPublicationGalleriesByIds } from "@/lib/catalog/publication-gallery";
import { buildCatalogListingPriceView } from "@/lib/pricing/catalog-listing";
import {
  loadPersonalPromotionStartsForPractices,
  loadPricePromotionsForPractices,
} from "@/lib/pricing/queries";
import type { PersonalPromotionStart } from "@/lib/pricing/types";
import { mapProductCoverFields, type ProductCoverFields } from "@/lib/products/cover-display";
import { parseCatalogTopicKeyList } from "@/lib/catalog/topic-filter";
import { formatCatalogProductStats, formatProductMeta } from "@/lib/products/duration";
import {
  groupAudioSummariesByPractice,
  loadPublishedAudioSummaries,
} from "@/lib/products/public-audio-items";
import {
  applyOrdinaryCatalogEligibility,
  GUEST_ORDINARY_CATALOG_VIEWER,
  type OrdinaryCatalogViewer,
} from "@/lib/catalog/visibility-query";
import {
  effectivePublishedAt,
  publicReleaseSortTimestamp,
} from "@/lib/products/scheduled-publication";
import {
  chunkIds,
  PRACTICE_TOPICS_CATALOG_COUNT_CHUNK_SIZE,
} from "@/lib/topics/queries";

type CatalogPracticeRow = {
  id: string;
  author_id: string | null;
  title: string;
  slug: string;
  subtitle: string | null;
  description: string | null;
  format: string | null;
  product_kind?: string | null;
  publication_class?: string | null;
  catalog_section?: CatalogSection | null;
  duration_minutes: number | null;
  price: number | null;
  is_free: boolean | null;
  cover_url: string | null;
  cover_image?: unknown;
  status: string | null;
  is_catalog_listed: boolean | null;
  catalog_visibility?: string | null;
  updated_at: string | null;
  published_at: string | null;
  scheduled_publish_at?: string | null;
  created_at: string | null;
  authors: { name: string; slug: string } | { name: string; slug: string }[] | null;
};

export type CatalogProduct = ProductCoverFields & {
  id: string;
  authorId: string;
  title: string;
  slug: string;
  subtitle: string | null;
  description: string | null;
  format: string | null;
  /** Defaults to practice when absent (legacy callers / partial maps). */
  productKind?: ProductKind;
  /** NULL on legacy rows. Adapter prefers this over productKind. */
  publicationClass?: PublicationClass | null;
  catalogSection?: CatalogSection | null;
  price: number | null;
  compareAtPrice?: number | null;
  isFree: boolean;
  authorName: string | null;
  authorSlug: string | null;
  href: string;
  meta: string | null;
  statsLabel: string | null;
  productTypeLabel: string;
  priceLabel: string;
  compareAtPriceLabel?: string | null;
  promotionEndsAt?: string | null;
  sortTimestamp: number;
  audioCount?: number;
  durationSeconds?: number | null;
  /** practices.duration_minutes when audio item durations are missing. */
  durationMinutes?: number | null;
  publishedAt?: string | null;
  gallery?: CatalogSlide[];
};

export type CatalogSections = {
  freeProducts: CatalogProduct[];
  paidProducts: CatalogProduct[];
};

export type CatalogPriceViewer = {
  visitorId?: string | null;
  userId?: string | null;
  now?: Date;
  saleCampaign?: import("@/lib/sale-campaign/types").SaleCampaign | null;
};

export type CatalogProductViewer = OrdinaryCatalogViewer & CatalogPriceViewer;

export type CatalogQueryOptions = {
  /** Restrict editorial selections without loading the entire catalog. */
  productIds?: string[];
  topicKey?: string | null;
  catalogSection?: CatalogSection | null;
  catalogType?: CatalogClassFilter;
  /** When set, only return products of this kind (e.g. practice-only SEO hubs). */
  productKind?: ProductKind | null;
  /** Throw the canonical query failure to a trusted server caller. */
  throwOnStorageError?: boolean;
  /**
   * Combines ordinary visibility eligibility and optional price-teaser identity.
   * Omit for listed-only public showcases: home, sitemap, topic hubs, author page.
   */
  viewer?: CatalogProductViewer;
};

export async function getPublishedPracticeIdsForTopicKey(
  supabase: SupabaseClient,
  topicKey: string,
  viewer: OrdinaryCatalogViewer = GUEST_ORDINARY_CATALOG_VIEWER,
): Promise<string[]> {
  const topicKeys = parseCatalogTopicKeyList(topicKey);

  if (topicKeys.length === 0) {
    return [];
  }

  const { data: topicRows, error: topicError } = await supabase
    .from("topics")
    .select("id")
    .eq("is_active", true)
    .in("key", topicKeys);

  if (topicError || !topicRows?.length) {
    return [];
  }

  const topicIds = topicRows.map((row) => row.id as string);

  const { data: practiceRows, error: practicesError } =
    await applyOrdinaryCatalogEligibility(
      supabase.from("practices").select("business_only, id")
    .eq(BUSINESS_ONLY_COLUMN, false),
      viewer,
    );

  if (practicesError) {
    return [];
  }

  const publishedPracticeIds = new Set(
    (practiceRows ?? []).map((row) => row.id as string),
  );

  if (publishedPracticeIds.size === 0) {
    return [];
  }

  const publishedPracticeIdChunks = chunkIds(
    [...publishedPracticeIds],
    PRACTICE_TOPICS_CATALOG_COUNT_CHUNK_SIZE,
  );
  const assignmentPracticeIds = new Set<string>();

  for (
    let chunkIndex = 0;
    chunkIndex < publishedPracticeIdChunks.length;
    chunkIndex += 1
  ) {
    const practiceIdChunk = publishedPracticeIdChunks[chunkIndex];
    const { data: assignmentRows, error: assignmentError } = await supabase
      .from("practice_topics")
      .select("practice_id")
      .in("topic_id", topicIds)
      .in("practice_id", practiceIdChunk);

    if (assignmentError) {
      const errorDetails =
        assignmentError && typeof assignmentError === "object"
          ? (assignmentError as unknown as Record<string, unknown>)
          : {};

      console.error("[catalog] topic_practice_assignments_failed", {
        stage: "get_published_practice_ids_for_topic_key",
        chunkIndex,
        chunkSize: practiceIdChunk.length,
        totalPracticeCount: publishedPracticeIds.size,
        code:
          typeof errorDetails.code === "string" ? errorDetails.code : null,
        message:
          typeof errorDetails.message === "string"
            ? errorDetails.message
            : null,
        status:
          typeof errorDetails.status === "string" ||
          typeof errorDetails.status === "number"
            ? errorDetails.status
            : null,
      });
      return [];
    }

    for (const row of assignmentRows ?? []) {
      if (typeof row.practice_id === "string") {
        assignmentPracticeIds.add(row.practice_id);
      }
    }
  }

  return [...assignmentPracticeIds];
}

function normalizeAuthor(
  authors: CatalogPracticeRow["authors"],
): { name: string; slug: string } | null {
  const author = Array.isArray(authors) ? authors[0] : authors;

  if (!author?.slug?.trim() || !author?.name?.trim()) {
    return null;
  }

  return {
    name: author.name.trim(),
    slug: author.slug.trim(),
  };
}

const CATALOG_PROGRAM_FORMATS = new Set([
  "Программа аудиопрактик",
  "Аудиокурс",
  "Цикл практик",
]);

/**
 * Programs are not a DB product_kind. They are derived from existing
 * practice data: multi-track products or known program formats.
 */
export function isComputedProgramProduct(
  audioCount: number,
  format: string | null | undefined,
  productKind?: string | null,
): boolean {
  if (isMusicProductKind(productKind) || isAudioPostProductKind(productKind)) {
    return false;
  }

  const trimmedFormat = typeof format === "string" ? format.trim() : "";

  return audioCount >= 2 || CATALOG_PROGRAM_FORMATS.has(trimmedFormat);
}

function getProductTypeLabel(
  audioCount: number,
  format: string | null,
  productKind?: string | null,
): string {
  if (isAudioPostProductKind(productKind)) {
    return getAudioPostDisplayLabel(format);
  }

  if (isMusicProductKind(productKind)) {
    return getProductKindLabel(productKind);
  }

  if (isComputedProgramProduct(audioCount, format, productKind)) {
    return "Программа аудиопрактик";
  }

  return "Аудиопрактика";
}

function getSortTimestamp(practice: {
  status?: string | null;
  published_at: string | null;
  scheduled_publish_at?: string | null;
  created_at: string | null;
}): number {
  return publicReleaseSortTimestamp({
    status: practice.status,
    publishedAt: practice.published_at,
    scheduledPublishAt: practice.scheduled_publish_at,
    createdAt: practice.created_at,
  });
}

export async function getPublishedCatalogProducts(
  supabase: SupabaseClient,
  options?: CatalogQueryOptions,
): Promise<CatalogProduct[]> {
  if (options?.productIds?.length === 0) return [];
  const topicKey = options?.topicKey?.trim().toLowerCase() || null;
  const viewer = options?.viewer ?? GUEST_ORDINARY_CATALOG_VIEWER;
  let practiceIdsForTopic: string[] | null = null;

  if (topicKey) {
    practiceIdsForTopic = await getPublishedPracticeIdsForTopicKey(
      supabase,
      topicKey,
      viewer,
    );

    if (practiceIdsForTopic.length === 0) {
      return [];
    }
  }

  let query = applyOrdinaryCatalogEligibility(
    supabase
      .from("practices")
      .select(
        `business_only,
      id,
      author_id,
      title,
      slug,
      subtitle,
      description,
      format,
      product_kind,
      publication_class,
      catalog_section,
      duration_minutes,
      price,
      is_free,
      cover_url,
      cover_image,
      status,
      is_catalog_listed,
      catalog_visibility,
      updated_at,
      published_at,
      scheduled_publish_at,
      created_at,
      authors!practices_author_id_fkey (
        name,
        slug
      )
    `,
      )
      .eq(BUSINESS_ONLY_COLUMN, false),
    viewer,
  )
    .not("slug", "is", null)
    .not("author_id", "is", null);

  if (options?.productIds) {
    query = query.in("id", options.productIds).is("deleted_at", null);
  }

  const typeFilter = catalogTypeQueryFilter(options?.catalogType ?? "all");
  if (typeFilter) {
    query = query.or(typeFilter);
  }

  if (options?.productKind) {
    query = query.eq("product_kind", options.productKind);
  }

  if (options?.catalogSection) {
    query = query.eq("catalog_section", options.catalogSection);
  }

  if (practiceIdsForTopic) {
    query = query.in("id", practiceIdsForTopic);
  }

  const { data: practices, error } = await query;

  if (error) {
    if (options?.throwOnStorageError) {
      throw new Error("published_catalog_storage_unavailable");
    }
    return [];
  }

  const practiceRows = filterPublicPracticeRows(
    (practices ?? []) as CatalogPracticeRow[],
  );

  return mapPracticeRowsToCatalogProducts(supabase, practiceRows, {
    viewer: options?.viewer,
  });
}

export async function mapPracticeRowsToCatalogProducts(
  supabase: SupabaseClient,
  practiceRows: CatalogPracticeRow[],
  options?: {
    viewer?: CatalogPriceViewer | null;
  },
): Promise<CatalogProduct[]> {
  if (practiceRows.length === 0) {
    return [];
  }

  let audioSummaryMap = new Map<
    string,
    { audioCount: number; totalDurationSeconds: number }
  >();

  try {
    const summaries = await loadPublishedAudioSummaries(
      supabase,
      practiceRows.map((practice) => practice.id),
    );
    audioSummaryMap = groupAudioSummariesByPractice(summaries);
  } catch {
    audioSummaryMap = new Map();
  }

  const practiceIds = practiceRows.map((practice) => practice.id);
  const promotionsByPractice = await loadPricePromotionsForPractices(
    supabase,
    practiceIds,
  );
  const viewer = options?.viewer ?? null;
  const personalTeaser = viewer !== null;
  const startsByPractice = personalTeaser
    ? await loadPersonalPromotionStartsForPractices({
        supabase,
        practiceIds,
        visitorId: viewer.visitorId ?? null,
        userId: viewer.userId ?? null,
      })
    : new Map<string, PersonalPromotionStart[]>();

  let galleriesByPublication = new Map<string, CatalogSlide[]>();

  try {
    galleriesByPublication = await loadPublicationGalleriesByIds(
      supabase,
      practiceRows.map((practice) => practice.id),
    );
  } catch {
    galleriesByPublication = new Map();
  }

  const products = practiceRows.flatMap((practice) => {
    const author = normalizeAuthor(practice.authors);

    if (!author || !practice.author_id) {
      return [];
    }

    const audioSummary = audioSummaryMap.get(practice.id);
    const audioCount = audioSummary?.audioCount ?? 0;
    const listingPrice = buildCatalogListingPriceView({
      isFree: practice.is_free,
      basePrice: practice.price,
      promotions: promotionsByPractice.get(practice.id) ?? [],
      starts: startsByPractice.get(practice.id) ?? [],
      authorSlug: author.slug,
      productSlug: practice.slug,
      now: viewer?.now,
      personalTeaser,
      saleCampaign: viewer?.saleCampaign ?? null,
    });
    const catalogPrice = listingPrice.isFree
      ? practice.price
      : listingPrice.price;

    return [
      {
        id: practice.id,
        authorId: practice.author_id,
        title: practice.title,
        slug: practice.slug,
        subtitle: practice.subtitle?.trim() || null,
        description: practice.description?.trim() || null,
        format: practice.format?.trim() || null,
        productKind: normalizeProductKind(practice.product_kind),
        publicationClass: parsePublicationClass(practice.publication_class),
        catalogSection: practice.catalog_section ?? null,
        price: catalogPrice,
        compareAtPrice: listingPrice.compareAtPrice,
        isFree: listingPrice.isFree,
        ...mapProductCoverFields(practice),
        authorName: author.name,
        authorSlug: author.slug,
        href: listingPrice.href,
        meta: formatProductMeta({
          format: isMusicProductKind(practice.product_kind)
            ? getProductKindLabel(practice.product_kind)
            : isAudioPostProductKind(practice.product_kind)
              ? getAudioPostDisplayLabel(practice.format)
            : practice.format,
          audioCount,
          totalDurationSeconds: audioSummary?.totalDurationSeconds ?? 0,
          durationMinutesFallback: practice.duration_minutes,
        }),
        statsLabel: formatCatalogProductStats({
          audioCount,
          totalDurationSeconds: audioSummary?.totalDurationSeconds ?? 0,
          durationMinutesFallback: practice.duration_minutes,
        }),
        productTypeLabel: isMusicProductKind(practice.product_kind)
          ? getProductKindLabel(practice.product_kind)
          : isAudioPostProductKind(practice.product_kind)
            ? getAudioPostDisplayLabel(practice.format)
            : (getDisplayFormat(practice.format) ??
              getProductTypeLabel(
                audioCount,
                practice.format,
                practice.product_kind,
              )),
        priceLabel: listingPrice.priceLabel,
        compareAtPriceLabel: listingPrice.compareAtPriceLabel,
        promotionEndsAt: listingPrice.promotionEndsAt,
        sortTimestamp: getSortTimestamp(practice),
        audioCount,
        durationSeconds:
          (audioSummary?.totalDurationSeconds ?? 0) > 0
            ? audioSummary?.totalDurationSeconds ?? null
            : null,
        durationMinutes: practice.duration_minutes,
        publishedAt:
          effectivePublishedAt({
            status: practice.status,
            publishedAt: practice.published_at,
            scheduledPublishAt: practice.scheduled_publish_at,
          }) ?? practice.published_at,
        gallery: isProductGalleryEligible(
          practice.publication_class,
          practice.product_kind,
        )
          ? galleriesByPublication.get(practice.id) ?? []
          : [],
      },
    ];
  });

  return products.sort((left, right) => right.sortTimestamp - left.sortTimestamp);
}

export function splitCatalogProducts(products: CatalogProduct[]): CatalogSections {
  const freeProducts: CatalogProduct[] = [];
  const paidProducts: CatalogProduct[] = [];

  for (const product of products) {
    if (product.isFree) {
      freeProducts.push(product);
    } else if (typeof product.price === "number" && product.price > 0) {
      paidProducts.push(product);
    }
  }

  return { freeProducts, paidProducts };
}

export async function getPublishedCatalogSections(
  supabase: SupabaseClient,
  options?: CatalogQueryOptions,
): Promise<CatalogSections> {
  const products = await getPublishedCatalogProducts(supabase, options);
  return splitCatalogProducts(products);
}
