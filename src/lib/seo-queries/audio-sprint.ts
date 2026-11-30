/**
 * AudioSprint v1 «Осень звучит».
 *
 * Membership and labels only. Occupancy stays on seo_query_reservations.
 * Practice reservation and product linking stay on the PR #698 path
 * (publication_class=practice). This module does not widen that gate.
 */

import { buildAuthorProductCreateHref } from "@/lib/seo-queries/reservation-product-create-href";
import {
  isSeoActiveReservationLimitReached,
  type SeoQueryLifecycle,
} from "@/lib/seo-queries/types";

export const AUDIO_SPRINT_OSEN_ZVUCHIT_SLUG = "osen-zvuchit-2026";
export const AUDIO_SPRINT_OSEN_ZVUCHIT_TITLE = "Осень звучит";
export const AUDIO_SPRINT_OSEN_ZVUCHIT_DESCRIPTION =
  "Выберите свободный запрос и создайте по нему бесплатный аудиопродукт в каталог. Музыка создаётся в разделе «Музыка», медитации, аффирмации и практики — через «Продукт» → «Аудиопрактика».";

/**
 * Sprint window: 3–18 October 2026 inclusive (Moscow time), so the sprint ends at
 * 2026-10-19 00:00 MSK. Only the author-facing promo (the cabinet nav tab and the
 * dashboard banner) is gated. Sprint pages, routes, queries, reservations,
 * results and admin tooling stay available after the end.
 */
export const AUDIO_SPRINT_OSEN_ZVUCHIT_PROMO_ENDS_AT = "2026-10-19T00:00:00+03:00";

const AUDIO_SPRINT_OSEN_ZVUCHIT_PROMO_ENDS_AT_MS = Date.parse(
  AUDIO_SPRINT_OSEN_ZVUCHIT_PROMO_ENDS_AT,
);

/** true while the sprint window is open (pure, time injectable). */
export function isAudioSprintOsenZvuchitPromoActive(
  now: Date | number = Date.now(),
): boolean {
  const at = typeof now === "number" ? now : now.getTime();
  if (!Number.isFinite(at)) return false;
  return at < AUDIO_SPRINT_OSEN_ZVUCHIT_PROMO_ENDS_AT_MS;
}

/**
 * Build-time switch for the author-facing promo. Off since the sprint ended
 * (owner, 19.10.2026): the promo renders identically on the server and in the
 * browser and never depends on the visitor's clock.
 */
export const AUDIO_SPRINT_OSEN_ZVUCHIT_PROMO_ENABLED: boolean = false;

/**
 * Whether the author UI shows the sprint promo. With the switch off no clock is
 * read, so SSR and hydration always agree. If the switch is ever turned on, the
 * promo still hides itself after the sprint end date.
 */
export function isAudioSprintOsenZvuchitPromoVisible(
  now?: Date | number,
): boolean {
  if (!AUDIO_SPRINT_OSEN_ZVUCHIT_PROMO_ENABLED) return false;
  return isAudioSprintOsenZvuchitPromoActive(now ?? Date.now());
}

/**
 * AudioSprint «Вкус жизни» (Company Core eb792a06): 14–29 November 2026 inclusive
 * (Moscow time). Own sprint row and query set; reservations, title lock and the
 * moderation gate use the same mechanism as «Осень звучит».
 */
export const AUDIO_SPRINT_VKUS_ZHIZNI_SLUG = "vkus-zhizni-2026";
export const AUDIO_SPRINT_VKUS_ZHIZNI_TITLE = "Вкус жизни";
export const AUDIO_SPRINT_VKUS_ZHIZNI_DESCRIPTION =
  "Выберите свободный запрос и создайте по нему бесплатный аудиопродукт в каталог. Музыка создаётся в разделе «Музыка», медитации – через «Продукт» → «Аудиопрактика».";
