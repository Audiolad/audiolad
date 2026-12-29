export const SALE_CAMPAIGN_SLUG = "new-year-2026";
export const SALE_PAGE_PATH = "/sale";
export const SALE_CAMPAIGN_TIMEZONE = "Europe/Moscow";

export const SALE_CAMPAIGN_AUTHOR_SLUGS = [
  "sergey-petrov",
  "zoya-petrova",
  "sergey-and-zoya",
] as const;

export const SALE_CAMPAIGN_AUTHOR_NAMES = [
  "Сергей Петров",
  "Зоя Петрова",
  "Сергей и Зоя",
] as const;

/** Real New Year window confirmed by the owner. Inclusive, Europe/Moscow. */
export const DEFAULT_NEW_YEAR_SALE_CAMPAIGN = {
  slug: SALE_CAMPAIGN_SLUG,
  title: "Новогодняя распродажа",
  startAt: "2026-12-29T00:00:00+03:00",
  endAt: "2026-12-31T23:59:59+03:00",
  discountPercent: 50,
  authorSlugs: [...SALE_CAMPAIGN_AUTHOR_SLUGS],
  isEnabled: true,
  timezone: SALE_CAMPAIGN_TIMEZONE,
} as const;

export function saleCampaignPromotionName(slug: string): string {
  return `sale-campaign:${slug}`.slice(0, 80);
}

export function saleCampaignStartToken(
  campaignSlug: string,
  practiceId: string,
): string {
  const compact = `${campaignSlug}:${practiceId}`.replace(/[^a-zA-Z0-9]/g, "");
  return `sc${compact}`.slice(0, 64).padEnd(16, "0");
}
