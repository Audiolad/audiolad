import type { SupabaseClient } from "@supabase/supabase-js";

import { DEFAULT_NEW_YEAR_SALE_CAMPAIGN, SALE_CAMPAIGN_SLUG } from "./defaults";
import type { SaleCampaign } from "./types";

type CampaignRow = {
  slug: string;
  title: string;
  start_at: string;
  end_at: string;
  discount_percent: number;
  author_slugs: string[] | null;
  is_enabled: boolean;
  timezone: string | null;
};

function mapCampaignRow(row: CampaignRow): SaleCampaign | null {
  if (
    typeof row.slug !== "string" ||
    typeof row.title !== "string" ||
    typeof row.start_at !== "string" ||
    typeof row.end_at !== "string" ||
    !Number.isInteger(row.discount_percent)
  ) {
    return null;
  }

  const authorSlugs = Array.isArray(row.author_slugs)
    ? row.author_slugs
        .filter((slug): slug is string => typeof slug === "string")
        .map((slug) => slug.trim().toLowerCase())
        .filter(Boolean)
    : [];

  if (authorSlugs.length === 0) {
    return null;
  }

  return {
    slug: row.slug,
    title: row.title,
    startAt: row.start_at,
    endAt: row.end_at,
    discountPercent: row.discount_percent,
    authorSlugs,
    isEnabled: row.is_enabled === true,
    timezone: row.timezone?.trim() || "Europe/Moscow",
  };
}

export function fallbackSaleCampaign(): SaleCampaign {
  return {
    slug: DEFAULT_NEW_YEAR_SALE_CAMPAIGN.slug,
    title: DEFAULT_NEW_YEAR_SALE_CAMPAIGN.title,
    startAt: DEFAULT_NEW_YEAR_SALE_CAMPAIGN.startAt,
    endAt: DEFAULT_NEW_YEAR_SALE_CAMPAIGN.endAt,
    discountPercent: DEFAULT_NEW_YEAR_SALE_CAMPAIGN.discountPercent,
    authorSlugs: [...DEFAULT_NEW_YEAR_SALE_CAMPAIGN.authorSlugs],
    isEnabled: DEFAULT_NEW_YEAR_SALE_CAMPAIGN.isEnabled,
    timezone: DEFAULT_NEW_YEAR_SALE_CAMPAIGN.timezone,
  };
}

export async function loadSaleCampaign(
  supabase: SupabaseClient,
  slug: string = SALE_CAMPAIGN_SLUG,
): Promise<SaleCampaign> {
  const { data, error } = await supabase
    .from("platform_sale_campaigns")
    .select(
      "slug, title, start_at, end_at, discount_percent, author_slugs, is_enabled, timezone",
    )
    .eq("slug", slug)
    .maybeSingle();

  if (error || !data) {
    return fallbackSaleCampaign();
  }

  return mapCampaignRow(data as CampaignRow) ?? fallbackSaleCampaign();
}

export async function loadSaleCampaignSafe(
  supabase: SupabaseClient,
  slug: string = SALE_CAMPAIGN_SLUG,
): Promise<SaleCampaign> {
  try {
    return await loadSaleCampaign(supabase, slug);
  } catch (error) {
    console.error(
      "sale_campaign_load_error",
      error instanceof Error ? error.message : error,
    );
    return fallbackSaleCampaign();
  }
}