export const AUDIO_SPRINT_VKUS_ZHIZNI_PROMO_ENDS_AT = "2026-11-30T00:00:00+03:00";
export const AUDIO_SPRINT_VKUS_ZHIZNI_NAV_LABEL = "Аудиоспринт «Вкус жизни»";
/** Queries at sprint start (approved list 13.11.2026, t1427u; minus one, t1429u). */
export const AUDIO_SPRINT_VKUS_ZHIZNI_QUERY_COUNT = 265;

const AUDIO_SPRINT_VKUS_ZHIZNI_PROMO_ENDS_AT_MS = Date.parse(
  AUDIO_SPRINT_VKUS_ZHIZNI_PROMO_ENDS_AT,
);

/**
 * Build-time switch for the author-facing promo. Off since the sprint ended
 * (owner, 30.11.2026): the promo renders identically on the server and in the
 * browser and never depends on the visitor's clock.
 */
export const AUDIO_SPRINT_VKUS_ZHIZNI_PROMO_ENABLED: boolean = false;

/** true while the «Вкус жизни» window is open (pure, time injectable). */
export function isAudioSprintVkusZhizniPromoActive(
  now: Date | number = Date.now(),
): boolean {
  const at = typeof now === "number" ? now : now.getTime();
  if (!Number.isFinite(at)) return false;
  return at < AUDIO_SPRINT_VKUS_ZHIZNI_PROMO_ENDS_AT_MS;
}

/**
 * Whether the author UI shows the «Вкус жизни» promo (tab + banner).
 * With the switch off no clock is read, so SSR and hydration always agree.
 * If the switch is ever turned on, the promo still hides itself after the
 * sprint end date. The sprint page, landing, reservations and admin stay.
 */
export function isAudioSprintVkusZhizniPromoVisible(
  now?: Date | number,
): boolean {
  if (!AUDIO_SPRINT_VKUS_ZHIZNI_PROMO_ENABLED) return false;
  return isAudioSprintVkusZhizniPromoActive(now ?? Date.now());
}

/** Sprints whose queries carry the title lock and the moderation gate. */
export const AUDIO_SPRINT_ENABLED_SLUGS = [
  AUDIO_SPRINT_OSEN_ZVUCHIT_SLUG,
  AUDIO_SPRINT_VKUS_ZHIZNI_SLUG,
] as const;

/** First release shows the initial pool only. Reserve stays hidden. */
export const reservePoolEnabled = false;

export const AUDIO_SPRINT_AUTHOR_GROUPS = ["music", "voice"] as const;

export type AudioSprintAuthorGroup = (typeof AUDIO_SPRINT_AUTHOR_GROUPS)[number];

export const AUDIO_SPRINT_GROUP_LABEL: Record<AudioSprintAuthorGroup, string> = {
  music: "Музыка",
  voice: "Медитации и практики",
};

/** Group label per sprint: «Вкус жизни» has exactly «Музыка» and «Медитации». */
export function audioSprintGroupLabel(
  sprintSlug: string | null | undefined,
  group: AudioSprintAuthorGroup,
): string {
  if (sprintSlug === AUDIO_SPRINT_VKUS_ZHIZNI_SLUG && group === "voice") {
    return "Медитации";
  }
  return AUDIO_SPRINT_GROUP_LABEL[group];
}

export function audioSprintDescription(sprintSlug: string | null | undefined): string {
  return sprintSlug === AUDIO_SPRINT_VKUS_ZHIZNI_SLUG
    ? AUDIO_SPRINT_VKUS_ZHIZNI_DESCRIPTION
    : AUDIO_SPRINT_OSEN_ZVUCHIT_DESCRIPTION;
}

export type AudioSprintPool = "initial" | "reserve";

export type AudioSprintQueryCard = {
  releasedToGeneralAt?: string | null;
  id: string;
  queryText: string;
  authorGroup: AudioSprintAuthorGroup;
  pool: AudioSprintPool;
  lifecycle: SeoQueryLifecycle;
  reservationId: string | null;
  expiresAt: string | null;
  productId: string | null;
  reservedByCurrentUser: boolean;
  reservationWorkspaceName: string | null;
  reservationWorkspaceSlug: string | null;
  transferReservationId: string | null;
};

