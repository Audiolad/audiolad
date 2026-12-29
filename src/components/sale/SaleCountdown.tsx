"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type SaleCountdownProps = {
  endsAt: string;
};

function splitRemaining(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return { days, hours, minutes, seconds };
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export default function SaleCountdown({ endsAt }: SaleCountdownProps) {
  const router = useRouter();
  const [remainingMs, setRemainingMs] = useState(
    () => new Date(endsAt).getTime() - Date.now(),
  );

  useEffect(() => {
    const tick = () => {
      const next = new Date(endsAt).getTime() - Date.now();
      setRemainingMs(next);
      if (next <= 0) {
        router.refresh();
      }
    };

    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [endsAt, router]);

  if (remainingMs <= 0) {
    return null;
  }

  const parts = splitRemaining(remainingMs);

  return (
    <div
      data-sale-countdown
      className="mt-3 flex flex-wrap gap-2"
      aria-live="polite"
    >
      {[
        { label: "дн", value: parts.days },
        { label: "ч", value: parts.hours },
        { label: "мин", value: parts.minutes },
        { label: "сек", value: parts.seconds },
      ].map((part) => (
        <div
          key={part.label}
          className="min-w-[58px] rounded-[16px] border border-[#eadff8] bg-white px-2 py-2 text-center"
        >
          <p className="text-[18px] font-semibold leading-none text-[#25135c]">
            {pad(part.value)}
          </p>
          <p className="mt-1 text-[11px] text-[#7d70a2]">{part.label}</p>
        </div>
      ))}
    </div>
  );
}
