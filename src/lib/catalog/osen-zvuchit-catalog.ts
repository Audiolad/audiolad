/**
 * Public catalog selection for AudioSprint «Осень звучит».
 *
 * Sprint products are not a catalog tag, collection, or topic. Membership
 * lives in seo_sprint_queries (slug osen-zvuchit-2026) plus the product
 * link (practices.primary_seo_query_id / seo_query_reservations). Those
 * tables are not readable by the public catalog role, and this change does
 * not add a column or migration.
 *
 * The public identifier that already exists on catalog rows is the product
 * title: sprint rules require it to equal the reserved query. The initial
 * pool below is the 100 phrases seeded for authors (56 music, 44 voice).
 * The reserve pool stayed hidden and is not part of this filter.
 *
 * A listed free product is included when that title matches and the product
 * was created or published inside the sprint window (3–18 October 2026,
 * Moscow). Title matches from before the window, and products created only
 * after it, stay out and are reported as data gaps.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { BUSINESS_ONLY_COLUMN } from "@/lib/products/business-only";
import { normalizeSeoQueryText } from "@/lib/seo-queries/published-query-occupancy";

export const OSEN_ZVUCHIT_CATALOG_SPRINT = "osen-zvuchit-2026";
export const OSEN_ZVUCHIT_CATALOG_HREF = "/catalog?sprint=osen-zvuchit-2026";

/** 3 October 2026 00:00 Moscow, inclusive. */
export const OSEN_ZVUCHIT_SPRINT_START_MS = Date.parse("2026-10-03T00:00:00+03:00");
/** 19 October 2026 00:00 Moscow: the first instant after 18 October. */
export const OSEN_ZVUCHIT_SPRINT_END_MS = Date.parse("2026-10-19T00:00:00+03:00");

export const OSEN_ZVUCHIT_INITIAL_QUERY_TITLES = [

  "Босса нова музыка для кофейни",
  "Волшебная осенняя музыка",
  "Грустная осенняя музыка",
  "Детская осенняя музыка без слов",
  "Джазовая музыка для кофеен",
  "Звук дождя для глубокого сна",
  "Звук дождя для сна и отдыха",
  "Звуки осеннего леса",
  "Китайская музыка для релакса",
  "Красивая музыка для массажа",
  "Красивая музыка для релакса и отдыха",
  "Легкая музыка для релакса",
  "Музыка для занятий творчеством",
  "Музыка для кофейни джаз",
  "Музыка для массажа и расслабления",
  "Музыка для массажа и спа",
  "Музыка для осенней прогулки",
  "Музыка для осенней ярмарки",
  "Музыка для релакса джаз",
  "Музыка для релакса осень",
  "Музыка для релакса пианино",
  "Музыка для релакса саксофон",
  "Музыка для уютного вечера",
  "Музыка осеннего утра",
  "Музыка осенней природы",
  "Музыка релакс для йоги",
  "Музыка релакс для медитации",
  "Музыка релакс для работы",
  "Музыка релакс для рисования",
  "Мягкий звук дождя для сна",
  "Осенний джаз музыка для отдыха",
  "Осенняя джазовая музыка",
  "Осенняя музыка для души",
  "Осенняя музыка для малышей",
  "Осенняя музыка для сна",
  "Осенняя музыка для творчества",
  "Осенняя музыка для учебы",
  "Осенняя уютная музыка",
  "Расслабляющая музыка для релакса",
  "Расслабляющая музыка для чтения",
  "Релакс музыка для отдыха",
  "Релакс музыка для хорошего сна",
  "Спокойная музыка для кофейни",
  "Спокойная музыка для работы в офисе",
  "Спокойная музыка для работы и учебы",
  "Спокойная музыка для чтения книг",
  "Спокойная уютная музыка",
  "Спокойная фоновая музыка для чтения",
  "Теплая уютная музыка",
  "Уютная джазовая музыка",
  "Уютная музыка для дома",
  "Уютная музыка для работы",
  "Уютная музыка для учебы",
  "Уютная музыка кофейни",
  "Фоновая музыка для кофейни",
  "Фоновая музыка для творчества",
  "Аффирмации на благополучие",
  "Аффирмации на деньги и изобилие",
  "Аффирмации на женскую привлекательность",
  "Аффирмации на исполнение желаний",
  "Аффирмации на привлекательность",
  "Аффирмации на привлечение мужчины",
  "Аффирмации на самооценку",
  "Аффирмации на счастливую любовь",
  "Аффирмации на счастливый день",
  "Аффирмации на уверенность в себе для женщины",
  "Аффирмации на удачу и богатство",
  "Аффирмации на удачу и везение",
  "Аффирмации на учебу",
  "Аффирмация на желание",
  "Аффирмация на отношения с мужчиной",
  "Аффирмация на позитивное мышление",
  "Аффирмация на счастливую жизнь",
  "Аффирмация на удачу и деньги",
  "Медитация баланса",
  "Медитация благодарности перед сном",
  "Медитация на благополучие",
  "Медитация на богатство",
  "Медитация на деньги и денежный поток",
  "Медитация на любовь и счастливые отношения",
  "Медитация на очищение",
  "Медитация на привлечение любви",
  "Медитация на привлечение счастливых событий",
  "Медитация на счастливые отношения",
  "Медитация на уверенность в себе",
  "Медитация на удачу",
  "Медитация на удачу и успех",
  "Медитация на успех и благополучие",
  "Медитация на успех и деньги",
  "Медитация на хороший день",
  "Медитация перед сном для женщин",
  "Медитация привлечения счастливых отношений",
  "Медитация пробуждения",
  "Медитация процветания",
  "Наполнение женщины медитация",
  "Очищающая медитация",
  "Позитивные аффирмации для женщины",
  "Утренняя аффирмация на день",
  "Утренняя медитация на день",
  "Утренняя медитация наполнения",
] as const;

