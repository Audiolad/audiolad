import { MIN_PAID_PRICE_RUB } from "@/lib/pricing/money";

/**
 * Integer-ruble campaign price. Half-up to the nearest ruble, never below
 * the paid minimum, and always strictly below the current base price.
 */
export function discountedPriceRubles(
  basePrice: number,
  discountPercent: number,
): number | null {
  if (
    !Number.isInteger(basePrice) ||
    !Number.isInteger(discountPercent) ||
    discountPercent <= 0 ||
    discountPercent >= 100 ||
    basePrice <= 0
  ) {
    return null;
  }

  const raw = Math.round((basePrice * (100 - discountPercent)) / 100);
  const floored = Math.max(raw, MIN_PAID_PRICE_RUB);

  if (floored <= 0 || floored >= basePrice) {
    return null;
  }

  return floored;
}
