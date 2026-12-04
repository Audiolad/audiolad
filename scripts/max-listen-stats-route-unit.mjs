import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { MAX_HOSTNAME, MAX_ORIGIN, MAX_LISTEN_STATS_PATH } from "../src/lib/max/host.ts";
import {
  POST,
  setMaxListenStatsDepsForTests,
  setResolveMaxNativeUserForTests,
} from "../src/app/api/max/listen-stats/route.ts";

const token = "test-max-bot-token-not-real-0001";
const linkedUserId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const audioItemId = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
const routeSource = readFileSync(
  join(process.cwd(), "src/app/api/max/listen-stats/route.ts"),
  "utf8",
);
const listenSource = readFileSync(join(process.cwd(), "src/lib/max/listen-stats.ts"), "utf8");
const touchSource = readFileSync(
  join(process.cwd(), "src/lib/max/touch-external-identity.ts"),
  "utf8",
);
const providerMatch = touchSource.match(
  /export const MAX_EXTERNAL_IDENTITY_PROVIDER = "([^"]+)"/,
);
assert.ok(providerMatch, "MAX_EXTERNAL_IDENTITY_PROVIDER must be defined");
const MAX_EXTERNAL_IDENTITY_PROVIDER = providerMatch[1];
assert.match(routeSource, /readMaxAuthenticatedPost/);
assert.match(listenSource, /applyOwnPracticeListenStatsHeartbeat/);
assert.match(listenSource, /resolveListenApiDecision/);

function init(extra = {}) {
  const fields = { auth_date: String(Math.floor(Date.now() / 1000)), user: '{"id":101}', ...extra };
  const data = Object.entries(fields)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
  const key = createHmac("sha256", "WebAppData").update(token).digest();
  const hash = createHmac("sha256", key).update(data).digest("hex");
  return (
    Object.entries(fields)
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join("&") + `&hash=${hash}`
  );
}

