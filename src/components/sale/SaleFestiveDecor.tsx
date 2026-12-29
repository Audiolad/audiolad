/**
 * Light New Year ornament for the sale banner.
 * Inline SVG only: a spruce sprig and three hanging balls.
 * Pointer events stay off so the countdown and links remain usable.
 */
export default function SaleFestiveDecor() {
  return (
    <div
      aria-hidden="true"
      data-sale-festive-decor
      className="pointer-events-none absolute right-2 top-0 h-[92px] w-[108px] sm:right-3 sm:h-[108px] sm:w-[132px]"
    >
      <svg
        viewBox="0 0 132 108"
        className="h-full w-full"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M78 8c10 8 18 20 22 34 3 10 2 20-2 28"
          stroke="#6f8f72"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        <path
          d="M86 18c-8 2-14 8-16 16M92 28c-9 1-16 6-19 14M98 40c-8 2-14 7-16 14M90 24c6 4 10 10 12 18M96 36c6 3 10 9 11 16"
          stroke="#7d9a78"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <path d="M28 0v22" stroke="#b7a4d8" strokeWidth="1.2" />
        <path d="M50 0v34" stroke="#b7a4d8" strokeWidth="1.2" />
        <path d="M68 0v18" stroke="#b7a4d8" strokeWidth="1.2" />
        <circle cx="28" cy="32" r="9" fill="#7042c5" />
        <circle cx="25.5" cy="29.5" r="2.2" fill="#d9c8f4" />
        <rect x="25.2" y="21.5" width="5.6" height="3.2" rx="1" fill="#c4b08a" />
        <circle cx="50" cy="46" r="11" fill="#8d6bb8" />
        <circle cx="46.8" cy="42.6" r="2.6" fill="#efe6fb" />
        <rect x="46.6" y="33.2" width="6.8" height="3.6" rx="1" fill="#c4b08a" />
        <circle cx="68" cy="28" r="8" fill="#5e8f78" />
        <circle cx="65.6" cy="25.6" r="2" fill="#d7efe4" />
        <rect x="65.4" y="18.6" width="5.2" height="3" rx="1" fill="#c4b08a" />
      </svg>
    </div>
  );
}
