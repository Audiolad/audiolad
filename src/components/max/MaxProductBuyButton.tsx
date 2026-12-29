"use client";

import { useEffect, useState } from "react";

import { FEATURED_CARD_PRIMARY_CTA_CLASS } from "@/components/home/FeaturedProductCard";
import { openMaxExternalLink, readMaxInitData } from "@/lib/max/bridge";
import { MAX_CHECKOUT_PATH } from "@/lib/max/host";
import { BUY_ACTION_LABEL } from "@/lib/ui/action-labels";

const AUDIOLAD_ORIGIN = "https://audiolad.ru";

type MaxProductBuyButtonProps = {
  authorSlug: string;
  productSlug: string;
  priceMinor: number | null;
  guestMode: boolean;
  onRequestLogin?: () => void;
  onReturnFromPayment?: () => void;
};

function openLegal(path: string) {
  openMaxExternalLink(new URL(path, AUDIOLAD_ORIGIN).toString());
}

export function MaxProductPurchaseLegalNote() {
  const linkClassName =
    "text-[#7042c5] underline-offset-2 hover:underline focus-visible:rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7042c5]";

  return (
    <p
      data-practice-hero-legal
      className="practice-product-hero__legal mt-2 text-xs leading-5 text-[#7d70a2]"
    >
      Нажимая кнопку оплаты, вы соглашаетесь с условиями{" "}
      <button type="button" onClick={() => openLegal("/offer")} className={linkClassName}>
        публичной оферты
      </button>{" "}
      и{" "}
      <button
        type="button"
        onClick={() => openLegal("/payment-and-refund")}
        className={linkClassName}
      >
        правилами оплаты и возврата
      </button>
      .
    </p>
  );
}

export default function MaxProductBuyButton({
  authorSlug,
  productSlug,
  priceMinor,
  guestMode,
  onRequestLogin,
  onReturnFromPayment,
}: MaxProductBuyButtonProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [awaitingPayment, setAwaitingPayment] = useState(false);

  useEffect(() => {
    if (!awaitingPayment || !onReturnFromPayment) return;
    const refresh = () => {
      if (document.visibilityState === "visible") onReturnFromPayment();
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [awaitingPayment, onReturnFromPayment]);

  async function handleBuy() {
    if (guestMode) {
      onRequestLogin?.();
      return;
    }
    const initData = readMaxInitData();
    if (!initData) {
      onRequestLogin?.();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(MAX_CHECKOUT_PATH, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          initData,
          authorSlug,
          productSlug,
          expectedAmountMinor: priceMinor,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      const payload = (await response.json().catch(() => null)) as {
        paymentLink?: unknown;
        reason?: unknown;
      } | null;
      if (response.status === 401 || response.status === 403) {
        onRequestLogin?.();
        return;
      }
      const link = typeof payload?.paymentLink === "string" ? payload.paymentLink : "";
      if (!response.ok || !link.startsWith("https://")) {
        setError(
          payload?.reason === "price_changed"
            ? "Цена изменилась или акция закончилась. Обновите страницу."
            : "Не удалось перейти к оплате. Попробуйте ещё раз.",
        );
        return;
      }
      setAwaitingPayment(true);
      if (!openMaxExternalLink(link)) {
        window.location.assign(link);
      }
    } catch {
      setError("Не удалось перейти к оплате. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div data-max-product-buy="">
      <button
        type="button"
        data-max-buy=""
        onClick={() => {
          void handleBuy();
        }}
        disabled={busy}
        aria-busy={busy}
        className={FEATURED_CARD_PRIMARY_CTA_CLASS}
      >
        {busy ? "Подготавливаем оплату…" : BUY_ACTION_LABEL}
      </button>
      {error ? (
        <p className="mt-2 text-sm text-[#8d4d57]" role="status">
          {error}
        </p>
      ) : null}
    </div>
  );
}
