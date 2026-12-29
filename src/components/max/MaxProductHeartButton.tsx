"use client";

import { useState, type MouseEvent } from "react";

import { readMaxInitData } from "@/lib/max/bridge";
import { MAX_LIBRARY_SAVE_PATH } from "@/lib/max/host";

type MaxProductHeartButtonProps = {
  practiceId: string;
  initialSaved: boolean;
  guestMode: boolean;
  onRequestLogin?: () => void;
};

export default function MaxProductHeartButton({
  practiceId,
  initialSaved,
  guestMode,
  onRequestLogin,
}: MaxProductHeartButtonProps) {
  const [isSaved, setIsSaved] = useState(initialSaved);
  const [pending, setPending] = useState(false);

  async function onClick(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (guestMode) {
      onRequestLogin?.();
      return;
    }
    if (pending) return;

    const initData = readMaxInitData();
    if (!initData) {
      onRequestLogin?.();
      return;
    }

    const nextSaved = !isSaved;
    setPending(true);
    try {
      const response = await fetch(MAX_LIBRARY_SAVE_PATH, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ initData, practiceId, saved: nextSaved }),
        cache: "no-store",
      });
      const payload = await response.json().catch(() => null);
      if (response.ok && payload?.saved === nextSaved) {
        setIsSaved(nextSaved);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <button
      type="button"
      data-catalog-heart-button
      data-max-product-heart=""
      data-catalog-heart-saved={isSaved ? "true" : "false"}
      aria-label={isSaved ? "Убрать из Аудиотеки" : "Сохранить в Аудиотеку"}
      aria-pressed={isSaved}
      aria-busy={pending}
      onClick={(event) => {
        void onClick(event);
      }}
      className={`relative flex h-9 w-9 items-center justify-center rounded-full bg-white/95 text-[18px] leading-none shadow-[0_4px_12px_rgba(36,19,63,0.28)] before:absolute before:-inset-1 before:content-[''] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
        isSaved ? "text-[#7042c5]" : "text-[#4b2f86]"
      }`}
    >
      <span aria-hidden="true">{isSaved ? "♥" : "♡"}</span>
    </button>
  );
}
