"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";

import AddToPlaylistSheet from "@/components/playlists/AddToPlaylistSheet";
import { buildAuthRouteHref } from "@/lib/auth/routes";

type Props = {
  practiceId: string;
  practiceTitle: string;
  isAuthenticated: boolean;
  signInReturnPath: string;
  className?: string;
};

export default function ProductAddToPlaylistButton({
  practiceId,
  practiceTitle,
  isAuthenticated,
  signInReturnPath,
  className = "relative",
}: Props) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  function closeSheet() {
    setOpen(false);
    queueMicrotask(() => buttonRef.current?.focus());
  }

  const buttonClass = `${className} inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/95 text-[#4b2f86] shadow-[0_4px_12px_rgba(36,19,63,0.28)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7042c5]`;
  const icon = (
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M4 6h12M4 11h12M4 16h6M17 14v8M13 18h8" />
    </svg>
  );

  if (!isAuthenticated) {
    return (
      <Link
        href={buildAuthRouteHref("/auth/sign-in", signInReturnPath)}
        aria-label="В плейлист"
        title="В плейлист"
        className={buttonClass}
      >
        {icon}
      </Link>
    );
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label="В плейлист"
        title="В плейлист"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className={buttonClass}
      >
        {icon}
      </button>
      {typeof document !== "undefined" ? createPortal(
        <AddToPlaylistSheet
          practiceId={practiceId}
          practiceTitle={practiceTitle}
          open={open}
          onClose={closeSheet}
        />,
        document.body,
      ) : null}
    </>
  );
}
