import SaleCountdown from "@/components/sale/SaleCountdown";
import SaleFestiveDecor from "@/components/sale/SaleFestiveDecor";
import type { SaleCampaign } from "@/lib/sale-campaign/types";
import { resolveSaleCampaignPhase } from "@/lib/sale-campaign/window";

type SaleCampaignBannerProps = {
  campaign: SaleCampaign;
  now?: Date;
};

export default function SaleCampaignBanner({
  campaign,
  now = new Date(),
}: SaleCampaignBannerProps) {
  const phase = resolveSaleCampaignPhase(campaign, now);
  const active = phase === "during";

  return (
    <section
      data-sale-banner={phase}
      className="relative overflow-hidden rounded-[24px] border border-[#e8def5] bg-[#faf6ff] px-4 py-4 sm:px-5"
    >
      <SaleFestiveDecor />
      <div className="relative z-[1] pr-[104px] sm:pr-[128px]">
        <p className="text-[12px] font-medium uppercase tracking-[0.08em] text-[#7042c5]">
          {active ? "Распродажа" : "Каталог авторов"}
        </p>
        <h1 className="mt-1 text-[22px] font-semibold leading-7 text-[#25135c] sm:text-[26px]">
          {campaign.title}
        </h1>
        <p className="mt-2 text-sm leading-6 text-[#7d70a2]">
          {active
            ? `Скидка ${campaign.discountPercent}% на платные продукты Сергея Петрова, Зои Петровой и «Сергей и Зоя». Каждый продукт покупается отдельно.`
            : "Платные продукты Сергея Петрова, Зои Петровой и «Сергей и Зоя». Сейчас действует обычная цена."}
        </p>
      </div>
      {active ? (
        <div className="relative z-[1]">
          <SaleCountdown endsAt={campaign.endAt} />
        </div>
      ) : null}
    </section>
  );
}
