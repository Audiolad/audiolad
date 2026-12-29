import type { Metadata } from "next";
import Link from "next/link";

import CatalogProductSort from "@/components/catalog/CatalogProductSort";
import CatalogSectionCards from "@/components/catalog/CatalogSectionCards";
import CatalogProductGrid from "@/components/products/CatalogProductGrid";
import SaleCampaignBanner from "@/components/sale/SaleCampaignBanner";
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
import { readPriceVisitorId } from "@/lib/pricing/visitor";
import { loadSaleCampaignSafe } from "@/lib/sale-campaign/load";
import { resolveSaleCampaignNow } from "@/lib/sale-campaign/now";
import { resolveSaleCampaignPhase } from "@/lib/sale-campaign/window";
import { SALE_PAGE_PATH } from "@/lib/sale-campaign/defaults";
import { buildSiteCanonicalUrl } from "@/lib/seo/public-page-metadata";
import { SITE_BRAND } from "@/lib/seo/site-copy";
import { listTopicsWithCatalogCountsSafe } from "@/lib/topics/queries";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type SalePageProps = {
  searchParams: Promise<{
    q?: string;
    topic?: string;
    need?: string;
    section?: string;
    access?: string;
    class?: string;
    kind?: string;
    sort?: string;
    sale_preview?: string;
  }>;
};

export async function generateMetadata(): Promise<Metadata> {
  const title = "Новогодняя распродажа – АудиоЛад";
  const description =
    "Платные аудиопродукты Сергея Петрова, Зои Петровой и «Сергей и Зоя». Во время акции действует скидка 50%.";
  const canonical = buildSiteCanonicalUrl(SALE_PAGE_PATH);

  return {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      title,
      description,
      url: canonical,
      type: "website",
      siteName: SITE_BRAND,
      locale: "ru_RU",
    },
    twitter: {
      card: "summary",
      title,
      description,
    },
  };
}

export default async function SalePage({ searchParams }: SalePageProps) {
  const params = await searchParams;
  const supabase = await createClient();
  await releaseDueScheduledPublications();
  const campaign = await loadSaleCampaignSafe(supabase);
  const now = resolveSaleCampaignNow(params.sale_preview);
  const phase = resolveSaleCampaignPhase(campaign, now);
  const searchQuery = normalizeCatalogSearchQuery(params.q);
  const isSearchActive = searchQuery.length > 0;
  const topicSearchParam = resolveCatalogTopicSearchParam(params);
  const listingQuery = parseCatalogListingQuery({
    q: searchQuery,
    topic: topicSearchParam,
    section: params.section,
    access: "paid",
    class: params.class,
    kind: params.kind,
    sort: params.sort,
    sale: true,
    limit: CATALOG_LISTING_PAGE_SIZE,
  });
  const visitorId = await readPriceVisitorId();
  const [topicsWithCounts, authUser] = await Promise.all([
    listTopicsWithCatalogCountsSafe(supabase),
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
    access: "paid" as const,
    sale: true,
  };
  const listingState = {
    section: listingQuery.section,
    access: "paid",
    class: resolvedListingQuery.class,
    sort: resolvedListingQuery.sort,
    basePath: "/sale" as const,
  };
  const listing = await listPublishedCatalog(supabase, resolvedListingQuery, {
    visitorId,
    now,
  });
  const isTopicFiltered = activeTopicKeys.length > 0;
  const isSectionFiltered = listingQuery.section !== null;
  const isClassFiltered = resolvedListingQuery.class !== "all";
  const isListingFiltered =
    isTopicFiltered || isSectionFiltered || isClassFiltered;
  const clearSearchHref = buildCatalogClearSearchHref(
    activeTopicParam,
    listingState,
  );
  const catalogRootHref = buildCatalogHref({
    q: searchQuery || null,
    basePath: "/sale",
  });
  const signInReturnPath = buildCatalogHref({
    q: searchQuery || null,
    topic: activeTopicParam,
    section: listingQuery.section,
    access: "paid",
    class: resolvedListingQuery.class,
    sort: resolvedListingQuery.sort,
    basePath: "/sale",
  });

  return (
    <>
      <SaleCampaignBanner campaign={campaign} now={now} />

      <div className="mt-4">
        <CatalogSectionCards
          activeSection={listingQuery.section}
          query={{
            q: searchQuery || null,
            topic: activeTopicParam,
            access: "paid",
            class: resolvedListingQuery.class,
            sort: resolvedListingQuery.sort,
            basePath: "/sale",
          }}
        />
      </div>

      <CatalogProductSort
        query={searchQuery}
        topic={activeTopicParam}
        section={listingQuery.section}
        access="paid"
        class={resolvedListingQuery.class}
        sort={resolvedListingQuery.sort}
        basePath="/sale"
      />

      {isSearchActive ? (
        <section className="mt-5" aria-labelledby="sale-search-results-heading">
          <h2
            id="sale-search-results-heading"
            className="text-[20px] font-semibold leading-7 text-[#25135c] sm:text-[22px]"
          >
            Результаты по запросу «{searchQuery}»
          </h2>
        </section>
      ) : isTopicFiltered ? (
        <p className="mt-5 text-[15px] leading-6 text-[#7d70a2] xl:mt-3">
          {activeTopicKeys.length > 1
            ? `Аудиопродукты на темы «${activeTopicTitle}».`
            : `Аудиопродукты на тему «${activeTopicTitle}».`}
        </p>
      ) : (
        <p className="mt-5 text-[15px] leading-6 text-[#7d70a2] xl:mt-3">
          {phase === "during"
            ? "На карточках зачёркнута обычная цена и показана цена со скидкой."
            : "Те же продукты доступны по полной стоимости."}
        </p>
      )}

      <CatalogProductGrid
        key={[
          resolvedListingQuery.q,
          resolvedListingQuery.topic,
          resolvedListingQuery.section,
          resolvedListingQuery.class,
          resolvedListingQuery.sort,
          "sale",
        ].join("|")}
        initialItems={listing.items}
        initialNextCursor={listing.nextCursor}
        query={resolvedListingQuery}
        promos={[]}
        isAuthenticated={Boolean(authUser)}
        signInReturnPath={signInReturnPath}
        emptyState={
          <section className="mt-8">
            <div className="rounded-[24px] border border-[#e8def5] bg-[#faf6ff] px-5 py-8 text-center">
              <p className="text-[15px] font-medium text-[#5f3f9d]">
                {isSearchActive || isListingFiltered
                  ? "По выбранным фильтрам пока нет продуктов распродажи."
                  : "В распродаже пока нет опубликованных платных продуктов."}
              </p>
              <Link
                href={isSearchActive || isListingFiltered ? clearSearchHref : catalogRootHref}
                className="mt-4 inline-flex min-h-11 items-center justify-center rounded-full border border-[#ddcfef] bg-white px-5 py-2 text-sm font-medium text-[#7042c5]"
              >
                Показать все продукты распродажи
              </Link>
            </div>
          </section>
        }
      />
    </>
  );
}
