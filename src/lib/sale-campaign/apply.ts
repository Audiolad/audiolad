import { rublesToMinor } from "@/lib/pricing/money";
import {
  PRICE_PROMOTION_TYPES,
  type ResolvedPracticePrice,
} from "@/lib/pricing/types";

import { discountedPriceRubles } from "./discount";
import { saleCampaignPromotionName } from "./defaults";
import type { SaleCampaign } from "./types";
import { isSaleCampaignActive } from "./window";

export function campaignIncludesAuthor(
  campaign: SaleCampaign,
  authorSlug: string | null | undefined,
): boolean {
  const slug = authorSlug?.trim().toLowerCase() ?? "";
  return slug.length > 0 && campaign.authorSlugs.includes(slug);
}

/**
 * Lowest valid price wins. A cheaper personal or author calendar offer stays.
 * Campaign overlay never raises the payable amount.
 */
export function applySaleCampaignToResolvedPrice(input: {
  resolved: ResolvedPracticePrice;
  campaign: SaleCampaign | null;
  authorSlug: string | null | undefined;
  now?: Date;
}): ResolvedPracticePrice {
  const { resolved, campaign } = input;

  if (
    !campaign ||
    resolved.isFree ||
    !campaignIncludesAuthor(campaign, input.authorSlug) ||
    !isSaleCampaignActive(campaign, input.now ?? new Date())
  ) {
    return resolved;
  }

  const salePrice = discountedPriceRubles(
    resolved.basePrice,
    campaign.discountPercent,
  );

  if (salePrice === null || salePrice >= resolved.finalPrice) {
    return resolved;
  }

  return {
    ...resolved,
    salePrice,
    finalPrice: salePrice,
    salePriceMinor: rublesToMinor(salePrice),
    finalPriceMinor: rublesToMinor(salePrice),
    promotion: {
      id: resolved.promotion?.id ?? campaign.slug,
      name: saleCampaignPromotionName(campaign.slug),
      promotionType: PRICE_PROMOTION_TYPES.CALENDAR,
      salePrice,
      endsAt: campaign.endAt,
      expiresAt: campaign.endAt,
      aboveTimerText: null,
      belowButtonText: null,
    },
  };
}
