import {
  buildProductStartPayload,
  compactUuid,
  expandCompactUuid,
  parseProductStartPayload,
} from "@/lib/mini-app/product-target";
import { isValidPlaylistPublicSlug } from "@/lib/playlists/public-slug";
import { SALE_CAMPAIGN_SLUG } from "@/lib/sale-campaign/defaults";

export const MAX_MINI_APP_BOT_NAME = "id507305817690_1_bot";
export const MAX_MINI_APP_DEEP_LINK_ORIGIN = "https://max.ru";
export const AUDIOLAD_MAX_BOT_URL = `${MAX_MINI_APP_DEEP_LINK_ORIGIN}/${MAX_MINI_APP_BOT_NAME}`;
export const MAX_SALE_START_PAYLOAD = "sale";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type MaxStartTarget =
  | {
      kind: "product";
      practiceId: string;
    }
  | {
      kind: "promo";
      promoPageId: string;
    }
  | {
      kind: "playlist";
      playlistId: string;
    }
  | {
      kind: "sale";
    };

export type MaxResolvedStartTarget =
  | {
      kind: "product";
      practiceId: string;
      authorSlug: string;
      productSlug: string;
    }
  | {
      kind: "promo";
      promoPageId: string;
      authorSlug: string;
      promoSlug: string;
    }
  | {
      kind: "playlist";
      playlistId: string;
      playlistSlug: string;
    }
  | {
      kind: "sale";
    };

export function buildMaxProductStartPayload(practiceId: string): string | null {
  return buildProductStartPayload(practiceId);
}

export function buildMaxPromoStartPayload(promoPageId: string): string | null {
  const compact = compactUuid(promoPageId);
  return compact ? `g_${compact}` : null;
}

export function buildMaxPlaylistStartPayload(playlistId: string): string | null {
  const compact = compactUuid(playlistId);
  return compact ? `l_${compact}` : null;
}

export function parseMaxStartPayload(
  payload: string | null | undefined,
): MaxStartTarget | null {
  const normalized = payload?.trim();
  if (!normalized || normalized.length > 512) return null;

  const saleToken = normalized.toLowerCase();
  if (saleToken === MAX_SALE_START_PAYLOAD || saleToken === SALE_CAMPAIGN_SLUG) {
    return { kind: "sale" };
  }

  const product = parseProductStartPayload(normalized);
  if (product) {
    return { kind: "product", practiceId: product.practiceId };
  }

  const playlistMatch = normalized.match(/^l_([0-9a-f]{32})$/i);
  if (playlistMatch) {
    const playlistId = expandCompactUuid(playlistMatch[1] ?? "");
    return playlistId ? { kind: "playlist", playlistId } : null;
  }

  const match = normalized.match(/^g_([0-9a-f]{32})$/i);
  if (!match) return null;

  const promoPageId = expandCompactUuid(match[1] ?? "");
  if (!promoPageId) return null;
  return { kind: "promo", promoPageId };
}

export function buildMaxMiniAppDeepLink(payload: string): string | null {
  const normalized = payload.trim();
  if (!/^[A-Za-z0-9_-]{1,512}$/.test(normalized)) return null;

  const url = new URL(AUDIOLAD_MAX_BOT_URL);
  url.searchParams.set("startapp", normalized);
  return url.toString();
}

export function buildMaxProductDeepLink(practiceId: string): string | null {
  const payload = buildMaxProductStartPayload(practiceId);
  return payload ? buildMaxMiniAppDeepLink(payload) : null;
}

export function buildMaxPromoDeepLink(promoPageId: string): string | null {
  const payload = buildMaxPromoStartPayload(promoPageId);
  return payload ? buildMaxMiniAppDeepLink(payload) : null;
}

export function buildMaxPlaylistDeepLink(playlistId: string): string | null {
  const payload = buildMaxPlaylistStartPayload(playlistId);
  return payload ? buildMaxMiniAppDeepLink(payload) : null;
}

export function buildMaxSaleDeepLink(): string {
  return buildMaxMiniAppDeepLink(MAX_SALE_START_PAYLOAD) as string;
}

export function resolveMaxPlaylistEditorLink(playlist: {
  id: string;
  visibility: string;
  slug: string | null;
  published_at: string | null;
}): { status: "ready"; url: string } | { status: "unpublished" } {
  if (
    playlist.visibility !== "public" ||
    !playlist.published_at ||
    !isValidPlaylistPublicSlug(playlist.slug)
  ) {
    return { status: "unpublished" };
  }

  const url = buildMaxPlaylistDeepLink(playlist.id);
  return url ? { status: "ready", url } : { status: "unpublished" };
}

export function readMaxResolvedStartTarget(value: unknown): MaxResolvedStartTarget | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;

  if (row.kind === "sale") {
    return { kind: "sale" };
  }

  if (
    row.kind === "playlist" &&
    typeof row.playlistId === "string" &&
    UUID_RE.test(row.playlistId) &&
    isValidPlaylistPublicSlug(row.playlistSlug)
  ) {
    return {
      kind: "playlist",
      playlistId: row.playlistId,
      playlistSlug: row.playlistSlug.trim(),
    };
  }

  if (
    row.kind === "product" &&
    typeof row.practiceId === "string" &&
    typeof row.authorSlug === "string" &&
    typeof row.productSlug === "string" &&
    UUID_RE.test(row.practiceId) &&
    row.authorSlug.trim() &&
    row.productSlug.trim()
  ) {
    return {
      kind: "product",
      practiceId: row.practiceId,
      authorSlug: row.authorSlug.trim(),
      productSlug: row.productSlug.trim(),
    };
  }

  if (
    row.kind === "promo" &&
    typeof row.promoPageId === "string" &&
    typeof row.authorSlug === "string" &&
    typeof row.promoSlug === "string" &&
    UUID_RE.test(row.promoPageId) &&
    row.authorSlug.trim() &&
    row.promoSlug.trim()
  ) {
    return {
      kind: "promo",
      promoPageId: row.promoPageId,
      authorSlug: row.authorSlug.trim(),
      promoSlug: row.promoSlug.trim(),
    };
  }

  return null;
}
