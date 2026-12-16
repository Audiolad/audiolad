import type { Metadata } from "next";
import Link from "next/link";

import { toCatalogPromos } from "@/lib/catalog/catalog-promo";
import { loadManagedCatalogPromoSafe } from "@/lib/catalog/managed-promo";

import CatalogProductSort from "@/components/catalog/CatalogProductSort";
import CatalogSectionCards from "@/components/catalog/CatalogSectionCards";
import CatalogProductGrid from "@/components/products/CatalogProductGrid";
import {
  CATALOG_LISTING_PAGE_SIZE,
  listPublishedCatalog,
  parseCatalogListingQuery,
} from "@/lib/catalog/listing";
import {
  buildCatalogClearSearchHref,
  buildCatalogHref,
  getCatalogTopicFilterLabel,
  parseCatalogTopicFilters,
  resolveCatalogTopicSearchParam,
  serializeCatalogTopicParam,
} from "@/lib/catalog/topic-filter";
import { normalizeCatalogSearchQuery } from "@/lib/catalog/search";
import { releaseDueScheduledPublications } from "@/lib/products/release-due-scheduled-publications";
import { parseCatalogSprintSlug } from "@/lib/catalog/osen-zvuchit-catalog";
import { buildCatalogMetadata } from "@/lib/seo/public-page-metadata";
import { listTopicsWithCatalogCountsSafe } from "@/lib/topics/queries";
import { readPriceVisitorId } from "@/lib/pricing/visitor";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type CatalogPageProps = {
  searchParams: Promise<{
    q?: string;
    topic?: string;
    need?: string;
    section?: string;
    access?: string;
    class?: string;
    kind?: string;
    sort?: string;
    sprint?: string;
  }>;
};

export async function generateMetadata({
  searchParams,
}: CatalogPageProps): Promise<Metadata> {
  const params = await searchParams;
  const searchQuery = normalizeCatalogSearchQuery(params.q);
  const sprint = parseCatalogSprintSlug(params.sprint);

  if (sprint) {
    const metadata = buildCatalogMetadata({ robotsNoIndex: true });
    const title = "Осень звучит – каталог АудиоЛада";
    const description =
      "Музыка, медитации и практики, которые авторы опубликовали в АудиоСпринте «Осень звучит».";
    return {
      ...metadata,
      title,
      description,
      openGraph: {
        ...metadata.openGraph,
        title,
        description,
      },
    };
  }

  if (searchQuery) {
    return buildCatalogMetadata({ robotsNoIndex: true });
  }

  return buildCatalogMetadata();
}

