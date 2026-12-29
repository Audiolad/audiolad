"use client";

import { useEffect, useState } from "react";

import { FEATURED_CARD_SECONDARY_CTA_CLASS } from "@/components/home/FeaturedProductCard";
import { MAX_TAB_BAR_HEIGHT_PX } from "@/lib/max/primary-tabs";
import {
  MAX_PRODUCT_SHARE_BUTTON_LABEL,
  MAX_PRODUCT_SHARE_COPIED_TOAST,
  MAX_PRODUCT_SHARE_FAILED_TOAST,
  shareMaxProduct,
} from "@/lib/max/share-product";

type MaxProductShareButtonProps = {
  shareUrl: string;
  title: string;
  subtitle: string | null;
};

export default function MaxProductShareButton({
  shareUrl,
  title,
  subtitle,
}: MaxProductShareButtonProps) {
  const [toast, setToast] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2400);
    return () => window.clearTimeout(timer);
  }, [toast]);

  async function handleShare() {
    if (pending) return;
    setPending(true);
    try {
      const outcome = await shareMaxProduct({ shareUrl, title, subtitle });
      if (outcome === "copied") setToast(MAX_PRODUCT_SHARE_COPIED_TOAST);
      if (outcome === "failed") setToast(MAX_PRODUCT_SHARE_FAILED_TOAST);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="mt-3" data-max-product-share="">
      <button
        type="button"
        onClick={() => {
          void handleShare();
        }}
        disabled={pending}
        className={`${FEATURED_CARD_SECONDARY_CTA_CLASS} w-full justify-center`}
      >
        {MAX_PRODUCT_SHARE_BUTTON_LABEL}
      </button>
      {toast ? (
        <p
          role="status"
          className="fixed inset-x-4 z-20 mx-auto max-w-lg rounded-2xl border border-[#eadff8] bg-white px-4 py-3 text-center text-sm font-medium text-[#7042c5] shadow-[0_10px_28px_rgba(91,62,145,0.12)]"
          style={{
            bottom: `calc(${MAX_TAB_BAR_HEIGHT_PX}px + env(safe-area-inset-bottom, 0px) + 12px)`,
          }}
          data-max-product-share-toast=""
        >
          {toast}
        </p>
      ) : null}
    </div>
  );
}
