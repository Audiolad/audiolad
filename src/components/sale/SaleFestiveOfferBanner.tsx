import SaleFestiveDecor from "@/components/sale/SaleFestiveDecor";
import type { SaleCampaign } from "@/lib/sale-campaign/types";
import { resolveSaleCampaignPhase } from "@/lib/sale-campaign/window";

type SaleFestiveOfferBannerProps = {
  campaign: SaleCampaign;
  now?: Date;
};

export default function SaleFestiveOfferBanner({
  campaign,
  now = new Date(),
}: SaleFestiveOfferBannerProps) {
  const phase = resolveSaleCampaignPhase(campaign, now);
  const active = phase === "during";

  return (
    <section
      data-sale-festive-offer={phase}
      className="relative mt-4 overflow-hidden rounded-[24px] border border-[#e8def5] bg-[#faf6ff] px-4 py-4 sm:px-5"
    >
      <SaleFestiveDecor />
      <div className="relative z-[1] pr-[104px] sm:pr-[128px]">
        <p className="text-[12px] font-medium uppercase tracking-[0.08em] text-[#7042c5]">
          Новогодняя распродажа
        </p>
        <p className="mt-1 text-[18px] font-semibold leading-6 text-[#25135c] sm:text-[20px]">
          {active
            ? `Скидка ${campaign.discountPercent}% на продукты наших авторов`
            : "Продукты наших авторов"}
        </p>
        <p className="mt-2 text-sm leading-6 text-[#7d70a2]">
          {active
            ? `Скидка ${campaign.discountPercent}% на платные продукты Сергея Петрова, Зои Петровой и «Сергей и Зоя». Каждый продукт покупается отдельно.`
            : "Платные продукты Сергея Петрова, Зои Петровой и «Сергей и Зоя». Сейчас действует обычная цена."}
        </p>
      </div>
    </section>
  );
}