export type AudioSprintTitleLock = {
  queryText: string;
};

export const AUDIO_SPRINT_TITLE_LOCKED_CODE = "audio_sprint_title_locked";
export const AUDIO_SPRINT_TITLE_LOCKED_MESSAGE =
  "Название продукта спринта совпадает с поисковым запросом и не меняется.";

export const AUDIO_SPRINT_MUST_BE_FREE_CODE = "audio_sprint_must_be_free";
export const AUDIO_SPRINT_MUST_BE_FREE_MESSAGE =
  "Продукт спринта можно отправить на модерацию только бесплатным.";

export const AUDIO_SPRINT_MUST_BE_LISTED_CODE = "audio_sprint_must_be_listed";
export const AUDIO_SPRINT_MUST_BE_LISTED_MESSAGE =
  "Продукт спринта должен быть открыт в каталоге.";

export const AUDIO_SPRINT_SEO_REQUIRED_CODE = "audio_sprint_seo_required";
export const AUDIO_SPRINT_SEO_REQUIRED_MESSAGE =
  "Заполните подназвание, описание, заголовок и описание для поиска, не менее 3 пунктов «Как слушать / Как проходить», не менее 3 вопросов и ответов и обложку.";

export const AUDIO_SPRINT_CLASS_MISMATCH_CODE = "audio_sprint_class_mismatch";
export const AUDIO_SPRINT_CLASS_MISMATCH_MESSAGE =
  "Тип продукта не соответствует разделу спринта. Для музыкального запроса выберите «Музыка», для медитации, аффирмации или практики — «Продукт» → «Аудиопрактика».";

/** Sprint minimum; the shared editor intentionally allows authors to add more. */
export const AUDIO_SPRINT_USAGE_ITEM_COUNT = 3;
export const AUDIO_SPRINT_FAQ_ITEM_COUNT = 3;

/**
 * Reserve POST conflict codes that mean the query is no longer free.
 * `already_reserved` is another author's live reservation (in progress).
 * `occupied_by_published_product` is a published product on that query.
 */
export function audioSprintReserveConflictLifecycle(
  code: string,
): "in_progress" | "published" | null {
  if (code === "seo_query_occupied_by_published_product") return "published";
  if (code === "seo_query_already_reserved") return "in_progress";
  return null;
}

export function isAudioSprintAuthorGroup(
  value: string,
): value is AudioSprintAuthorGroup {
  return value === "music" || value === "voice";
}

export function audioSprintPublicationClass(
  authorGroup: AudioSprintAuthorGroup,
): "release" | "practice" {
  return authorGroup === "music" ? "release" : "practice";
}

/**
 * Valid sprint product pair.
 *
 * music author_group matches publication_class `release` or product_kind `music`.
 * voice author_group matches publication_class `practice`
 * (and not a music or audio-post kind).
 *
 * A mismatch is not a valid sprint product. Title lock is not applied.
 * Submit rejects with `audio_sprint_class_mismatch` so the query cannot be
 * sent to moderation under the wrong class and cannot skip the packaging gate.
 */
export function audioSprintProductMatchesGroup(input: {
  authorGroup: string | null | undefined;
  publicationClass: string | null | undefined;
  productKind: string | null | undefined;
}): boolean {
  const publicationClass = input.publicationClass?.trim() ?? "";
  const productKind = input.productKind?.trim() ?? "";
  if (input.authorGroup === "music") {
    return publicationClass === "release" || productKind === "music";
  }
  if (input.authorGroup === "voice") {
    if (publicationClass !== "practice") return false;
    if (productKind === "music" || productKind === "audio_post") return false;
    return true;
  }
  return false;
}

function filledText(value: string | null | undefined): string {
  return value?.trim() ?? "";
}

