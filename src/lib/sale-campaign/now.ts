/**
 * Optional clock override for local screenshots of the ended state.
 * Ignored in production so a query string cannot reopen or close the sale.
 */
export function resolveSaleCampaignNow(
  preview: string | null | undefined,
  fallback: Date = new Date(),
): Date {
  if (process.env.NODE_ENV === "production") {
    return fallback;
  }

  if (preview === "ended") {
    return new Date("2027-01-01T00:00:00+03:00");
  }

  if (preview === "before") {
    return new Date("2026-12-28T12:00:00+03:00");
  }

  if (preview === "during") {
    return new Date("2026-12-30T12:00:00+03:00");
  }

  return fallback;
}
