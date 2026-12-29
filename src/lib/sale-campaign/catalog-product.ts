import { formatRubles } from "@/lib/products/price-format";

import { campaignIncludesAuthor } from "./apply";
import { discountedPriceRubles } from "./discount";
import type { SaleCampaign } from "./types";
import { isSaleCampaignActive } from "./window";

type PricedCatalogProduct = {
  authorSlug: string | null;
  isFree: boolean;
  price: number | null;
  compareAtPrice?: number | null;
  priceLabel: string;
  compareAtPriceLabel?: string | null;
};

export function applySaleCampaignToCatalogProduct<T extends PricedCatalogProduct>(
  product: T,
  campaign: SaleCampaign | null,
  now: Date = new Date(),
): T {
  if (
    !campaign ||
    product.isFree ||
    typeof product.price !== "number" ||
    !campaignIncludesAuthor(campaign, product.authorSlug) ||
    !isSaleCampaignActive(campaign, now)
  ) {
    return product;
  }

  const basePrice =
    typeof product.compareAtPrice === "number" && product.compareAtPrice > product.price
      ? product.compareAtPrice
      : product.price;
  const salePrice = discountedPriceRubles(basePrice, campaign.discountPercent);

  if (salePrice === null || salePrice >= product.price) {
    return product;
  }

  return {
    ...product,
    price: salePrice,
    compareAtPrice: basePrice,
    priceLabel: formatRubles(salePrice),
    compareAtPriceLabel: formatRubles(basePrice),
  };
}
