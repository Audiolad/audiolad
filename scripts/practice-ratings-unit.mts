#!/usr/bin/env node
/**
 * Stage 2 practice_ratings: eligibility gate, stars bounds, HMAC,
 * aggregate, API/UI source contracts. Isolated SQL lives in the companion.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { resolveListenApiDecision } from "../src/lib/listen/preview-access";
import { RATING_ELIGIBILITY_LISTEN_MS } from "../src/lib/listen/listen-stats-constants";
import {
  aggregateActivePracticeRatings,
  applyOptimisticPracticeRatingAggregate,
} from "../src/lib/ratings/aggregate";
import { readAnonymousIdFromRequest } from "../src/lib/ratings/anonymous-id";
import {
  evaluatePracticeRatingGate,
  isActiveRatingEligibleAt,
} from "../src/lib/ratings/eligibility";
import { isRatingsUiEnabled } from "../src/lib/ratings/feature";
import { resolvePracticeRatingsUiEnabled } from "../src/lib/ratings/ui-visibility-policy";
import { hmacRatingSignal } from "../src/lib/ratings/signal-hmac";
import { parsePracticeRatingStars } from "../src/lib/ratings/stars";
import {
  buildPracticeRatingApiPath,
  buildPracticeRatingPutBody,
  formatPracticeRatingAggregateCountSr,
  formatPracticeRatingAggregateStarsSr,
  RATING_NOT_ELIGIBLE_COPY,
  RATING_THANKS_COPY,
} from "../src/lib/ratings/client";
import {
  applyOptimisticPracticeRating,
  messageForPracticeRatingError,
  resolvePracticeRatingStarClick,
  runAuthenticatedPracticeRatingClick,
  type PracticeRatingUiState,
} from "../src/lib/ratings/star-click";
import type { PracticeRatingPutState } from "../src/lib/ratings/types";
import { getTrustedClientIp } from "../src/lib/http/trusted-client-ip";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function read(relativePath: string): string {
  return readFileSync(join(root, relativePath), "utf8");
}

function entitledGate(
  overrides: Partial<Parameters<typeof evaluatePracticeRatingGate>[0]> = {},
) {
  return evaluatePracticeRatingGate({
    userId: "user-a",
    access: { mode: "entitled" },
    isCourse: false,
    productKind: "practice",
    ratingEligibleAt: "2026-09-05T00:00:30.000Z",
    ...overrides,
  });
}

function testStarsBounds() {
  assert.equal(parsePracticeRatingStars(1), 1);
  assert.equal(parsePracticeRatingStars(5), 5);
  assert.equal(parsePracticeRatingStars(4), 4);
  assert.equal(parsePracticeRatingStars(0), null);
  assert.equal(parsePracticeRatingStars(6), null);
  assert.equal(parsePracticeRatingStars(-1), null);
  assert.equal(parsePracticeRatingStars("4"), null);
  assert.equal(parsePracticeRatingStars(null), null);
  assert.equal(parsePracticeRatingStars(undefined), null);
  assert.equal(parsePracticeRatingStars(4.5), null);
  assert.equal(parsePracticeRatingStars(NaN), null);
}

function testEligibilityReusesStage1() {
  assert.equal(RATING_ELIGIBILITY_LISTEN_MS, 30_000);
  assert.equal(isActiveRatingEligibleAt(null), false);
  assert.equal(isActiveRatingEligibleAt(""), false);
  assert.equal(isActiveRatingEligibleAt("2026-09-05T00:00:30.000Z"), true);

  assert.deepEqual(
    entitledGate({ ratingEligibleAt: null }),
    { ok: false, status: 403, error: "rating_not_eligible" },
    "null eligible rejected even if client would claim 29999ms",
  );
  assert.deepEqual(
    entitledGate({
      ratingEligibleAt: null,
    }),
    { ok: false, status: 403, error: "rating_not_eligible" },
  );
  assert.equal(entitledGate().ok, true, "eligible accepted");

  assert.deepEqual(entitledGate({ userId: null }), {
    ok: false,
    status: 401,
    error: "unauthorized",
  });

  assert.equal(
    entitledGate({
      access: { mode: "author_preview" },
      ratingEligibleAt: "2026-09-05T00:00:30.000Z",
    }).ok,
    true,
    "author owner may rate after the same 30s eligibility stamp",
  );
  assert.deepEqual(
    entitledGate({
      access: { mode: "author_preview" },
      ratingEligibleAt: null,
    }),
    { ok: false, status: 403, error: "rating_not_eligible" },
    "author owner before 30s is the same not-eligible gate",
  );

  assert.deepEqual(
    entitledGate({
      access: { mode: "catalog_preview" },
      ratingEligibleAt: null,
    }),
    { ok: false, status: 403, error: "rating_not_eligible" },
    "A: paid preview before 30s is rating_not_eligible",
  );
  assert.equal(
    entitledGate({
      access: { mode: "catalog_preview" },
      ratingEligibleAt: "2026-09-05T00:00:30.000Z",
    }).ok,
    true,
    "B: legal catalog_preview may rate after rating_eligible_at",
  );

  assert.deepEqual(
    entitledGate({ isCourse: true }),
    { ok: false, status: 403, error: "rating_not_eligible" },
  );

  for (const kind of ["practice", "music", "audio_post"] as const) {
    assert.equal(entitledGate({ productKind: kind }).ok, true, `${kind} can rate`);
  }
}

function testAccessDecisionPreviewRatingAllowed() {
  const preview = resolveListenApiDecision({
    purpose: "rating",
    isCourse: false,
    courseAllowed: false,
    canListen: false,
    accessReason: "payment_required",
    catalogPreviewEligible: true,
    listenAccess: null,
  });
  assert.equal(preview.ok, true, "legal catalog_preview opens rating API");
  if (preview.ok) {
    assert.equal(preview.access.mode, "catalog_preview");
    assert.equal(preview.useServiceRoleStorage, false);
  }

  const unpublished = resolveListenApiDecision({
    purpose: "rating",
    isCourse: false,
    courseAllowed: false,
    canListen: false,
    accessReason: "payment_required",
    catalogPreviewEligible: false,
    listenAccess: { mode: "catalog_preview" },
  });
  assert.equal(
    unpublished.ok,
    false,
    "client catalog_preview flag cannot open rating without server preview contract",
  );

  const course = resolveListenApiDecision({
    purpose: "rating",
    isCourse: true,
    courseAllowed: false,
    canListen: false,
    accessReason: "payment_required",
    catalogPreviewEligible: true,
    listenAccess: null,
  });
  assert.equal(course.ok, false, "course stays out of catalog preview rating");

  const entitled = resolveListenApiDecision({
    purpose: "rating",
    isCourse: false,
    courseAllowed: false,
    canListen: true,
    accessReason: "free",
    catalogPreviewEligible: true,
    listenAccess: { mode: "entitled" },
  });
  assert.equal(entitled.ok, true, "entitled rating access allowed");
}

function testFeatureFlag() {
  assert.equal(isRatingsUiEnabled({}), false);
  assert.equal(isRatingsUiEnabled({ RATINGS_UI_ENABLED: "true" }), true);
  assert.equal(isRatingsUiEnabled({ RATINGS_UI_ENABLED: "1" }), true);
  assert.equal(isRatingsUiEnabled({ RATINGS_UI_ENABLED: "yes" }), true);
  assert.equal(isRatingsUiEnabled({ RATINGS_UI_ENABLED: "on" }), true);
  assert.equal(isRatingsUiEnabled({ RATINGS_UI_ENABLED: "false" }), false);
  assert.equal(isRatingsUiEnabled({ RATINGS_UI_ENABLED: "0" }), false);
}

function testHmacAndTrustedIp() {
  const env = { RATINGS_SIGNAL_HMAC_SECRET: "unit-secret" };
  const hashed = hmacRatingSignal("ip", "203.0.113.9", env);
  assert.match(hashed ?? "", /^v1:[0-9a-f]{64}$/);
  assert.doesNotMatch(hashed ?? "", /203\.0\.113\.9/);
  assert.doesNotMatch(hashed ?? "", /anon-from-body|audiolad_anonymous_id/);
  assert.equal(hmacRatingSignal("ip", "unknown", env), null);
  assert.equal(hmacRatingSignal("device", "", env), null);
  assert.equal(
    hmacRatingSignal("ip", "203.0.113.9", env),
    hmacRatingSignal("ip", "203.0.113.9", env),
    "same signal + same secret is deterministic",
  );
  assert.notEqual(
    hmacRatingSignal("ip", "203.0.113.9", env),
    hmacRatingSignal("device", "203.0.113.9", env),
    "ip and device kinds differ",
  );
  assert.notEqual(
    hmacRatingSignal("ip", "203.0.113.9", env),
    hmacRatingSignal("ip", "203.0.113.10", env),
    "different values differ",
  );
  assert.notEqual(
    hmacRatingSignal("device", "anon-aaa", env),
    hmacRatingSignal("device", "anon-bbb", env),
  );

  assert.equal(hmacRatingSignal("ip", "203.0.113.9", {}), null);
  assert.equal(
    hmacRatingSignal("ip", "203.0.113.9", {
      RATINGS_SIGNAL_HMAC_SECRET: "   ",
    }),
    null,
  );
  assert.equal(
    hmacRatingSignal("ip", "203.0.113.9", {
      SUPABASE_SERVICE_ROLE_KEY: "service-role-must-not-be-used",
    }),
    null,
    "service-role key is not a fallback",
  );
  assert.equal(
    hmacRatingSignal("ip", "203.0.113.9", env),
    hmacRatingSignal("ip", "203.0.113.9", {
      ...env,
      SUPABASE_SERVICE_ROLE_KEY: "changed-service-role",
    }),
    "changing SUPABASE_SERVICE_ROLE_KEY must not change HMAC",
  );

  const device = hmacRatingSignal("device", "anon-from-body", env);
  assert.match(device ?? "", /^v1:[0-9a-f]{64}$/);
  assert.doesNotMatch(device ?? "", /anon-from-body/);

  const spoofed = new Request("https://audiolad.ru/api", {
    headers: {
      "x-forwarded-for": "198.51.100.1, 203.0.113.9",
      "x-real-ip": "203.0.113.9",
    },
  });
  assert.equal(getTrustedClientIp(spoofed), "203.0.113.9");
  assert.notEqual(getTrustedClientIp(spoofed), "198.51.100.1");

  const fromBody = readAnonymousIdFromRequest(spoofed, "anon-from-body");
  assert.equal(fromBody, "anon-from-body");
  const fromCookie = readAnonymousIdFromRequest(
    new Request("https://audiolad.ru/api", {
      headers: { cookie: "audiolad_anonymous_id=anon-cookie-1" },
    }),
  );
  assert.equal(fromCookie, "anon-cookie-1");
}

function successPut(stars: number): PracticeRatingPutState {
  return {
    stars,
    createdAt: "2026-09-05T12:00:00.000Z",
    updatedAt: "2026-09-05T12:00:00.000Z",
    changed: true,
    aggregate: { totalStars: stars, ratingCount: 1 },
  };
}

function testStaleEligibilityDoesNotBlockPut() {
  assert.equal(
    resolvePracticeRatingStarClick({
      isAuthenticated: false,
      isPending: false,
    }),
    "sign_in",
  );
  assert.equal(
    resolvePracticeRatingStarClick({
      isAuthenticated: true,
      isPending: true,
    }),
    "ignore",
  );
  assert.equal(
    resolvePracticeRatingStarClick({
      isAuthenticated: true,
      isPending: false,
    }),
    "put",
    "authenticated click always PUTs; local ratingEligible is not consulted",
  );

  const initial: PracticeRatingUiState = {
    stars: null,
    ratingEligible: false,
    message: null,
    pendingStars: null,
    aggregate: { totalStars: 20, ratingCount: 4 },
  };
  const optimistic = applyOptimisticPracticeRating(initial, 4);
  assert.deepEqual(optimistic, {
    stars: 4,
    ratingEligible: false,
    message: null,
    pendingStars: 4,
    aggregate: { totalStars: 24, ratingCount: 5 },
  });
}

async function testEligibleAfterListenWithoutReload() {
  const puts: number[] = [];
  const next = await runAuthenticatedPracticeRatingClick({
    apiPath: "/api/listen/product/anna/morning/rating",
    currentStars: null,
    ratingEligible: false,
    nextStars: 4,
    put: async (_path, stars) => {
      puts.push(stars);
      return successPut(stars);
    },
  });

  assert.deepEqual(puts, [4], "A: PUT is called even when GET said not eligible");
  assert.equal(next.stars, 4);
  assert.equal(next.message, RATING_THANKS_COPY);
  assert.equal(next.pendingStars, null);
  assert.equal(next.ratingEligible, true);
  assert.deepEqual(next.aggregate, { totalStars: 4, ratingCount: 1 });
}

async function testNotEligiblePutRevertsOptimistic() {
  const puts: number[] = [];
  const previousAggregate = { totalStars: 20, ratingCount: 4 };
  const next = await runAuthenticatedPracticeRatingClick({
    apiPath: "/api/listen/product/anna/morning/rating",
    currentStars: null,
    ratingEligible: false,
    currentAggregate: previousAggregate,
    nextStars: 4,
    put: async (_path, stars) => {
      puts.push(stars);
      throw Object.assign(new Error("rating_not_eligible"), {
        status: 403,
        error: "rating_not_eligible",
      });
    },
  });

  assert.deepEqual(puts, [4], "B: PUT is still sent when server is not eligible");
  assert.equal(next.stars, null, "optimistic 4★ is rolled back");
  assert.equal(next.message, RATING_NOT_ELIGIBLE_COPY);
  assert.equal(next.pendingStars, null);
  assert.equal(next.ratingEligible, false);
  assert.deepEqual(
    next.aggregate,
    previousAggregate,
    "failed PUT rolls aggregate back",
  );
}

function testAggregateNoDoubleCount() {
  assert.deepEqual(
    aggregateActivePracticeRatings([
      { stars: 5 },
      { stars: 3 },
      { stars: 4 },
    ]),
    { totalStars: 12, ratingCount: 3 },
  );
  assert.deepEqual(
    aggregateActivePracticeRatings([
      { stars: 2 },
      { stars: 3 },
      { stars: 4 },
    ]),
    { totalStars: 9, ratingCount: 3 },
    "A 5→2 replaces the active 5; no double count",
  );
  assert.deepEqual(
    aggregateActivePracticeRatings([
      { stars: 5 },
      { stars: 3, excludedAt: "2026-09-05T00:00:00.000Z" },
      { stars: 4 },
    ]),
    { totalStars: 9, ratingCount: 2 },
  );
}

function testOptimisticAggregateCases() {
  const start = { totalStars: 20, ratingCount: 4 };
  assert.deepEqual(
    applyOptimisticPracticeRatingAggregate(start, null, 5),
    { totalStars: 25, ratingCount: 5 },
    "first 5★: +5 / +1",
  );
  assert.deepEqual(
    applyOptimisticPracticeRatingAggregate(start, 4, 5),
    { totalStars: 21, ratingCount: 4 },
    "edit 4→5: delta stars, count unchanged",
  );
  assert.deepEqual(
    applyOptimisticPracticeRatingAggregate({ totalStars: 21, ratingCount: 4 }, 5, 3),
    { totalStars: 19, ratingCount: 4 },
    "downgrade 5→3: -2 stars, count unchanged",
  );
  assert.deepEqual(
    applyOptimisticPracticeRatingAggregate({ totalStars: 21, ratingCount: 4 }, 5, 5),
    { totalStars: 21, ratingCount: 4 },
    "same 5→5: no change",
  );

  const authorFirst = applyOptimisticPracticeRating(
    {
      stars: null,
      ratingEligible: true,
      message: null,
      pendingStars: null,
      aggregate: start,
    },
    5,
  );
  assert.deepEqual(authorFirst.aggregate, { totalStars: 25, ratingCount: 5 });
  assert.equal(authorFirst.stars, 5);
}

async function testAuthorBeforeAndAfter30s() {
  const before = await runAuthenticatedPracticeRatingClick({
    apiPath: "/api/listen/product/anna/morning/rating",
    currentStars: null,
    ratingEligible: false,
    currentAggregate: { totalStars: 20, ratingCount: 4 },
    nextStars: 5,
    put: async (_path, stars) => {
      assert.equal(stars, 5);
      throw Object.assign(new Error("rating_not_eligible"), {
        status: 403,
        error: "rating_not_eligible",
      });
    },
  });
  assert.equal(before.stars, null);
  assert.equal(before.message, RATING_NOT_ELIGIBLE_COPY);
  assert.deepEqual(before.aggregate, { totalStars: 20, ratingCount: 4 });

  const after = await runAuthenticatedPracticeRatingClick({
    apiPath: "/api/listen/product/anna/morning/rating",
    currentStars: null,
    ratingEligible: true,
    currentAggregate: { totalStars: 20, ratingCount: 4 },
    nextStars: 5,
    put: async (_path, stars) => ({
      stars,
      createdAt: "2026-09-05T12:00:00.000Z",
      updatedAt: "2026-09-05T12:00:00.000Z",
      changed: true,
      aggregate: { totalStars: 25, ratingCount: 5 },
    }),
  });
  assert.equal(after.stars, 5);
  assert.equal(after.message, RATING_THANKS_COPY);
  assert.deepEqual(after.aggregate, { totalStars: 25, ratingCount: 5 });

  const edited = await runAuthenticatedPracticeRatingClick({
    apiPath: "/api/listen/product/anna/morning/rating",
    currentStars: 5,
    ratingEligible: true,
    currentAggregate: { totalStars: 25, ratingCount: 5 },
    nextStars: 4,
    put: async (_path, stars) => ({
      stars,
      createdAt: "2026-09-05T12:00:00.000Z",
      updatedAt: "2026-09-05T12:01:00.000Z",
      changed: true,
      aggregate: { totalStars: 24, ratingCount: 5 },
    }),
  });
  assert.equal(edited.stars, 4);
  assert.deepEqual(edited.aggregate, { totalStars: 24, ratingCount: 5 });

  const same = applyOptimisticPracticeRating(
    {
      stars: 4,
      ratingEligible: true,
      message: RATING_THANKS_COPY,
      pendingStars: null,
      aggregate: { totalStars: 24, ratingCount: 5 },
    },
    4,
  );
  assert.deepEqual(same.aggregate, { totalStars: 24, ratingCount: 5 });
  assert.equal(same.stars, 4);
}

async function testOptimisticPutSuccessUsesServerAggregate() {
  const next = await runAuthenticatedPracticeRatingClick({
    apiPath: "/api/listen/product/anna/morning/rating",
    currentStars: 4,
    ratingEligible: true,
    currentAggregate: { totalStars: 20, ratingCount: 4 },
    nextStars: 5,
    put: async () => ({
      stars: 5,
      createdAt: "2026-09-05T12:00:00.000Z",
      updatedAt: "2026-09-05T12:01:00.000Z",
      changed: true,
      aggregate: { totalStars: 21, ratingCount: 4 },
    }),
  });
  assert.deepEqual(next.aggregate, { totalStars: 21, ratingCount: 4 });
  assert.equal(next.stars, 5);
  assert.equal(next.message, RATING_THANKS_COPY);
}

function testClientContracts() {
  assert.equal(
    buildPracticeRatingApiPath("anna", "morning"),
    "/api/listen/product/anna/morning/rating",
  );
  assert.equal(
    RATING_NOT_ELIGIBLE_COPY,
    "Послушайте аудио хотя бы 40 секунд, чтобы оставить свой отклик.",
  );
  assert.doesNotMatch(RATING_NOT_ELIGIBLE_COPY, /практик/i);
  assert.equal(RATING_THANKS_COPY, "Спасибо за ваш отклик 🙏");
  assert.equal(
    formatPracticeRatingAggregateStarsSr(24),
    "Накоплено звёзд: 24",
  );
  assert.equal(
    formatPracticeRatingAggregateCountSr(5),
    "Поставили оценку: 5",
  );

  const body = buildPracticeRatingPutBody(4);
  assert.equal(body.stars, 4);
  assert.equal("user_id" in body, false);
  assert.equal("practice_id" in body, false);
  assert.equal("ratingEligible" in body, false);
  assert.equal("realListenedMs" in body, false);
}

function testSourceContracts() {
  const migration = read("supabase/migrations/20260921120000_practice_ratings.sql");
  const listenStatsMigration = read(
    "supabase/migrations/20260920120000_practice_listen_stats.sql",
  );
  const route = read("src/lib/ratings/route.ts");
  const write = read("src/lib/ratings/write.ts");
  const eligibility = read("src/lib/ratings/eligibility.ts");
  const hmac = read("src/lib/ratings/signal-hmac.ts");
  const starClick = read("src/lib/ratings/star-click.ts");
  const readModule = read("src/lib/ratings/read.ts");
  const ui = read(
    "src/components/products/practice-page/PracticeRatingStars.tsx",
  );
  const pdp = read(
    "src/components/products/practice-page/PracticePageContent.tsx",
  );
  const audioPost = read("src/components/products/audio-post/AudioPostPage.tsx");
  const page = read(
    "src/app/(platform)/(listener)/practice/[...segments]/page.tsx",
  );
  const productRoute = read(
    "src/app/api/listen/product/[slug]/[productSlug]/rating/route.ts",
  );
  const legacyRoute = read("src/app/api/listen/legacy/[slug]/rating/route.ts");
  assert.doesNotMatch(legacyRoute, /console\.error\(/);
  assert.match(legacyRoute, /logListenStorageFailure\("practice_rating_legacy_get"/);
  assert.match(legacyRoute, /logListenStorageFailure\("practice_rating_legacy_put"/);
  const database = read("docs/DATABASE.md");
  const previewAccess = read("src/lib/listen/preview-access.ts");
  const feature = read("src/lib/ratings/feature.ts");
  const listenStatsRoute = read("src/lib/listen/listen-stats-route.ts");
  const progressRoute = read(
    "src/app/api/listen/product/[slug]/[productSlug]/progress/route.ts",
  );
  const clipServe = read("src/lib/listen/serve-preview-clip-response.ts");
  const player = read("src/components/audio/useSequentialPlayer.ts");

  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.practice_ratings/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.practice_rating_events/);
  assert.match(migration, /set_practice_rating/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.set_practice_rating/);
  assert.doesNotMatch(migration, /GRANT EXECUTE[\s\S]*TO authenticated/);
  assert.match(migration, /created_at is the first rating time/i);

  assert.doesNotMatch(listenStatsMigration, /practice_ratings|practice_rating_events/);

  assert.match(route, /purpose:\s*"rating"/);
  assert.match(route, /evaluatePracticeRatingGate/);
  assert.match(route, /getOwnPracticeRatingEligibleAt/);
  assert.match(route, /hmacRatingSignal\("ip", getTrustedClientIp/);
  assert.match(route, /error: "unauthorized"/);
  assert.match(route, /error: "invalid_stars"/);
  assert.match(write, /set_practice_rating/);
  assert.doesNotMatch(route, /body\.user_id/);
  assert.doesNotMatch(route, /body\.ratingEligible/);
  assert.doesNotMatch(route, /body\.realListenedMs/);
  assert.doesNotMatch(eligibility, /real_listened_ms|realListenedMs/);

  assert.match(hmac, /createHmac/);
  assert.match(hmac, /RATINGS_SIGNAL_HMAC_SECRET/);
  assert.match(hmac, /Uses ONLY `RATINGS_SIGNAL_HMAC_SECRET`/);
  assert.match(hmac, /RATING_SIGNAL_HMAC_VERSION/);
  assert.match(hmac, /do not fall back to `SUPABASE_SERVICE_ROLE_KEY`/);
  assert.doesNotMatch(hmac, /env\.SUPABASE_SERVICE_ROLE_KEY/);
  assert.doesNotMatch(hmac, /console\.(log|info|debug).*SECRET/);
  assert.match(database, /RATINGS_SIGNAL_HMAC_SECRET/);
  assert.match(database, /Не использовать `SUPABASE_SERVICE_ROLE_KEY`/);

  assert.match(productRoute, /handlePracticeRatingGet/);
  assert.match(productRoute, /handlePracticeRatingPut/);
  assert.match(legacyRoute, /handlePracticeRatingGet/);
  assert.match(previewAccess, /"rating"/);
  assert.match(previewAccess, /isRatingListenAccessMode/);
  assert.match(previewAccess, /isCatalogPreviewApiPurpose/);

  assert.match(feature, /RATINGS_UI_ENABLED/);
  assert.match(page, /resolvePracticeRatingsUiEnabledForPractice/);
  assert.match(pdp, /PracticeRatingStars/);
  assert.match(pdp, /ratingsUiEnabled/);
  assert.match(audioPost, /PracticeRatingStars/);
  assert.match(starClick, /return "put"/);
  assert.match(starClick, /Local GET `ratingEligible` is advisory only/);
  assert.doesNotMatch(
    starClick,
    /ratingEligible === false|!ratingEligible && stars/,
  );
  assert.match(ui, /Насколько вам откликнулось\?/);
  assert.match(ui, /resolvePracticeRatingStarClick/);
  assert.match(ui, /runAuthenticatedPracticeRatingClick/);
  assert.match(ui, /RATING_THANKS_COPY/);
  assert.match(ui, /buildAuthRouteHref\("\/auth\/sign-in"/);
  assert.match(ui, /data-practice-rating-public-aggregate/);
  assert.match(ui, /data-practice-rating-total-stars/);
  assert.match(ui, /data-practice-rating-count/);
  assert.match(ui, /gap-4/);
  assert.match(ui, /inline-flex items-center gap-1/);
  assert.match(ui, /formatPracticeRatingAggregateStarsSr/);
  assert.match(ui, /formatPracticeRatingAggregateCountSr/);
  assert.match(ui, /className="sr-only"/);
  assert.match(ui, /aria-hidden="true"/);
  assert.doesNotMatch(ui, /isAuthorOwner/);
  assert.doesNotMatch(ui, /author_cannot_rate_own_product/);
  assert.doesNotMatch(ui, /Пока нет оценок/);
  assert.doesNotMatch(ui, /звёзды|голоса/);
  assert.doesNotMatch(ui, /!ratingEligible && stars == null/);
  assert.doesNotMatch(ui, /window\.alert|confirm\(/);
  assert.doesNotMatch(ui, /modal|dialog|popup/i);
  assert.match(database, /всегда шлёт PUT/);
  assert.match(page, /getPracticeRatingAggregate/);
  assert.match(page, /ratingAggregate/);
  assert.doesNotMatch(page, /isAuthorOwner/);
  assert.doesNotMatch(route, /isAuthorOwner/);
  assert.doesNotMatch(route, /author_cannot_rate_own_product/);
  assert.doesNotMatch(eligibility, /author_cannot_rate_own_product/);
  assert.doesNotMatch(eligibility, /isAuthorOwner/);
  assert.doesNotMatch(starClick, /author_cannot_rate_own_product/);
  assert.match(starClick, /result\.aggregate/);
  assert.match(readModule, /Public-safe totals only/);
  assert.match(readModule, /\.select\("stars"\)/);
  assert.match(readModule, /excluded_at/);
  assert.match(database, /Автор\/владелец своего rateable продукта/);
  assert.match(database, /Публикация не является gate/);
  assert.doesNotMatch(
    database,
    /Автор\/владелец своего опубликованного rateable/,
  );
  assert.doesNotMatch(database, /author_cannot_rate_own_product/);
  assert.match(database, /Анонимный GET не открывается/);

  assert.match(database, /practice_audio_progress \(resume cursor\)/);
  assert.match(database, /practice_listen_stats \(trusted MEDIA-TIME/);
  assert.match(database, /practice_ratings \(current active rating\)/);
  assert.match(database, /practice_rating_events \(immutable audit/);
  assert.match(database, /время первой оценки/);
  assert.match(database, /totalStars/);
  assert.match(database, /ratingCount/);

  assert.match(listenStatsRoute, /purpose:\s*"listen_stats"/);
  assert.doesNotMatch(listenStatsRoute, /practice_ratings|set_practice_rating/);
  assert.doesNotMatch(progressRoute, /practice_ratings|set_practice_rating/);
  assert.doesNotMatch(clipServe, /practice_ratings|set_practice_rating/);
  assert.doesNotMatch(player, /practice_ratings|\/rating/);
  assert.match(eligibility, /canBecomeRatingEligible/);
  assert.doesNotMatch(eligibility, /isFullListenAccessMode/);
}

function testPaidPreviewRatingMatrix() {
  const before30s = entitledGate({
    access: { mode: "catalog_preview" },
    ratingEligibleAt: null,
  });
  assert.deepEqual(
    before30s,
    { ok: false, status: 403, error: "rating_not_eligible" },
    "A: paid non-buyer before 30s → 403 rating_not_eligible",
  );

  const after30s = entitledGate({
    access: { mode: "catalog_preview" },
    ratingEligibleAt: "2026-09-05T00:00:30.000Z",
  });
  assert.equal(after30s.ok, true, "B: ≥30s legal preview → rating gate open");

  assert.deepEqual(
    entitledGate({
      userId: null,
      access: { mode: "catalog_preview" },
      ratingEligibleAt: "2026-09-05T00:00:30.000Z",
    }),
    { ok: false, status: 401, error: "unauthorized" },
    "D: anonymous never rates",
  );

  assert.equal(
    entitledGate({
      access: { mode: "entitled" },
      ratingEligibleAt: "2026-09-05T00:00:30.000Z",
    }).ok,
    true,
    "E: purchased entitled path unchanged",
  );
  assert.equal(
    entitledGate({
      access: { mode: "author_preview" },
      ratingEligibleAt: "2026-09-05T00:00:30.000Z",
    }).ok,
    true,
    "F: author_preview unchanged",
  );
  assert.equal(
    entitledGate({
      access: { mode: "entitled" },
      productKind: "practice",
      ratingEligibleAt: "2026-09-05T00:00:30.000Z",
    }).ok,
    true,
    "G: free/full-listen entitled unchanged",
  );

  const firstAggregate = applyOptimisticPracticeRating(
    {
      stars: null,
      ratingEligible: true,
      message: null,
      pendingStars: null,
      aggregate: { totalStars: 0, ratingCount: 0 },
    },
    5,
  );
  assert.deepEqual(
    firstAggregate.aggregate,
    { totalStars: 5, ratingCount: 1 },
    "B/H: first preview-derived 5★ updates aggregate 0★0 → 5★1",
  );

  const edited = applyOptimisticPracticeRating(
    {
      stars: 5,
      ratingEligible: true,
      message: RATING_THANKS_COPY,
      pendingStars: null,
      aggregate: { totalStars: 5, ratingCount: 1 },
    },
    4,
  );
  assert.deepEqual(
    edited.aggregate,
    { totalStars: 4, ratingCount: 1 },
    "H: edit of preview-derived rating keeps one row / count",
  );

  const same = applyOptimisticPracticeRating(
    {
      stars: 4,
      ratingEligible: true,
      message: RATING_THANKS_COPY,
      pendingStars: null,
      aggregate: { totalStars: 4, ratingCount: 1 },
    },
    4,
  );
  assert.deepEqual(
    same.aggregate,
    { totalStars: 4, ratingCount: 1 },
    "H: same stars is not a new vote",
  );

  const afterPurchaseEdit = applyOptimisticPracticeRating(
    {
      stars: 4,
      ratingEligible: true,
      message: RATING_THANKS_COPY,
      pendingStars: null,
      aggregate: { totalStars: 4, ratingCount: 1 },
    },
    5,
  );
  assert.deepEqual(
    afterPurchaseEdit.aggregate,
    { totalStars: 5, ratingCount: 1 },
    "I: preview→purchase re-rate edits the same row",
  );

  assert.equal(
    resolvePracticeRatingStarClick({
      isAuthenticated: false,
      isPending: false,
    }),
    "sign_in",
    "D: anonymous star click → sign-in",
  );
}

testStarsBounds();
testEligibilityReusesStage1();
testAccessDecisionPreviewRatingAllowed();
testFeatureFlag();
testHmacAndTrustedIp();
testStaleEligibilityDoesNotBlockPut();
await testEligibleAfterListenWithoutReload();
await testNotEligiblePutRevertsOptimistic();
testOptimisticAggregateCases();
await testAuthorBeforeAndAfter30s();
await testOptimisticPutSuccessUsesServerAggregate();
testAggregateNoDoubleCount();
testClientContracts();
testSourceContracts();
testPaidPreviewRatingMatrix();

function testRatingsUiVisibilityPolicy() {
  const enabledEnv = { RATINGS_UI_ENABLED: "1" };

  assert.equal(
    resolvePracticeRatingsUiEnabled({
      productKind: "practice",
      env: enabledEnv,
    }),
    true,
    "practice products show rating UI when feature is on",
  );

  assert.equal(
    resolvePracticeRatingsUiEnabled({
      productKind: "music",
      env: enabledEnv,
    }),
    true,
    "music products show rating UI when feature is on",
  );

  assert.equal(
    resolvePracticeRatingsUiEnabled({
      productKind: "audio_post",
      env: enabledEnv,
    }),
    true,
    "audio_post products show rating UI when feature is on",
  );

  assert.equal(
    resolvePracticeRatingsUiEnabled({
      productKind: "practice",
      env: { RATINGS_UI_ENABLED: "0" },
    }),
    false,
    "feature flag off hides rating UI",
  );

  assert.equal(
    resolvePracticeRatingsUiEnabled({
      productKind: "unknown_kind",
      env: enabledEnv,
    }),
    false,
    "non-listen product kinds stay hidden",
  );
}

function testRatingsUiVisibilityUnifiedPublicAudioRule() {
  const enabledEnv = { RATINGS_UI_ENABLED: "1" };
  const yasnoeLike = {
    productKind: "practice" as const,
    env: enabledEnv,
  };

  assert.equal(
    resolvePracticeRatingsUiEnabled(yasnoeLike),
    true,
    "paid audio program (Yasnoe-like): course class / lessons do not affect visibility",
  );

  const policySource = read("src/lib/ratings/ui-visibility-policy.ts");
  assert.doesNotMatch(
    policySource,
    /hasStructuredCourseLessons|isCoursePublication\(/,
    "visibility policy must not gate on course structure or publication class",
  );
  assert.doesNotMatch(
    policySource,
    /\.from\("course_lessons"\)/,
    "visibility policy must not query course_lessons",
  );

  const visibilitySource = read("src/lib/ratings/ui-visibility.ts");
  assert.doesNotMatch(
    visibilitySource,
    /course_lessons/,
    "visibility resolver must not query course_lessons",
  );
}

testRatingsUiVisibilityPolicy();
testRatingsUiVisibilityUnifiedPublicAudioRule();


// Known business/auth refusals must survive the star-click rollback as clear copy.
for (const [code, fragment] of [
  ["rating_not_eligible", "40 секунд"],
  ["unlinked", "Свяжите MAX"],
  ["unauthorized", "Войдите"],
  ["empty_init_data", "Войдите"],
  ["expired", "Сессия MAX"],
  ["invalid_hash", "Сессия MAX"],
  ["forbidden_origin", "через мини-приложение MAX"],
  ["forbidden_host", "через мини-приложение MAX"],
  ["forbidden", "нет доступа"],
  ["rate_limited", "Подождите минуту"],
  ["not_found", "Обновите страницу"],
  ["invalid_stars", "от 1 до 5"],
]) {
  const state = await runAuthenticatedPracticeRatingClick({
    apiPath: "/unused", currentStars: 2, ratingEligible: false,
    currentAggregate: { totalStars: 7, ratingCount: 2 }, nextStars: 5,
    put: async () => { throw { error: code }; },
  });
  assert.ok(state.message?.includes(fragment), code);
  assert.equal(state.stars, 2);
  assert.equal(state.pendingStars, null);
  assert.deepEqual(state.aggregate, { totalStars: 7, ratingCount: 2 });
  assert.ok(!state.message?.includes("—"));
}
assert.equal(messageForPracticeRatingError("storage_unavailable"),
  "Не удалось сохранить оценку. Попробуйте ещё раз.");
assert.equal(messageForPracticeRatingError(undefined),
  "Не удалось сохранить оценку. Попробуйте ещё раз.");

console.log("practice-ratings-unit: ok");
