#!/usr/bin/env node
/**
 * «Осень звучит» catalog filter: phrase list matches the sprint seed,
 * the window gate, and the catalog URL.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { buildCatalogListingApiUrl, parseCatalogListingQuery } from "../src/lib/catalog/listing-contract.ts";
import { buildCatalogListingHref } from "../src/lib/catalog/listing-filters.ts";
import {
  OSEN_ZVUCHIT_CATALOG_HREF,
  OSEN_ZVUCHIT_CATALOG_SPRINT,
  OSEN_ZVUCHIT_INITIAL_QUERY_TITLES,
  osenZvuchitCatalogRowMatches,
  parseCatalogSprintSlug,
} from "../src/lib/catalog/osen-zvuchit-catalog.ts";
import { normalizeSeoQueryText } from "../src/lib/seo-queries/published-query-occupancy.ts";
import { buildCatalogHref } from "../src/lib/catalog/topic-filter.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sql = readFileSync(
  join(root, "supabase/migrations/20261215120000_seo_sprint_autumn_sounds_seed.sql"),
  "utf8",
);

const seeded = [];
for (const match of sql.matchAll(
  /\('((?:[^'\\]|\\')*)',\s*'(music|voice)',\s*'(initial|reserve)'\)/g,
)) {
  seeded.push({
    title: match[1].replaceAll("''", "'"),
    group: match[2],
    pool: match[3],
  });
}

const initial = seeded.filter((row) => row.pool === "initial");
assert.equal(initial.length, 100);
assert.equal(initial.filter((row) => row.group === "music").length, 56);
assert.equal(initial.filter((row) => row.group === "voice").length, 44);
assert.deepEqual(
  [...OSEN_ZVUCHIT_INITIAL_QUERY_TITLES],
  initial.map((row) => row.title),
);
assert.equal(
  new Set(OSEN_ZVUCHIT_INITIAL_QUERY_TITLES.map((title) => normalizeSeoQueryText(title))).size,
  100,
);

const during = {
  title: "Босса нова музыка для кофейни",
  createdAt: "2026-10-05T09:00:00.000Z",
  publishedAt: "2026-10-05T12:00:00.000Z",
  isFree: true,
};
assert.equal(osenZvuchitCatalogRowMatches(during), true);
assert.equal(
  osenZvuchitCatalogRowMatches({
    ...during,
    createdAt: "2026-10-02T16:00:00.000Z",
    publishedAt: "2026-10-05T09:27:46.433Z",
  }),
  true,
  "drafted just before the window and published inside it",
);
assert.equal(
  osenZvuchitCatalogRowMatches({
    ...during,
    createdAt: "2026-10-10T10:20:38.615Z",
    publishedAt: "2026-10-26T11:27:43.349Z",
  }),
  true,
  "created inside the window, published after it",
);
assert.equal(
  osenZvuchitCatalogRowMatches({
    ...during,
    createdAt: "2026-09-13T12:37:12.899Z",
    publishedAt: "2026-09-13T12:48:44.136Z",
  }),
  false,
  "title match from before the sprint stays out",
);
assert.equal(
  osenZvuchitCatalogRowMatches({
    ...during,
    title: "Музыка релакс для работы",
    createdAt: "2026-11-21T16:01:14.854Z",
    publishedAt: "2026-11-21T17:18:34.546Z",
  }),
  false,
  "created only after the sprint stays out",
);
assert.equal(
  osenZvuchitCatalogRowMatches({ ...during, isFree: false }),
  false,
  "paid products are not sprint products",
);
assert.equal(
  osenZvuchitCatalogRowMatches({ ...during, title: "Другая музыка" }),
  false,
);
assert.equal(
  osenZvuchitCatalogRowMatches({
    ...during,
    title: "  БОССА   НОВА музыка для кофейни ",
  }),
  true,
  "match uses the same normalization as SEO queries",
);
assert.equal(
  osenZvuchitCatalogRowMatches({
    ...during,
    createdAt: "2026-10-18T20:59:59.000Z",
    publishedAt: "2026-10-18T20:59:59.000Z",
  }),
  true,
  "last instant of 18 October Moscow is inside",
);
assert.equal(
  osenZvuchitCatalogRowMatches({
    ...during,
    createdAt: "2026-10-18T21:00:00.000Z",
    publishedAt: "2026-10-18T21:00:00.000Z",
  }),
  false,
  "19 October 00:00 Moscow is outside",
);

assert.equal(parseCatalogSprintSlug("osen-zvuchit-2026"), OSEN_ZVUCHIT_CATALOG_SPRINT);
assert.equal(parseCatalogSprintSlug(" OSEN-ZVUCHIT-2026 "), OSEN_ZVUCHIT_CATALOG_SPRINT);
assert.equal(parseCatalogSprintSlug("vkus-zhizni-2026"), null);
assert.equal(parseCatalogSprintSlug(""), null);
assert.equal(parseCatalogListingQuery({}).sprint, null);
assert.equal(
  parseCatalogListingQuery({ sprint: "osen-zvuchit-2026" }).sprint,
  OSEN_ZVUCHIT_CATALOG_SPRINT,
);
assert.equal(parseCatalogListingQuery({ sprint: "other" }).sprint, null);

assert.equal(OSEN_ZVUCHIT_CATALOG_HREF, "/catalog?sprint=osen-zvuchit-2026");
assert.equal(
  buildCatalogHref({ sprint: "osen-zvuchit-2026", sort: "popular" }),
  "/catalog?sort=popular&sprint=osen-zvuchit-2026",
);
assert.equal(buildCatalogHref({ sprint: "nope" }), "/catalog");
assert.equal(
  buildCatalogListingHref({ sprint: "osen-zvuchit-2026", access: "free" }),
  "/catalog?access=free&sprint=osen-zvuchit-2026",
);
assert.equal(
  buildCatalogListingApiUrl({ sprint: "osen-zvuchit-2026", cursor: "1:abc" }),
  "/api/catalog?sprint=osen-zvuchit-2026&cursor=1%3Aabc",
);

const page = readFileSync(
  join(root, "src/app/(platform)/(listener)/osen-zvuchit/page.tsx"),
  "utf8",
);
assert.match(page, /OSEN_ZVUCHIT_CATALOG_HREF/);
assert.doesNotMatch(page, /октябр|июл|2026|SPRINT_HREF|Выбрать поисковый запрос/);
assert.doesNotMatch(page, /—/);
assert.match(page, /Открыть в каталоге/);

const catalogPage = readFileSync(
  join(root, "src/app/(platform)/(listener)/(catalog)/catalog/page.tsx"),
  "utf8",
);
assert.match(catalogPage, /АудиоСпринт «Осень звучит»/);
assert.match(catalogPage, /sprint: params\.sprint/);

console.log("osen-zvuchit-catalog-unit: ok");