export default async function CatalogPage({ searchParams }: CatalogPageProps) {
  const params = await searchParams;
  const supabase = await createClient();
  await releaseDueScheduledPublications();
  const searchQuery = normalizeCatalogSearchQuery(params.q);
  const isSearchActive = searchQuery.length > 0;
  const topicSearchParam = resolveCatalogTopicSearchParam(params);
  const listingQuery = parseCatalogListingQuery({
    q: searchQuery,
    topic: topicSearchParam,
    section: params.section,
    access: params.access,
    class: params.class,
    kind: params.kind,
    sort: params.sort,
    sprint: params.sprint,
    limit: CATALOG_LISTING_PAGE_SIZE,
  });
  const activeSection = listingQuery.section;
  const canLoadDefaultListingInParallel =
    !isSearchActive && !topicSearchParam && !listingQuery.sprint;

  const visitorId = await readPriceVisitorId();
  const [topicsWithCounts, defaultListing, authUser] = await Promise.all([
    listTopicsWithCatalogCountsSafe(supabase),
    canLoadDefaultListingInParallel
      ? listPublishedCatalog(supabase, { ...listingQuery, topic: null }, {
          visitorId,
        })
      : Promise.resolve(null),
    supabase.auth.getUser().then(({ data }) => data.user),
  ]);
  const filterableTopics = topicsWithCounts.filter(
    (topic) => topic.catalogProductCount > 0,
  );
  const activeTopicKeys = parseCatalogTopicFilters(
    topicSearchParam,
    filterableTopics.map((topic) => topic.key),
  );
  const activeTopicParam = serializeCatalogTopicParam(activeTopicKeys);
  const activeTopicTitle = getCatalogTopicFilterLabel(
    activeTopicParam,
    filterableTopics,
  );
  const resolvedListingQuery = {
    ...listingQuery,
    topic: activeTopicParam,
  };
  const listingState = {
    section: activeSection,
    access: resolvedListingQuery.access,
    class: resolvedListingQuery.class,
    sort: resolvedListingQuery.sort,
    sprint: resolvedListingQuery.sprint,
  };

  const listing =
    defaultListing ??
    (await listPublishedCatalog(supabase, resolvedListingQuery, { visitorId }));

  const isTopicFiltered = activeTopicKeys.length > 0;
  const isSectionFiltered = activeSection !== null;
  const isAccessFiltered = resolvedListingQuery.access !== "all";
  const isClassFiltered = resolvedListingQuery.class !== "all";
  const isSprintFiltered = Boolean(resolvedListingQuery.sprint);
  const isListingFiltered =
    isTopicFiltered ||
    isSectionFiltered ||
    isAccessFiltered ||
    isClassFiltered ||
    isSprintFiltered;
  const clearSearchHref = buildCatalogClearSearchHref(activeTopicParam, listingState);
  const catalogRootHref = buildCatalogHref({
    q: searchQuery || null,
  });
  const signInReturnPath = buildCatalogHref({
    q: searchQuery || null,
    topic: activeTopicParam,
    section: activeSection,
    access: resolvedListingQuery.access,
    class: resolvedListingQuery.class,
    sort: resolvedListingQuery.sort,
    sprint: resolvedListingQuery.sprint,
  });

  const promos = !isSearchActive && !isListingFiltered
    ? toCatalogPromos(await loadManagedCatalogPromoSafe(supabase))
    : [];

  return (
    <>
      <h1 className="sr-only">Каталог</h1>

      <CatalogSectionCards
        activeSection={activeSection}
        query={{
          q: searchQuery || null,
          topic: activeTopicParam,
          access: resolvedListingQuery.access,
          class: resolvedListingQuery.class,
          sort: resolvedListingQuery.sort,
          sprint: resolvedListingQuery.sprint,
        }}
      />

      <CatalogProductSort
        query={searchQuery}
        topic={activeTopicParam}
        section={activeSection}
        access={resolvedListingQuery.access}
        class={resolvedListingQuery.class}
        sort={resolvedListingQuery.sort}
        sprint={resolvedListingQuery.sprint}
      />

      {isSprintFiltered ? (
        <section className="mt-5 xl:mt-3" aria-labelledby="catalog-sprint-heading">
          <h2
            id="catalog-sprint-heading"
            className="text-[20px] font-semibold leading-7 text-[#25135c] sm:text-[22px]"
          >
            АудиоСпринт «Осень звучит»
          </h2>
          <p className="mt-2 text-sm leading-6 text-[#7d70a2]">
            Музыка, медитации и практики, которые авторы опубликовали по запросам спринта.
          </p>
        </section>
      ) : null}

      {isSearchActive ? (
        <section className="mt-5" aria-labelledby="catalog-search-results-heading">
          <h2
            id="catalog-search-results-heading"
            className="text-[20px] font-semibold leading-7 text-[#25135c] sm:text-[22px]"
          >
            Результаты по запросу «{searchQuery}»
          </h2>
          {activeTopicTitle ? (
            <p className="mt-2 text-sm leading-6 text-[#7d70a2]">
              {activeTopicKeys.length > 1
                ? `В темах «${activeTopicTitle}».`
                : `В теме «${activeTopicTitle}».`}
            </p>
          ) : null}
        </section>
      ) : isTopicFiltered ? (
        <p className="mt-5 text-[15px] leading-6 text-[#7d70a2] xl:mt-3">
          {activeTopicKeys.length > 1
            ? `Аудиопродукты на темы «${activeTopicTitle}».`
            : `Аудиопродукты на тему «${activeTopicTitle}».`}
        </p>
      ) : null}

      <CatalogProductGrid
        key={[
          resolvedListingQuery.q,
          resolvedListingQuery.topic,
          resolvedListingQuery.section,
          resolvedListingQuery.access,
          resolvedListingQuery.class,
          resolvedListingQuery.sort,
          resolvedListingQuery.sprint,
        ].join("|")}
        initialItems={listing.items}
        initialNextCursor={listing.nextCursor}
        query={resolvedListingQuery}
        promos={promos}
        isAuthenticated={Boolean(authUser)}
        signInReturnPath={signInReturnPath}
        emptyState={
          <section className="mt-8">
            <div className="rounded-[24px] border border-[#e8def5] bg-[#faf6ff] px-5 py-8 text-center">
              {isSearchActive ? (
                <>
                  <p className="text-[15px] font-medium text-[#5f3f9d]">
                    По запросу «{searchQuery}» ничего не найдено
                  </p>
                  <p className="mt-2 text-sm leading-6 text-[#7d70a2]">
                    Попробуйте изменить запрос или выбрать другую тему.
                  </p>
                  <Link
                    href={clearSearchHref}
                    className="mt-4 inline-flex min-h-11 items-center justify-center rounded-full border border-[#ddcfef] bg-white px-5 py-2 text-sm font-medium text-[#7042c5] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7042c5]"
                  >
                    Очистить поиск
                  </Link>
                </>
              ) : isListingFiltered ? (
                <>
                  <p className="text-[15px] font-medium text-[#5f3f9d]">
                    {activeTopicTitle
                      ? `В выбранных фильтрах по ${activeTopicKeys.length > 1 ? "темам" : "теме"} «${activeTopicTitle}» пока нет аудиопродуктов.`
                      : "По выбранным фильтрам пока нет аудиопродуктов."}
                  </p>
                  <p className="mt-2 text-sm leading-6 text-[#7d70a2]">
                    Посмотрите{" "}
                    <Link
                      href={catalogRootHref}
                      className="font-medium text-[#7042c5] underline-offset-2 hover:underline"
                    >
                      весь каталог
                    </Link>
                    .
                  </p>
                </>
              ) : (
                <>
                  <p className="text-[15px] font-medium text-[#5f3f9d]">
                    В каталоге пока нет опубликованных аудиопродуктов.
                  </p>
                  <p className="mt-2 text-sm leading-6 text-[#7d70a2]">
                    Новые аудиопродукты скоро появятся.
                  </p>
                </>
              )}
            </div>
          </section>
        }
      />
    </>
  );
}
