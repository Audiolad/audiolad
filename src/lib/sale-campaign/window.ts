export type SaleCampaignWindow = {
  startAt: string;
  endAt: string;
  isEnabled: boolean;
};

export type SaleCampaignPhase = "before" | "during" | "after";

function toTime(value: string): number | null {
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

/**
 * Inclusive window in absolute time. Seeded timestamps are Europe/Moscow
 * offsets, so 2026-12-29 00:00 MSK through 2026-12-31 23:59:59 MSK.
 */
export function resolveSaleCampaignPhase(
  campaign: SaleCampaignWindow,
  now: Date = new Date(),
): SaleCampaignPhase {
  if (!campaign.isEnabled) {
    return "after";
  }

  const startMs = toTime(campaign.startAt);
  const endMs = toTime(campaign.endAt);
  const nowMs = now.getTime();

  if (startMs === null || endMs === null || endMs < startMs) {
    return "after";
  }

  if (nowMs < startMs) {
    return "before";
  }

  if (nowMs > endMs) {
    return "after";
  }

  return "during";
}

export function isSaleCampaignActive(
  campaign: SaleCampaignWindow,
  now: Date = new Date(),
): boolean {
  return resolveSaleCampaignPhase(campaign, now) === "during";
}