const OSEN_ZVUCHIT_INITIAL_TITLE_NORMS = new Set(
  OSEN_ZVUCHIT_INITIAL_QUERY_TITLES.map((title) => normalizeSeoQueryText(title)),
);

export function parseCatalogSprintSlug(
  value: string | null | undefined,
): string | null {
  const slug = value?.trim().toLowerCase() ?? "";
  return slug === OSEN_ZVUCHIT_CATALOG_SPRINT ? OSEN_ZVUCHIT_CATALOG_SPRINT : null;
}

function isInsideSprintWindow(value: string | null | undefined): boolean {
  if (!value) return false;
  const at = Date.parse(value);
  if (!Number.isFinite(at)) return false;
  return at >= OSEN_ZVUCHIT_SPRINT_START_MS && at < OSEN_ZVUCHIT_SPRINT_END_MS;
}

/**
 * Listed catalog rows are filtered again by ordinary catalog eligibility.
 * This predicate is the sprint-specific part: free, exact initial-pool
 * title, and created or published inside the sprint window.
 */
export function osenZvuchitCatalogRowMatches(row: {
  title: string | null | undefined;
  createdAt: string | null | undefined;
  publishedAt: string | null | undefined;
  isFree: boolean | null | undefined;
}): boolean {
  if (row.isFree !== true) return false;
  const title = normalizeSeoQueryText(row.title);
  if (!title || !OSEN_ZVUCHIT_INITIAL_TITLE_NORMS.has(title)) return false;
  return isInsideSprintWindow(row.createdAt) || isInsideSprintWindow(row.publishedAt);
}

type SprintPracticeRow = {
  id: string;
  title: string | null;
  created_at: string | null;
  published_at: string | null;
  is_free: boolean | null;
};

export async function listOsenZvuchitCatalogProductIds(
  supabase: SupabaseClient,
): Promise<string[]> {
  const pageSize = 200;
  const ids: string[] = [];

  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from("practices")
      .select("id, title, created_at, published_at, is_free")
      .eq(BUSINESS_ONLY_COLUMN, false)
      .eq("status", "published")
      .eq("catalog_visibility", "listed")
      .eq("is_catalog_listed", true)
      .is("deleted_at", null)
      .order("id", { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (error) {
      throw new Error("osen_zvuchit_catalog_products_unavailable");
    }

    const batch = (data ?? []) as SprintPracticeRow[];
    for (const row of batch) {
      if (
        osenZvuchitCatalogRowMatches({
          title: row.title,
          createdAt: row.created_at,
          publishedAt: row.published_at,
          isFree: row.is_free,
        })
      ) {
        ids.push(row.id);
      }
    }

    if (batch.length < pageSize) break;
  }

  return ids;
}
