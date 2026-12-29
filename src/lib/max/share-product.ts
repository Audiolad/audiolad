/**
 * Share an AudioLad product from the MAX mini-app.
 *
 * Official methods (MAX Bridge):
 * - https://dev.max.ru/docs/webapps/bridge — shareMaxContent({ text, link })
 * - https://dev.max.ru/docs/webapps/introduction — startapp deep links
 *
 * The shared URL is the existing product deep link
 * `https://max.ru/<bot>?startapp=p_<uuid without dashes>`, so a tap opens
 * this mini-app on that product. Media share via `mid` is not used: it
 * needs the bot to send a message first.
 */

import { getWindowWebApp, readMaxBridgeSnapshot } from "@/lib/max/bridge";
import {
  AUDIOLAD_MAX_BOT_URL,
  buildMaxProductDeepLink,
  parseMaxStartPayload,
} from "@/lib/max/startapp";
import { copyTextToClipboard } from "@/lib/playlists/public-url";

export const MAX_PRODUCT_SHARE_COPIED_TOAST = "Ссылка скопирована";
export const MAX_PRODUCT_SHARE_FAILED_TOAST = "Не удалось скопировать ссылку";
export const MAX_PRODUCT_SHARE_BUTTON_LABEL = "Поделиться";

export type MaxProductShareOutcome =
  | "shared"
  | "cancelled"
  | "copied"
  | "failed";

export function readMaxProductShareUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.origin !== "https://max.ru") return null;
  if (`${parsed.origin}${parsed.pathname}` !== AUDIOLAD_MAX_BOT_URL) return null;

  const payload = parsed.searchParams.get("startapp");
  const target = parseMaxStartPayload(payload);
  if (!target || target.kind !== "product") return null;

  return buildMaxProductDeepLink(target.practiceId);
}

export function buildMaxProductShareText(input: {
  title: string;
  subtitle: string | null;
  shareUrl: string;
}): string {
  const lines = [input.title.trim()].filter(Boolean);
  const subtitle = input.subtitle?.trim();
  if (subtitle) lines.push(subtitle);
  lines.push(input.shareUrl);
  return lines.join("\n");
}

function isDesktopMaxPlatform(platform: string | null): boolean {
  return platform === "desktop";
}

async function copyShareUrl(shareUrl: string): Promise<MaxProductShareOutcome> {
  const copied = await copyTextToClipboard(shareUrl);
  return copied ? "copied" : "failed";
}

/**
 * Opens the native MAX share sheet when Bridge supports it.
 * Desktop MAX and a missing Bridge fall back to copying the deep link.
 * Must be called from a user click: MAX Bridge ignores share without one.
 */
export async function shareMaxProduct(input: {
  shareUrl: string;
  title: string;
  subtitle: string | null;
}): Promise<MaxProductShareOutcome> {
  const shareUrl = readMaxProductShareUrl(input.shareUrl);
  if (!shareUrl) return "failed";

  const text = buildMaxProductShareText({
    title: input.title,
    subtitle: input.subtitle,
    shareUrl,
  });
  const snapshot = readMaxBridgeSnapshot();
  const webApp = getWindowWebApp();

  if (
    snapshot.inMax &&
    !isDesktopMaxPlatform(snapshot.platform) &&
    typeof webApp?.shareMaxContent === "function"
  ) {
    try {
      const result = await webApp.shareMaxContent({ text, link: shareUrl });
      if (result?.status === "cancelled") return "cancelled";
      if (result?.status === "shared") return "shared";
    } catch {
      // Fall through to copy when the native sheet is unavailable.
    }
  }

  return copyShareUrl(shareUrl);
}