/** Cover is present when a legacy URL or an image manifest variant path exists. */
export function audioSprintHasCover(input: {
  coverUrl: string | null | undefined;
  coverImage: unknown;
}): boolean {
  if (filledText(input.coverUrl)) return true;
  const image = input.coverImage;
  if (!image || typeof image !== "object") return false;
  const variants = (image as { variants?: unknown }).variants;
  if (!variants || typeof variants !== "object") return false;
  return Object.values(variants as Record<string, unknown>).some((variant) => {
    if (!variant || typeof variant !== "object") return false;
    const variantPath = (variant as { path?: unknown }).path;
    return typeof variantPath === "string" && variantPath.trim().length > 0;
  });
}

export function audioSprintEnabledPools(
  showReservePool: boolean = reservePoolEnabled,
): AudioSprintPool[] {
  return showReservePool ? ["initial", "reserve"] : ["initial"];
}

export function isAudioSprintPoolVisible(
  pool: string,
  showReservePool: boolean = reservePoolEnabled,
): pool is AudioSprintPool {
  return audioSprintEnabledPools(showReservePool).includes(pool as AudioSprintPool);
}

export function compareAudioSprintQueryText(left: string, right: string): number {
  return left.localeCompare(right, "ru", { sensitivity: "base" });
}

export function sortAudioSprintQueriesByCanonicalText<
  T extends { queryText: string },
>(items: readonly T[]): T[] {
  return [...items].sort((left, right) =>
    compareAudioSprintQueryText(left.queryText, right.queryText),
  );
}

/** Fields the author-cabinet sprint list uses when ranking cards. */
export type AudioSprintListingSortable = {
  queryText: string;
  lifecycle: SeoQueryLifecycle;
  reservedByCurrentUser?: boolean;
  reservationId?: string | null;
  releasedToGeneralAt?: string | null;
};

/**
 * Author-cabinet list order: free and reserved queries stay together in
 * the existing primary order (alphabetical, ru, base sensitivity). That
 * includes the current user's bookings, reservations in another of the
 * author's workspaces, bookings by others, and items in moderation.
 * Only published queries sink to the bottom, then topics already released
 * to the general SEO pool, also alphabetically within each of those groups.
 *
 * After reserve, the card stays in place: available → in_progress does not
 * change rank, and the text order is unchanged. A page refresh uses the
 * same sort, so the row does not jump.
 */
export function audioSprintListingSortRank(
  item: AudioSprintListingSortable,
): number {
  if (item.releasedToGeneralAt) return 2;
  if (item.lifecycle === "published") return 1;
  return 0;
}

export function sortAudioSprintQueriesForListing<
  T extends AudioSprintListingSortable,
>(items: readonly T[]): T[] {
  return [...items].sort((left, right) => {
    const rank =
      audioSprintListingSortRank(left) - audioSprintListingSortRank(right);
    if (rank !== 0) return rank;
    return compareAudioSprintQueryText(left.queryText, right.queryText);
  });
}

export function selectVisibleAudioSprintQueries<
  T extends { pool: string; authorGroup: string; queryText: string },
>(
  items: readonly T[],
  showReservePool: boolean = reservePoolEnabled,
): T[] {
  return sortAudioSprintQueriesByCanonicalText(
    items.filter(
      (item) =>
        isAudioSprintPoolVisible(item.pool, showReservePool) &&
        isAudioSprintAuthorGroup(item.authorGroup),
    ),
  );
}

export function canReserveAudioSprintQuery(input: {
  lifecycle: SeoQueryLifecycle;
  isOwnReservation: boolean;
  activeReservationCount: number;
}): boolean {
  if (input.isOwnReservation) return false;
  if (input.lifecycle !== "available") return false;
  return !isSeoActiveReservationLimitReached(input.activeReservationCount);
}

export function buildAudioSprintProductCreateHref(input: {
  authorSlug: string;
  reservationId: string;
  authorGroup: AudioSprintAuthorGroup;
}): string {
  return buildAuthorProductCreateHref({
    authorSlug: input.authorSlug,
    reservationId: input.reservationId,
    publicationClass: audioSprintPublicationClass(input.authorGroup),
  });
}

