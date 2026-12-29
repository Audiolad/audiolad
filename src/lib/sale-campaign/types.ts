export type SaleCampaign = {
  slug: string;
  title: string;
  startAt: string;
  endAt: string;
  discountPercent: number;
  authorSlugs: string[];
  isEnabled: boolean;
  timezone: string;
};