function request(body) {
  return new Request(`${MAX_ORIGIN}${MAX_LISTEN_STATS_PATH}`, {
    method: "POST",
    headers: {
      host: MAX_HOSTNAME,
      origin: MAX_ORIGIN,
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

process.env.MAX_BOT_TOKEN = token;
let heartbeats = 0;

setResolveMaxNativeUserForTests(async (provider, id) => {
  assert.equal(provider, MAX_EXTERNAL_IDENTITY_PROVIDER);
  assert.equal(id, "101");
  return { ok: true, userId: linkedUserId };
});
setMaxListenStatsDepsForTests({
  createClient: () => ({
    from() {
      return {
        select() {
          return {
            eq() {
              return {
                eq() {
                  return {
                    maybeSingle: async () => ({
                      data: { id: audioItemId, status: "published" },
                      error: null,
                    }),
                  };
                },
              };
            },
          };
        },
      };
    },
  }),
  getPractice: async () => ({
    error: false,
    practice: {
      id: "practice-1",
      author_id: "author-1",
      status: "published",
      is_free: true,
      is_catalog_listed: true,
      catalog_visibility: "listed",
      publication_class: "practice",
      product_kind: "practice",
    },
  }),
  resolveAccess: async (_client, _practice, userId) => {
    assert.equal(userId, linkedUserId);
    return { canListen: true, reason: "free" };
  },
  resolveListen: async (_client, userId) => {
    assert.equal(userId, linkedUserId);
    return { mode: "entitled" };
  },
  applyHeartbeat: async (input) => {
    heartbeats += 1;
    assert.equal(input.userId, linkedUserId);
    assert.equal(input.audioItemId, audioItemId);
    assert.equal(input.positionMs, 45_000);
    return {
      realListenedMs: 45_000,
      ratingEligible: false,
      ratingEligibleAt: null,
    };
  },
});

try {
  const response = await POST(
    request({
      initData: init(),
      authorSlug: "author",
      productSlug: "product",
      audioItemId,
      positionMs: 45_000,
      priorPositionMs: 40_000,
    }),
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.realListenedMs, 45_000);
  assert.equal(heartbeats, 1);

  setResolveMaxNativeUserForTests(async () => ({ ok: true, userId: null }));
  const blocked = await POST(
    request({
      initData: init(),
      authorSlug: "author",
      productSlug: "product",
      audioItemId,
      positionMs: 1000,
    }),
  );
  assert.equal(blocked.status, 403);
  assert.equal(heartbeats, 1);
} finally {
  setResolveMaxNativeUserForTests(null);
  setMaxListenStatsDepsForTests(null);
}

console.log("max-listen-stats-route-unit: ok");
// Exercise the actual route flow with trusted tick accounting, not an always-
// eligible mock. Both transports use the same user/practice eligibility row.
const { evaluateListenStatsTick, toListenStatsOwnState } = await import("../src/lib/listen/listen-stats.ts");
const { handleListenStatsPut, setListenStatsRouteDepsForTests } = await import("../src/lib/listen/listen-stats-route.ts");
const { POST: rate, setMaxRatingDepsForTests } = await import("../src/app/api/max/rating/route.ts");
const { observeListenApi, logListenStorageFailure } = await import("../src/lib/listen/api-diagnostics.ts");
const practiceId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const practice = { id: practiceId, author_id: "author-1", status: "published",
  is_free: true, is_catalog_listed: true, catalog_visibility: "listed",
  publication_class: "practice", product_kind: "practice" };
const db = { from: () => ({ select: () => ({ eq: () => ({ eq: () => ({
  maybeSingle: async () => ({ data: { id: audioItemId, status: "published" }, error: null }),
}) }) }) }) };
const warnings = [];
const originalWarn = console.warn;
console.warn = (...args) => warnings.push(args);
let state = null;
let nowMs = 0;
let ratingWrites = 0;
const ratingBody = { initData: init(), authorSlug: "author", productSlug: "product", stars: 5 };
const ratingRequest = () => new Request(`${MAX_ORIGIN}/api/max/rating`, {
  method: "POST", headers: { host: MAX_HOSTNAME, origin: MAX_ORIGIN, "content-type": "application/json" },
  body: JSON.stringify(ratingBody),
});
async function applyHeartbeat(input) {
  assert.equal(input.userId, linkedUserId);
  assert.equal(input.practiceId, practiceId);
  assert.equal(input.audioItemId, audioItemId);
  state = evaluateListenStatsTick(state, { ...input, nowMs });
  return toListenStatsOwnState(state);
}
const deps = {
  createClient: () => db,
  getPractice: async () => ({ error: false, practice }),
  resolveAccess: async () => ({ canListen: true, reason: "author_owner" }),
  resolveListen: async () => ({ mode: "author_preview" }),
};
try {
  setResolveMaxNativeUserForTests(async () => ({ ok: true, userId: linkedUserId }));
  setMaxListenStatsDepsForTests({ ...deps, applyHeartbeat });
  setMaxRatingDepsForTests({ ...deps,
    getEligibleAt: async () => state?.ratingEligibleAt ?? null,
    applyRating: async () => { ratingWrites++; return { stars: 5, changed: true,
      aggregate: { totalStars: 5, ratingCount: 1 } }; },
  });
  let response = await rate(ratingRequest());
  assert.equal(response.status, 403);
  assert.equal((await response.json()).reason, "rating_not_eligible");
  for (let positionMs = 0; positionMs <= 40_000; positionMs += 5_000) {
    nowMs = positionMs;
    response = await POST(request({ initData: init(), authorSlug: "author", productSlug: "product",
      audioItemId, positionMs, priorPositionMs: Math.max(0, positionMs - 5_000) }));
    assert.equal(response.status, 200);
    if (positionMs < 30_000) assert.equal((await response.json()).ratingEligible, false);
  }
  assert.ok(state.ratingEligibleAt);
  response = await rate(ratingRequest());
  assert.equal(response.status, 200, "author may rate after real listening in MAX");
  assert.equal(ratingWrites, 1);

  // A seek to 7 minutes must not mint eligibility.
  state = null;
  nowMs = 0;
  await applyHeartbeat({ userId: linkedUserId, practiceId, audioItemId, positionMs: 0, allowEligibility: true });
  nowMs = 5_000;
  await applyHeartbeat({ userId: linkedUserId, practiceId, audioItemId, positionMs: 420_000, allowEligibility: true });
  assert.equal((await rate(ratingRequest())).status, 403);
  assert.equal(ratingWrites, 1);

  // Web: analytics failing must not disable independent, trusted rating time.
  state = null;
  let usageFails = true;
  let heartbeatFails = false;
  let blockUsage = false;
  let releaseUsage;
  setListenStatsRouteDepsForTests({
    loadContext: async () => ({ ok: true, context: { supabase: db, userId: linkedUserId,
      practice, access: { mode: "author_preview" } } }),
    applyUsage: async () => {
      if (blockUsage) await new Promise((resolve) => { releaseUsage = resolve; });
      if (usageFails) throw { code: "42501", message: "PRIVATE_DATABASE_DETAILS" };
      return { acceptedMs: 5000, duplicate: false };
    },
    applyHeartbeat: async (input) => {
      if (heartbeatFails) throw new Error("PRIVATE_DATABASE_DETAILS");
      return applyHeartbeat(input);
    },
  });
  const webPath = "/api/listen/product/[author]/[product]/listen-stats";
  const webRequest = (positionMs, usage = true) => new Request("https://audiolad.ru/api/listen/product/author/product/listen-stats", {
    method: "PUT", headers: { "content-type": "application/json", cookie: "PRIVATE_COOKIE" },
    body: JSON.stringify({ audio_item_id: audioItemId, position_ms: positionMs,
      prior_position_ms: Math.max(0, positionMs - 5000),
      ...(usage ? { client_event_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        listening_key: `${practiceId}:${audioItemId}:0`, sample_seq: positionMs / 5000 + 1,
        playback_phase: "advance" } : {}),
    }),
  });
  const webPut = (positionMs, usage = true) => observeListenApi(webPath, "PUT", () => handleListenStatsPut(webRequest(positionMs, usage), "author", "product"));
  for (let positionMs = 0; positionMs <= 40_000; positionMs += 5000) {
    nowMs = positionMs;
    response = await webPut(positionMs);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.acceptedUsageMs, undefined, "failed analytics must not claim accepted usage");
    assert.equal(body.ratingEligible, positionMs >= 30_000);
  }
  assert.equal((await rate(ratingRequest())).status, 200, "web listening is visible to MAX for the same linked user");
  usageFails = false;
  nowMs = 45_000;
  assert.equal((await (await webPut(45_000)).json()).acceptedUsageMs, 5000);
  heartbeatFails = true;
  assert.equal((await webPut(50_000)).status, 500, "rating storage failure remains a failure");
  heartbeatFails = false;
  nowMs = 50_000;
  assert.equal((await webPut(50_000, false)).status, 200, "legacy heartbeat without usage remains supported");
  blockUsage = true;
  nowMs = 55_000;
  const pendingWebPut = webPut(55_000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(state.realListenedMs, 55_000, "slow analytics must not delay the rating heartbeat");
  releaseUsage();
  assert.equal((await pendingWebPut).status, 200);


  setMaxListenStatsDepsForTests({ ...deps, createClient: () => { throw new Error("PRIVATE_DATABASE_DETAILS"); } });
  response = await POST(request({ initData: init(), authorSlug: "author", productSlug: "product", audioItemId, positionMs: 0 }));
  assert.equal(response.status, 503);
  assert.equal((await response.json()).reason, "storage_unavailable");
  response = await POST(request({ initData: init({ auth_date: String(Math.floor(Date.now() / 1000) - 7200) }),
    authorSlug: "author", productSlug: "product", audioItemId, positionMs: 0 }));
  assert.equal(response.status, 401);
  assert.equal((await response.json()).reason, "expired");

  setResolveMaxNativeUserForTests(async () => ({ ok: true, userId: null }));
  response = await POST(request({ initData: init(), authorSlug: "author", productSlug: "product", audioItemId, positionMs: 0 }));
  assert.equal(response.status, 403);
  assert.equal((await response.json()).reason, "unlinked");
  logListenStorageFailure("test_rpc", { code: "42501", details: "PRIVATE_DATABASE_DETAILS" });
  await observeListenApi(webPath, "PUT", async () => { throw new Error("PRIVATE_EXCEPTION"); });
  await observeListenApi(webPath, "GET", async () => Response.json({ error: "PRIVATE_ERROR" }, { status: 500 }));
  const logs = JSON.stringify(warnings);
  assert.ok(logs.includes("42501"));
  assert.ok(logs.includes("rating_not_eligible"));
  assert.ok(logs.includes("unlinked"));
  assert.ok(logs.includes("internal_error"));
  assert.ok(logs.includes("unknown_error"));
  for (const secret of [ratingBody.initData, token, "PRIVATE_COOKIE", "PRIVATE_DATABASE_DETAILS", "PRIVATE_EXCEPTION", "PRIVATE_ERROR"]) {
    assert.ok(!logs.includes(secret), "diagnostic must not include request/exception data");
  }
} finally {
  console.warn = originalWarn;
  setResolveMaxNativeUserForTests(null);
  setMaxListenStatsDepsForTests(null);
  setMaxRatingDepsForTests(null);
  setListenStatsRouteDepsForTests(null);
}
console.log("max/web-listen-rating-regressions: ok");
