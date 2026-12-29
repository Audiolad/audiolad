#!/usr/bin/env node
/**
 * Regression: max.audiolad.ru host rewrite must not 308-loop with /max-site.
 * Main site /max-site stays non-indexable (404). MAX host must not expose catalog.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  isMaxCatalogPath,
  isMaxCatalogTopicsPath,
  isMaxPlaylistsCatalogPath,
  isMaxPlaylistsDetailPath,
  isMaxHomePath,
  isMaxPlaybackAudioPath,
  isMaxPlaybackPreviewPath,
  isMaxPlaybackSessionPath,
  isMaxProductPath,
  isMaxPromoPath,
  isMaxPromoAnalyticsPath,
  isMaxRatingPath,
  isMaxListenStatsPath,
  isMaxAppreciationPath,
  isMaxCheckoutPath,
  isMaxLibraryPath,
  isMaxLibrarySavePath,
  isMaxProfilePath,
  isMaxHostname,
  isMaxSessionLinkPath,
  isMaxSessionUnlinkPath,
  isMaxSessionVerifyPath,
  isMaxSitePath,
  MAX_HOSTNAME,
  MAX_CATALOG_PATH,
  MAX_CATALOG_TOPICS_PATH,
  MAX_PLAYLISTS_CATALOG_PATH,
  MAX_PLAYLISTS_DETAIL_PATH,
  MAX_HOME_PATH,
  MAX_PLAYBACK_AUDIO_PATH,
  MAX_PLAYBACK_PREVIEW_PATH,
  MAX_PLAYBACK_SESSION_PATH,
  MAX_PRODUCT_PATH,
  MAX_PROMO_PATH,
  MAX_PROMO_ANALYTICS_PATH,
  MAX_RATING_PATH,
  MAX_LISTEN_STATS_PATH,
  MAX_APPRECIATION_PATH,
  MAX_CHECKOUT_PATH,
  MAX_LIBRARY_PATH,
  MAX_LIBRARY_SAVE_PATH,
  MAX_PROFILE_PATH,
  MAX_SESSION_LINK_PATH,
  MAX_SESSION_UNLINK_PATH,
  MAX_SESSION_VERIFY_PATH,
  MAX_SITE_PATH,
} from "../src/lib/max/host.ts";
import { resolveMaxProxyAction } from "../src/lib/max/proxy-policy.ts";
import {
  isMainSiteHostname,
  normalizeHostname,
  SCHOOL_HOSTNAME,
  SCHOOL_SITE_PATH,
} from "../src/lib/school/host.ts";
import { resolveSchoolProxyAction } from "../src/lib/school/proxy-policy.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const proxySource = readFileSync(join(repoRoot, "src/proxy.ts"), "utf8");
const policySource = readFileSync(
  join(repoRoot, "src/lib/max/proxy-policy.ts"),
  "utf8",
);
const appOriginSource = readFileSync(
  join(repoRoot, "src/lib/seo/app-origin.ts"),
  "utf8",
);
const pageSource = readFileSync(
  join(repoRoot, "src/app/(platform)/max-site/page.tsx"),
  "utf8",
);
const robotsSource = readFileSync(join(repoRoot, "src/app/robots.ts"), "utf8");
const sitemapSource = readFileSync(join(repoRoot, "src/app/sitemap.ts"), "utf8");

function assertMaxAction(hostname, pathname, expected) {
  const actual = resolveMaxProxyAction(hostname, pathname);
  assert.equal(
    actual.action,
    expected,
    `${hostname}${pathname} → expected ${expected}, got ${actual.action}`,
  );
}

function assertSchoolAction(hostname, pathname, expected) {
  const actual = resolveSchoolProxyAction(hostname, pathname);
  assert.equal(
    actual.action,
    expected,
    `school policy ${hostname}${pathname} → expected ${expected}, got ${actual.action}`,
  );
}

assert.equal(normalizeHostname("Max.Audiolad.ru:443"), MAX_HOSTNAME);
assert.equal(isMaxHostname(MAX_HOSTNAME), true);
assert.equal(isMaxHostname("audiolad.ru"), false);
assert.equal(isMaxHostname(SCHOOL_HOSTNAME), false);
assert.equal(isMaxSitePath(MAX_SITE_PATH), true);
assert.equal(isMainSiteHostname(MAX_HOSTNAME), false);

// max.audiolad.ru/ → rewrite landing (no redirect loop).
assert.equal(isMaxSessionVerifyPath(MAX_SESSION_VERIFY_PATH), true);
assert.equal(isMaxSessionVerifyPath(`${MAX_SESSION_VERIFY_PATH}/`), false);
assert.equal(isMaxSessionVerifyPath("/api/max"), false);
assert.equal(isMaxSessionLinkPath(MAX_SESSION_LINK_PATH), true);
assert.equal(isMaxSessionLinkPath(`${MAX_SESSION_LINK_PATH}/`), false);
assert.equal(isMaxSessionLinkPath("/api/max"), false);
assert.equal(isMaxProfilePath(MAX_PROFILE_PATH), true);
assert.equal(isMaxProfilePath(`${MAX_PROFILE_PATH}/`), false);
assert.equal(isMaxProfilePath("/api/max"), false);
assert.equal(isMaxLibraryPath(MAX_LIBRARY_PATH), true);
assert.equal(isMaxLibraryPath(`${MAX_LIBRARY_PATH}/`), false);
assert.equal(isMaxLibraryPath("/api/max"), false);
assert.equal(isMaxLibraryPath("/api/max/library/extra"), false);
assert.equal(isMaxSessionUnlinkPath(MAX_SESSION_UNLINK_PATH), true);
assert.equal(isMaxSessionUnlinkPath(`${MAX_SESSION_UNLINK_PATH}/`), false);
assert.equal(isMaxSessionUnlinkPath(MAX_SESSION_LINK_PATH), false);
assert.equal(isMaxSessionUnlinkPath("/api/max"), false);
assert.equal(isMaxSessionLinkPath("/api/foo"), false);
assert.equal(isMaxPlaylistsCatalogPath(MAX_PLAYLISTS_CATALOG_PATH), true);
assert.equal(isMaxPlaylistsCatalogPath(`${MAX_PLAYLISTS_CATALOG_PATH}/`), false);
assert.equal(isMaxPlaylistsCatalogPath("/api/max/playlists"), false);
assert.equal(isMaxPlaylistsDetailPath(MAX_PLAYLISTS_DETAIL_PATH), true);
assert.equal(isMaxPlaylistsDetailPath(`${MAX_PLAYLISTS_DETAIL_PATH}/`), false);
assert.equal(isMaxPlaylistsDetailPath(MAX_PLAYLISTS_CATALOG_PATH), false);
assert.equal(isMaxCatalogPath(MAX_CATALOG_PATH), true);
assert.equal(isMaxCatalogPath(`${MAX_CATALOG_PATH}/`), false);
assert.equal(isMaxCatalogPath(MAX_CATALOG_TOPICS_PATH), false);
assert.equal(isMaxCatalogPath("/api/max"), false);
assert.equal(isMaxHomePath(MAX_HOME_PATH), true);
assert.equal(isMaxHomePath(`${MAX_HOME_PATH}/`), false);
assert.equal(isMaxHomePath("/api/max"), false);
assert.equal(isMaxHomePath("/api/max/home/extra"), false);
assert.equal(isMaxCatalogPath(MAX_HOME_PATH), false);
assert.equal(isMaxCatalogTopicsPath(MAX_CATALOG_TOPICS_PATH), true);
assert.equal(isMaxCatalogTopicsPath(`${MAX_CATALOG_TOPICS_PATH}/`), false);
assert.equal(isMaxCatalogTopicsPath(MAX_CATALOG_PATH), false);
assert.equal(isMaxCatalogTopicsPath("/api/max/catalog/topics/extra"), false);
assert.equal(isMaxProductPath(MAX_PRODUCT_PATH), true);
assert.equal(isMaxProductPath(`${MAX_PRODUCT_PATH}/`), false);
assert.equal(isMaxPromoPath(MAX_PROMO_PATH), true);
assert.equal(isMaxPromoPath(`${MAX_PROMO_PATH}/`), false);
assert.equal(isMaxPromoPath("/api/max/promo/extra"), false);
assert.equal(isMaxPromoAnalyticsPath(MAX_PROMO_ANALYTICS_PATH), true);
assert.equal(isMaxPromoAnalyticsPath(`${MAX_PROMO_ANALYTICS_PATH}/`), false);
assert.equal(isMaxRatingPath(MAX_RATING_PATH), true);
assert.equal(isMaxRatingPath(`${MAX_RATING_PATH}/`), false);
assert.equal(isMaxListenStatsPath(MAX_LISTEN_STATS_PATH), true);
assert.equal(isMaxListenStatsPath(`${MAX_LISTEN_STATS_PATH}/`), false);
assert.equal(isMaxAppreciationPath(MAX_APPRECIATION_PATH), true);
assert.equal(isMaxAppreciationPath(`${MAX_APPRECIATION_PATH}/`), false);
assert.equal(isMaxCheckoutPath(MAX_CHECKOUT_PATH), true);
assert.equal(isMaxCheckoutPath(`${MAX_CHECKOUT_PATH}/`), false);
assert.equal(isMaxPlaybackSessionPath(MAX_PLAYBACK_SESSION_PATH), true);
assert.equal(isMaxPlaybackSessionPath(`${MAX_PLAYBACK_SESSION_PATH}/`), false);
assert.equal(isMaxPlaybackAudioPath(MAX_PLAYBACK_AUDIO_PATH), true);
assert.equal(isMaxPlaybackAudioPath("/api/max/playback"), false);
assert.equal(isMaxPlaybackAudioPath("/api/max/playback/"), false);
assert.equal(isMaxPlaybackPreviewPath(MAX_PLAYBACK_PREVIEW_PATH), true);
assert.equal(isMaxPlaybackPreviewPath(`${MAX_PLAYBACK_PREVIEW_PATH}/`), false);
assert.equal(isMaxPlaybackPreviewPath("/api/max/playback"), false);

assertMaxAction(MAX_HOSTNAME, "/", "rewrite_max_landing");
assertMaxAction(MAX_HOSTNAME, "/sale", "rewrite_max_landing");
assertMaxAction(MAX_HOSTNAME, MAX_SITE_PATH, "pass_through");
assertMaxAction(MAX_HOSTNAME, "/robots.txt", "pass_through");
assertMaxAction(MAX_HOSTNAME, "/sw.js", "pass_through");
assertMaxAction(MAX_HOSTNAME, "/manifest.webmanifest", "pass_through");
assertMaxAction(MAX_HOSTNAME, MAX_SESSION_VERIFY_PATH, "pass_through");
assertMaxAction(MAX_HOSTNAME, MAX_SESSION_LINK_PATH, "pass_through");
assertMaxAction(MAX_HOSTNAME, MAX_SESSION_UNLINK_PATH, "pass_through");
assertMaxAction(MAX_HOSTNAME, MAX_PROFILE_PATH, "pass_through");
assertMaxAction(MAX_HOSTNAME, MAX_LIBRARY_PATH, "pass_through");
assertMaxAction(MAX_HOSTNAME, MAX_CATALOG_PATH, "pass_through");
assertMaxAction(MAX_HOSTNAME, MAX_PLAYLISTS_CATALOG_PATH, "pass_through");
assertMaxAction(MAX_HOSTNAME, MAX_PLAYLISTS_DETAIL_PATH, "pass_through");
assertMaxAction(MAX_HOSTNAME, MAX_CATALOG_TOPICS_PATH, "pass_through");
assertMaxAction(MAX_HOSTNAME, MAX_HOME_PATH, "pass_through");
assertMaxAction(MAX_HOSTNAME, MAX_PRODUCT_PATH, "pass_through");
assert.equal(isMaxLibrarySavePath(MAX_LIBRARY_SAVE_PATH), true);
assertMaxAction(MAX_HOSTNAME, MAX_LIBRARY_SAVE_PATH, "pass_through");
assertMaxAction(MAX_HOSTNAME, `${MAX_LIBRARY_SAVE_PATH}/`, "not_found");
assertMaxAction(MAX_HOSTNAME, MAX_PROMO_PATH, "pass_through");
assertMaxAction(MAX_HOSTNAME, MAX_PROMO_ANALYTICS_PATH, "pass_through");
assertMaxAction(MAX_HOSTNAME, MAX_RATING_PATH, "pass_through");
assertMaxAction(MAX_HOSTNAME, MAX_LISTEN_STATS_PATH, "pass_through");
assertMaxAction(MAX_HOSTNAME, MAX_APPRECIATION_PATH, "pass_through");
assertMaxAction(MAX_HOSTNAME, MAX_CHECKOUT_PATH, "pass_through");
assertMaxAction(MAX_HOSTNAME, MAX_PLAYBACK_SESSION_PATH, "pass_through");
assertMaxAction(MAX_HOSTNAME, MAX_PLAYBACK_AUDIO_PATH, "pass_through");
assertMaxAction(MAX_HOSTNAME, MAX_PLAYBACK_PREVIEW_PATH, "pass_through");
assertMaxAction(MAX_HOSTNAME, `${MAX_SESSION_VERIFY_PATH}/`, "not_found");
assertMaxAction(MAX_HOSTNAME, `${MAX_SESSION_LINK_PATH}/`, "not_found");
assertMaxAction(MAX_HOSTNAME, `${MAX_SESSION_UNLINK_PATH}/`, "not_found");
assertMaxAction(MAX_HOSTNAME, `${MAX_PROFILE_PATH}/`, "not_found");
assertMaxAction(MAX_HOSTNAME, "/api/max/profile/extra", "not_found");
assertMaxAction(MAX_HOSTNAME, `${MAX_LIBRARY_PATH}/`, "not_found");
assertMaxAction(MAX_HOSTNAME, "/api/max/library/extra", "not_found");
assertMaxAction(MAX_HOSTNAME, `${MAX_CATALOG_PATH}/`, "not_found");
assertMaxAction(MAX_HOSTNAME, `${MAX_PLAYLISTS_CATALOG_PATH}/`, "not_found");
assertMaxAction(MAX_HOSTNAME, `${MAX_PLAYLISTS_DETAIL_PATH}/`, "not_found");
assertMaxAction(MAX_HOSTNAME, "/api/max/playlists", "not_found");
assertMaxAction(MAX_HOSTNAME, "/p/morning-playlist", "not_found");
assertMaxAction(MAX_HOSTNAME, "/playlists/catalog", "not_found");
assertMaxAction(MAX_HOSTNAME, `${MAX_HOME_PATH}/`, "not_found");
assertMaxAction(MAX_HOSTNAME, "/api/max/home/extra", "not_found");
assertMaxAction(MAX_HOSTNAME, `${MAX_CATALOG_TOPICS_PATH}/`, "not_found");
assertMaxAction(MAX_HOSTNAME, "/api/max/catalog/topics/extra", "not_found");
assertMaxAction(MAX_HOSTNAME, `${MAX_PRODUCT_PATH}/`, "not_found");
assertMaxAction(MAX_HOSTNAME, `${MAX_PROMO_PATH}/`, "not_found");
assertMaxAction(MAX_HOSTNAME, "/api/max/promo/extra", "not_found");
assertMaxAction(MAX_HOSTNAME, `${MAX_PROMO_ANALYTICS_PATH}/`, "not_found");
assertMaxAction(MAX_HOSTNAME, `${MAX_RATING_PATH}/`, "not_found");
assertMaxAction(MAX_HOSTNAME, `${MAX_LISTEN_STATS_PATH}/`, "not_found");
assertMaxAction(MAX_HOSTNAME, `${MAX_APPRECIATION_PATH}/`, "not_found");
assertMaxAction(MAX_HOSTNAME, `${MAX_CHECKOUT_PATH}/`, "not_found");
assertMaxAction(MAX_HOSTNAME, "/api/max/rating/extra", "not_found");
assertMaxAction(MAX_HOSTNAME, "/api/max/appreciation/extra", "not_found");
assertMaxAction(MAX_HOSTNAME, `${MAX_PLAYBACK_SESSION_PATH}/`, "not_found");
assertMaxAction(MAX_HOSTNAME, `${MAX_PLAYBACK_AUDIO_PATH}/`, "not_found");
assertMaxAction(MAX_HOSTNAME, `${MAX_PLAYBACK_PREVIEW_PATH}/`, "not_found");
assertMaxAction(MAX_HOSTNAME, "/api/max/playback", "not_found");
assertMaxAction(MAX_HOSTNAME, "/api/max/playback/", "not_found");
assertMaxAction(MAX_HOSTNAME, "/api/listen/author/product/audio/1", "not_found");
assertMaxAction(MAX_HOSTNAME, "/listen/author/product", "not_found");
assertMaxAction(MAX_HOSTNAME, "/practice/author/product", "not_found");
assertMaxAction(MAX_HOSTNAME, "/my-practices", "not_found");
assertMaxAction(MAX_HOSTNAME, "/my-library/private-audio/1", "not_found");
assertMaxAction(MAX_HOSTNAME, "/api/health/build", "not_found");
assertMaxAction(MAX_HOSTNAME, "/api/max", "not_found");
assertMaxAction(MAX_HOSTNAME, "/api/max/session", "not_found");
assertMaxAction(MAX_HOSTNAME, "/api/foo", "not_found");

for (const pathname of [
  "/catalog",
  "/studio",
  "/studio/projects",
  "/listen/sergey-petrov/dengi-menya-obozhayut",
  "/authors",
  "/author-dashboard",
  "/become-author",
  "/auth/sign-up",
  "/auth/sign-in",
  "/auth/forgot-password",
  "/auth/reset-password",
  "/profile",
  "/sitemap.xml",
  SCHOOL_SITE_PATH,
]) {
  assertMaxAction(MAX_HOSTNAME, pathname, "not_found");
}

// apex / www / school must not expose /max-site as a second homepage.
assertMaxAction("audiolad.ru", MAX_SITE_PATH, "not_found");
assertMaxAction("www.audiolad.ru", MAX_SITE_PATH, "not_found");
assertMaxAction(SCHOOL_HOSTNAME, MAX_SITE_PATH, "not_found");

// apex / is unchanged by the MAX policy.
assertMaxAction("audiolad.ru", "/", "pass_through");
assertMaxAction("audiolad.ru", "/catalog", "pass_through");
assertMaxAction("www.audiolad.ru", "/", "pass_through");
assertMaxAction(SCHOOL_HOSTNAME, "/", "pass_through");
assertMaxAction("audiolad.ru", MAX_SESSION_VERIFY_PATH, "pass_through");
assertMaxAction("audiolad.ru", MAX_SESSION_LINK_PATH, "pass_through");
assertMaxAction("audiolad.ru", MAX_SESSION_UNLINK_PATH, "pass_through");
assertMaxAction("audiolad.ru", MAX_CATALOG_PATH, "pass_through");

// School policy still owns school host isolation.
assertSchoolAction(SCHOOL_HOSTNAME, "/", "rewrite_school_landing");
assertSchoolAction("audiolad.ru", SCHOOL_SITE_PATH, "not_found");
assertSchoolAction("audiolad.ru", "/", "pass_through");

assert.equal(
  /isMaxHostname\(hostname\)\s*&&\s*pathname\s*===\s*MAX_SITE_PATH/.test(
    proxySource,
  ),
  false,
  "proxy must not special-case MAX host /max-site (redirect loop risk)",
);
assert.equal(
  /NextResponse\.redirect\([\s\S]*MAX_SITE_PATH|pathname === MAX_SITE_PATH[\s\S]*NextResponse\.redirect/.test(
    proxySource,
  ),
  false,
  "proxy must not redirect MAX_SITE_PATH on MAX host",
);
assert.match(
  policySource,
  /action:\s*"not_found"/,
  "non-MAX /max-site block must remain",
);
assert.match(
  proxySource,
  /maxAction\.action === "not_found"/,
  "proxy still returns 404 for MAX not_found actions",
);
assert.match(
  proxySource,
  /rewritePathname:\s*MAX_SITE_PATH/,
  "MAX root rewrite must remain",
);
assert.match(
  policySource,
  /MAX_PUBLIC_ASSET_PATHS/,
  "MAX public asset allowlist exists",
);
assert.match(
  appOriginSource,
  /"max\.audiolad\.ru"/,
  "PUBLIC_REQUEST_HOSTS must include max.audiolad.ru",
);
assert.match(
  pageSource,
  /if \(!isMaxHostname\(hostname\)\)/,
  "MAX page must hostname-guard non-MAX hosts",
);
assert.match(
  pageSource,
  /notFound\(\)/,
  "MAX page must notFound() on non-MAX hosts",
);
assert.match(robotsSource, /isMaxHostname/, "robots.ts handles MAX host");
assert.match(robotsSource, /buildMaxRobotsRoute/, "MAX robots are disallow-all");
assert.match(sitemapSource, /isMaxHostname/, "sitemap.ts must not leak catalog on MAX");
assert.doesNotMatch(
  proxySource,
  /Content-Security-Policy|X-Frame-Options/,
  "proxy must not invent CSP or X-Frame-Options",
);
const maxClientSources = [
  "src/lib/max/bridge.ts",
  "src/lib/max/host.ts",
  "src/lib/max/proxy-policy.ts",
  "src/lib/max/seo.ts",
  "src/lib/max/session-shell.ts",
  "src/lib/max/session-shell-client.ts",
  "src/components/max/MaxBridgeScript.tsx",
  "src/components/max/MaxLoginForm.tsx",
  "src/components/max/MaxSignupForm.tsx",
  "src/components/max/MaxMiniAppScreen.tsx",
  "src/components/max/MaxAuthenticatedHome.tsx",
  "src/components/max/MaxProductDetailView.tsx",
  "src/components/max/MaxPromoLanding.tsx",
  "src/lib/max/promo-target.ts",
  "src/components/max/MaxProductRating.tsx",
  "src/components/max/MaxAuthorAppreciation.tsx",
  "src/components/max/MaxCatalogSearch.tsx",
  "src/components/max/MaxCatalogProductCard.tsx",
  "src/components/max/MaxHome.tsx",
  "src/components/max/MaxGuestHomeSlider.tsx",
  "src/lib/max/guest-home-slider.ts",
  "src/lib/max/home.ts",
  "src/lib/max/catalog-product.ts",
  "src/components/max/MaxBottomNav.tsx",
  "src/components/max/MaxTabPlaceholder.tsx",
  "src/components/max/MaxLibrary.tsx",
  "src/lib/max/library-dto.ts",
  "src/components/max/MaxPlaylists.tsx",
  "src/components/max/MaxPlaylistCard.tsx",
  "src/components/max/MaxPlaylistDetail.tsx",
  "src/lib/max/playlist-queue.ts",
  "src/lib/max/playlist-types.ts",
  "src/components/max/MaxProfile.tsx",
  "src/lib/max/primary-tabs.ts",
  "src/components/max/MaxAudioPlayer.tsx",
  "src/components/max/useMaxAudioPlayback.ts",
  "src/lib/max/max-audio-playback.ts",
  "src/app/(platform)/max-site/page.tsx",
  "src/app/(platform)/max-site/layout.tsx",
]
  .map((relative) => readFileSync(join(repoRoot, relative), "utf8"))
  .join("\n");
assert.doesNotMatch(
  maxClientSources,
  /MAX_BOT|BOT_TOKEN|process\.env\.\w*SECRET|process\.env\.\w*TOKEN/,
  "MAX client/shell sources must not embed bot tokens or secrets",
);
assert.doesNotMatch(
  maxClientSources,
  /NEXT_PUBLIC_MAX/,
  "MAX client/shell sources must not expose MAX secrets",
);
assert.doesNotMatch(
  maxClientSources,
  /Domain=\.audiolad\.ru|domain:\s*["']\.audiolad\.ru/,
  "MAX client/shell must not set cookie Domain=.audiolad.ru",
);
assert.match(
  maxClientSources,
  /MAX_SESSION_VERIFY_PATH/,
  "shell must call the Stage 1 verify path",
);
const maxShellSources = [
  "src/lib/max/bridge.ts",
  "src/lib/max/session-shell.ts",
  "src/components/max/MaxBridgeScript.tsx",
  "src/components/max/MaxLoginForm.tsx",
  "src/components/max/MaxSignupForm.tsx",
  "src/components/max/MaxMiniAppScreen.tsx",
  "src/app/(platform)/max-site/page.tsx",
  "src/app/(platform)/max-site/layout.tsx",
]
  .map((relative) => readFileSync(join(repoRoot, relative), "utf8"))
  .join("\n");
const verifyClientSource = readFileSync(
  join(repoRoot, "src/lib/max/session-shell-client.ts"),
  "utf8",
);
const verifyFn = verifyClientSource.slice(
  verifyClientSource.indexOf("export async function verifyMaxSession"),
  verifyClientSource.indexOf("export async function loginAndLinkMaxSession"),
);
assert.doesNotMatch(
  verifyFn,
  /MAX_SESSION_LINK_PATH|session\/link/,
  "verify must not auto-link",
);
assert.match(verifyFn, /maxAuthenticated/);
assert.match(verifyFn, /webSessionMatches/);
assert.doesNotMatch(
  verifyFn,
  /getUser\(/,
  "verify must not treat a local Supabase session as the linked account",
);
assert.match(
  verifyClientSource,
  /MAX_SESSION_LINK_PATH/,
  "login/signup client may call /link after an authenticated session",
);
assert.match(
  verifyClientSource,
  /signUpAndLinkMaxSession/,
  "Stage 3C signup-link client exists",
);
assert.doesNotMatch(
  maxShellSources,
  /href=["']\/auth\/sign-up|router\.replace\(|\/auth\/sign-in\?registered/,
  "MAX shell must not navigate to apex /auth/* routes",
);

const verifierSource = readFileSync(
  join(repoRoot, "src/lib/max/verify-init-data.ts"),
  "utf8",
);
const routeSource = readFileSync(
  join(repoRoot, "src/app/api/max/session/verify/route.ts"),
  "utf8",
);
const touchSource = readFileSync(
  join(repoRoot, "src/lib/max/touch-external-identity.ts"),
  "utf8",
);
assert.doesNotMatch(`${verifierSource}\n${routeSource}\n${touchSource}`, /NEXT_PUBLIC_MAX/);
assert.doesNotMatch(verifierSource, /CREATE TABLE|alter table|external_identities/i);
assert.doesNotMatch(verifierSource, /createServiceRoleClient|@\/lib\/supabase/);
assert.match(routeSource, /touchExternalIdentity/);
assert.match(touchSource, /createServiceRoleClient/);
assert.doesNotMatch(`${routeSource}\n${touchSource}`, /CREATE TABLE|alter table/i);
assert.doesNotMatch(
  maxClientSources,
  /href=["']\/auth\/sign-up|supabase\.auth\.signUp|generateLink|auth\.admin/,
);
assert.match(
  maxClientSources,
  /signUpAction/,
  "MAX signup must reuse the apex server action",
);
assert.match(policySource, /isMaxSessionVerifyPath/);
assert.match(policySource, /isMaxSessionLinkPath/);
assert.match(policySource, /isMaxSessionUnlinkPath/);
assert.match(policySource, /isMaxHomePath/);
assert.match(policySource, /isMaxPlaylistsCatalogPath/);
assert.match(policySource, /isMaxPlaylistsDetailPath/);
assert.doesNotMatch(
  policySource.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, ""),
  /pathname\.startsWith\(|\/api\/max\/\*/,
);
assert.doesNotMatch(
  `${maxClientSources}\n${verifierSource}\n${routeSource}\n${touchSource}`
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, ""),
  /\.ready\s*\(/,
  "MAX sources must not call Telegram-style ready()",
);

console.log("max-proxy-routing-unit: ok");