export function audioSprintHref(
  authorSlug?: string | null,
  sprintSlug: string = AUDIO_SPRINT_OSEN_ZVUCHIT_SLUG,
): string {
  const params = new URLSearchParams();
  const slug = authorSlug?.trim() ?? "";
  if (slug) params.set("author", slug);
  const query = params.toString();
  const path = `/author-dashboard/audio-sprints/${encodeURIComponent(sprintSlug)}`;
  return query ? `${path}?${query}` : path;
}

export function evaluateAudioSprintTitleSave(input: {
  sprintQueryText: string | null;
  nextTitle: string;
}): { code: string; message: string } | null {
  const queryText = input.sprintQueryText?.trim() ?? "";
  if (!queryText) return null;
  if (input.nextTitle.trim() === queryText) return null;
  return {
    code: AUDIO_SPRINT_TITLE_LOCKED_CODE,
    message: AUDIO_SPRINT_TITLE_LOCKED_MESSAGE,
  };
}

export function evaluateAudioSprintModerationGate(input: {
  isSprintProduct: boolean;
  authorGroup: string | null;
  publicationClass: string | null;
  productKind: string | null;
  isFree: boolean;
  catalogVisibility: string | null;
  isCatalogListed: boolean;
  title: string;
  queryText: string;
  subtitle: string | null;
  description: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  usageItems: ReadonlyArray<{ content?: string | null }>;
  faqItems: ReadonlyArray<{ question?: string | null; answer?: string | null }>;
  coverUrl: string | null;
  coverImage: unknown;
}): { code: string; message: string } | null {
  if (!input.isSprintProduct) return null;

  if (
    !audioSprintProductMatchesGroup({
      authorGroup: input.authorGroup,
      publicationClass: input.publicationClass,
      productKind: input.productKind,
    })
  ) {
    return {
      code: AUDIO_SPRINT_CLASS_MISMATCH_CODE,
      message: AUDIO_SPRINT_CLASS_MISMATCH_MESSAGE,
    };
  }

  const queryText = input.queryText.trim();
  if (!queryText || input.title.trim() !== queryText) {
    return {
      code: AUDIO_SPRINT_TITLE_LOCKED_CODE,
      message: AUDIO_SPRINT_TITLE_LOCKED_MESSAGE,
    };
  }

  if (input.isFree !== true) {
    return {
      code: AUDIO_SPRINT_MUST_BE_FREE_CODE,
      message: AUDIO_SPRINT_MUST_BE_FREE_MESSAGE,
    };
  }

  if (input.catalogVisibility !== "listed" || input.isCatalogListed !== true) {
    return {
      code: AUDIO_SPRINT_MUST_BE_LISTED_CODE,
      message: AUDIO_SPRINT_MUST_BE_LISTED_MESSAGE,
    };
  }

  const usageCount = input.usageItems.filter((item) => filledText(item.content)).length;
  const faqCount = input.faqItems.filter(
    (item) => filledText(item.question) && filledText(item.answer),
  ).length;
  const missing: string[] = [];

  if (!filledText(input.subtitle)) missing.push("подназвание");
  if (!filledText(input.description)) missing.push("описание");
  if (!filledText(input.seoTitle)) missing.push("заголовок для поиска");
  if (!filledText(input.seoDescription)) missing.push("описание для поиска");
  if (usageCount < AUDIO_SPRINT_USAGE_ITEM_COUNT) {
    missing.push(
      `пункты «Как слушать / Как проходить»: ${usageCount} из минимум ${AUDIO_SPRINT_USAGE_ITEM_COUNT}`,
    );
  }
  if (faqCount < AUDIO_SPRINT_FAQ_ITEM_COUNT) {
    missing.push(
      `вопросы и ответы: ${faqCount} из минимум ${AUDIO_SPRINT_FAQ_ITEM_COUNT}`,
    );
  }
  if (
    !audioSprintHasCover({
      coverUrl: input.coverUrl,
      coverImage: input.coverImage,
    })
  ) {
    missing.push("обложка");
  }

  if (missing.length > 0) {
    return {
      code: AUDIO_SPRINT_SEO_REQUIRED_CODE,
      message: `Для модерации не хватает: ${missing.join(", ")}.`,
    };
  }

  return null;
}
