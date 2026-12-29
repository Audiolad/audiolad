#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  normalizeVersion,
  versionsFromMigrationFilenames,
  parseMigrationListOutput,
  parsePsqlVersionList,
  listLocalMigrationFiles,
  classifyRemoteHistory,
  planDatabaseMigrations,
  redactMigrationSecrets,
} from "../deploy/scripts/lib/database-migrations-plan.mjs";

const planner = join(
  dirname(fileURLToPath(import.meta.url)),
  "../deploy/scripts/lib/database-migrations-plan.mjs",
);

function runPlanner(mode, input, args = []) {
  const result = spawnSync(process.execPath, [planner, mode, ...args], {
    encoding: "utf8",
    input,
  });
  return result;
}

function testNormalizeAndFilenames() {
  assert.equal(normalizeVersion("20260821140000_olga_nevskaya_author_project_limit_override.sql"), "20260821140000");
  assert.equal(normalizeVersion("/abs/supabase/migrations/20260819183000_studio_guest_handoff.sql"), "20260819183000");
  assert.equal(normalizeVersion("20260821140000"), "20260821140000");
  assert.equal(normalizeVersion("not-a-migration.sql"), "");
  const versions = versionsFromMigrationFilenames([
    "20260819183000_studio_guest_handoff.sql",
    "20260821140000_olga_nevskaya_author_project_limit_override.sql",
    "20260819183000_studio_guest_handoff.sql",
  ]);
  assert.deepEqual(versions, ["20260819183000", "20260821140000"]);
}

function testParseTableAndJson() {
  const table = `
        LOCAL      │     REMOTE     │     TIME (UTC)
  ─────────────────┼────────────────┼──────────────────────
    20260819183000 │ 20260819183000 │ 2026-08-19 18:30:00
    20260821140000 │                │ 2026-08-21 14:00:00
                   │ 20240124010108 │ 2024-01-24 01:01:08
`;
  const parsed = parseMigrationListOutput(table);
  assert.deepEqual(parsed.localVersions, ["20260819183000", "20260821140000"]);
  assert.deepEqual(parsed.remoteVersions, ["20240124010108", "20260819183000"]);

  const ascii = `LOCAL | REMOTE | TIME
20260710115506 | 20260710115506 | 2026-07-10
20260821140000 |  |
`;
  const asciiParsed = parseMigrationListOutput(ascii);
  assert.deepEqual(asciiParsed.localVersions, ["20260710115506", "20260821140000"]);
  assert.deepEqual(asciiParsed.remoteVersions, ["20260710115506"]);

  const jsonObj = parseMigrationListOutput(
    JSON.stringify({
      local: ["20260819183000", "20260821140000"],
      remote: ["20260819183000"],
    }),
  );
  assert.deepEqual(jsonObj.localVersions, ["20260819183000", "20260821140000"]);
  assert.deepEqual(jsonObj.remoteVersions, ["20260819183000"]);

  const jsonRows = parseMigrationListOutput(
    JSON.stringify([
      { LOCAL: "20260819183000", REMOTE: "20260819183000" },
      { local: "20260821140000", remote: "" },
    ]),
  );
  assert.deepEqual(jsonRows.localVersions, ["20260819183000", "20260821140000"]);
  assert.deepEqual(jsonRows.remoteVersions, ["20260819183000"]);
}

function testOrdinaryPendingNewestOnlyApply() {
  const plan = planDatabaseMigrations({
    localVersions: ["20260818180000", "20260819183000", "20260821140000"],
    remoteVersions: ["20260818180000", "20260819183000"],
  });
  assert.equal(plan.action, "apply");
  assert.deepEqual(plan.pending, ["20260821140000"]);
  assert.equal(plan.database_migrations_pending, 1);
}

function testEmptyRemoteAbort() {
  const plan = planDatabaseMigrations({
    localVersions: ["20260710115506", "20260821140000"],
    remoteVersions: [],
    allowEmptyRemote: false,
  });
  assert.equal(plan.action, "abort");
  assert.equal(plan.code, "database_migration_history_uninitialized");
  assert.ok(plan.pending.length > 0);
}

function testHolesAbort() {
  const plan = planDatabaseMigrations({
    localVersions: ["20260818180000", "20260819183000", "20260821140000"],
    remoteVersions: ["20260819183000"],
  });
  assert.equal(plan.action, "abort");
  assert.equal(plan.code, "database_migration_history_drift");
  assert.ok(plan.pending.includes("20260818180000"));
}

function testNoop() {
  const plan = planDatabaseMigrations({
    localVersions: ["20260819183000"],
    remoteVersions: ["20260819183000"],
  });
  assert.equal(plan.action, "noop");
  assert.equal(plan.database_migrations_pending, 0);
  assert.deepEqual(plan.pending, []);
}

function testOlgaPendingAfterOlderRemotes() {
  const older = [
    "20260818180000",
    "20260819120000",
    "20260819183000",
  ];
  const plan = planDatabaseMigrations({
    localVersions: [...older, "20260821140000"],
    remoteVersions: older,
  });
  assert.equal(plan.action, "apply");
  assert.deepEqual(plan.pending, ["20260821140000"]);
  assert.equal(plan.database_migrations_pending, 1);
}

function testRedactHidesPostgresUrlAndServiceRole() {
  const url = "postgresql://secret-user:super-secret-pass@db.example/postgres";
  const serviceRole =
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signature";
  const text = `db-url ${url} SUPABASE_SERVICE_ROLE_KEY=${serviceRole} also ${serviceRole}`;
  const redacted = redactMigrationSecrets(text);
  assert.equal(redacted.includes(url), false);
  assert.equal(redacted.includes("super-secret-pass"), false);
  assert.equal(redacted.includes(serviceRole), false);
  assert.equal(redacted.includes("secret-user"), false);
  assert.match(redacted, /postgresql:\/\/\[redacted\]/);
  assert.match(redacted, /\[redacted-jwt\]|\[redacted\]/);
}

function testCliModes() {
  const plan = runPlanner(
    "plan",
    JSON.stringify({
      localVersions: ["20260819183000", "20260821140000"],
      remoteVersions: ["20260819183000"],
    }),
  );
  assert.equal(plan.status, 0, plan.stderr);
  const planJson = JSON.parse(plan.stdout);
  assert.equal(planJson.action, "apply");
  assert.deepEqual(planJson.pending, ["20260821140000"]);

  const parsed = runPlanner(
    "parse-list",
    "LOCAL | REMOTE\n20260821140000 | \n",
  );
  assert.equal(parsed.status, 0, parsed.stderr);
  assert.deepEqual(JSON.parse(parsed.stdout).localVersions, ["20260821140000"]);

  const fromFiles = runPlanner("from-files", "", [
    "20260821140000_olga_nevskaya_author_project_limit_override.sql",
  ]);
  assert.equal(fromFiles.status, 0, fromFiles.stderr);
  assert.deepEqual(JSON.parse(fromFiles.stdout), ["20260821140000"]);

  const redacted = runPlanner(
    "redact",
    "postgresql://secret-user:super-secret-pass@db.example/postgres",
  );
  assert.equal(redacted.status, 0, redacted.stderr);
  assert.equal(redacted.stdout.includes("super-secret-pass"), false);
}


function testPsqlVersionListAndHistory() {
  const parsed = parsePsqlVersionList("20260819183000\n20260821140000\n");
  assert.deepEqual(parsed, ["20260819183000", "20260821140000"]);
  assert.equal(classifyRemoteHistory({ tableExists: false }).code, "database_migration_history_uninitialized");
  assert.equal(classifyRemoteHistory({ tableExists: true, versions: [] }).code, "database_migration_history_uninitialized");
  assert.equal(classifyRemoteHistory({ tableExists: true, versions: ["20260819183000"] }).status, "ready");
}

function testRepoOneFileOneVersion() {
  const listed = listLocalMigrationFiles(join(dirname(fileURLToPath(import.meta.url)), "../supabase/migrations"));
  assert.equal(listed.duplicates.length, 0, JSON.stringify(listed.duplicates));
  assert.equal(listed.files.length, listed.versions.length);
  assert.ok(listed.files.some((row) => row.filename === "20260716181000_per_track_covers.sql"));
  assert.ok(listed.files.some((row) => row.filename === "20260716182000_promotion_campaigns.sql"));
  assert.ok(listed.files.some((row) => row.filename === "20260716191000_claim_promo_practice_by_id.sql"));
  assert.ok(listed.files.some((row) => row.filename === "20260728121000_practice_content_sale_lock.sql"));
  assert.equal(
    listed.files.some((row) => row.filename === "20260823140000_quick_offers.sql"),
    false,
    "unapplied 140000 stamp must leave the active migrations directory",
  );
  assert.ok(listed.files.some((row) => row.filename === "20260823191000_quick_offers.sql"));
  assert.ok(
    listed.files.some(
      (row) => row.filename === "20260823200000_library_saves_and_preview_window.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) => row.filename === "20260825120000_topics_career_business_learning.sql",
    ),
  );
  assert.equal(
    listed.files.some((row) => row.filename === "20260825140000_playlist_catalog_foundation.sql"),
    false,
    "unapplied playlist foundation 140000 stamp must leave the active migrations directory",
  );
  assert.equal(
    listed.files.some((row) => row.filename === "20260825141000_playlist_topics.sql"),
    false,
    "unapplied playlist topics 141000 stamp must leave the active migrations directory",
  );
  assert.equal(
    listed.files.some((row) => row.filename === "20260825142000_playlist_catalog_popular_index.sql"),
    false,
    "unapplied playlist popular index 142000 stamp must leave the active migrations directory",
  );
  assert.equal(
    listed.files.some((row) => row.filename === "20260825160000_playlist_catalog_foundation.sql"),
    false,
    "unapplied playlist foundation 160000 stamp must leave the active migrations directory",
  );
  assert.equal(
    listed.files.some((row) => row.filename === "20260825161000_playlist_topics.sql"),
    false,
    "unapplied playlist topics 161000 stamp must leave the active migrations directory",
  );
  assert.equal(
    listed.files.some((row) => row.filename === "20260825162000_playlist_catalog_popular_index.sql"),
    false,
    "unapplied playlist popular index 162000 stamp must leave the active migrations directory",
  );
  assert.ok(
    listed.files.some(
      (row) => row.filename === "20260825163000_playlist_catalog_foundation.sql",
    ),
  );
  assert.ok(
    listed.files.some((row) => row.filename === "20260825164000_playlist_topics.sql"),
  );
  assert.ok(
    listed.files.some(
      (row) => row.filename === "20260825165000_playlist_catalog_popular_index.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename === "20260825166000_editorial_playlist_listed_at_backfill.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) => row.filename === "20260826120000_topics_spirituality.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) => row.filename === "20260827120000_course_content_foundation.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20260828120000_seed_25_meditation_solutions_practice.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20260829120000_seed_25_meditation_solutions_gallery.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) => row.filename === "20260829130000_author_contacts.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20260830120000_personal_timer_promotion_copy.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20260831120000_personal_start_sale_price_snapshot.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20260901120000_analytics_link_signup_idempotent.sql",
    ),
  );
  assert.equal(
    listed.files.some(
      (row) =>
        row.filename ===
        "20260830120100_practice_catalog_visibility_modes.sql",
    ),
    false,
    "unapplied visibility modes 120100 stamp must leave the active migrations directory",
  );
  assert.equal(
    listed.files.some(
      (row) =>
        row.filename === "20260830120200_create_practice_order_visibility.sql",
    ),
    false,
    "unapplied order visibility 120200 stamp must leave the active migrations directory",
  );
  assert.equal(
    listed.files.some(
      (row) =>
        row.filename ===
        "20260830120300_public_playlist_selected_visibility.sql",
    ),
    false,
    "unapplied playlist selected visibility 120300 stamp must leave the active migrations directory",
  );
  assert.equal(
    listed.files.some(
      (row) =>
        row.filename ===
        "20260830120400_fix_visibility_allowlist_author_policy.sql",
    ),
    false,
    "unapplied allowlist author policy 120400 stamp must leave the active migrations directory",
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20260901120100_practice_catalog_visibility_modes.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename === "20260901120200_create_practice_order_visibility.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20260901120300_public_playlist_selected_visibility.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20260901120400_fix_visibility_allowlist_author_policy.sql",
    ),
  );
  assert.equal(
    listed.files.some(
      (row) => row.filename === "20260901130000_author_support_mode.sql",
    ),
    false,
    "unapplied author_support_mode 130000 stamp must leave the active migrations directory",
  );
  assert.ok(
    listed.files.some(
      (row) => row.filename === "20260902120200_author_support_mode.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename === "20260902120000_course_moderation_readiness.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename === "20260902120100_analytics_heavy_rpc_idempotent.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20260903120000_search_practice_visibility_users.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename === "20260905120000_author_onboarding_ui_state.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20260907120000_commercial_onboarding_legacy_complete.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename === "20260920120000_practice_listen_stats.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) => row.filename === "20260921120000_practice_ratings.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) => row.filename === "20260922120000_admin_ratings_analytics.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename === "20260923120000_studio_render_job_lease_heartbeat.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename === "20260923120100_course_access_levels_foundation.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20260924120000_course_access_levels_moderation_readiness.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename === "20260925120000_course_upgrade_order_kind.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename === "20260925120100_create_course_upgrade_order.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename === "20260925120200_fulfill_tochka_course_upgrade.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20260925120300_create_course_upgrade_order_idempotency.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename === "20260925120400_course_upgrade_canonical_sale.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20260925120500_course_upgrade_canonical_sales_projection.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20260925120600_course_upgrade_canonical_sales_amount_match.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename === "20260926120000_practice_access_links.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20260927120000_practice_access_link_permanent_entitlement.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename === "20260928120000_studio_longform_asset_limits.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20260929120000_preserve_catalog_visibility_on_unpublish.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename === "20260930120000_practice_audio_bucket_300mib.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20261001120000_course_upgrade_entitled_unpublished.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20261002120000_studio_duplicate_project_upload_state_ready.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename === "20261003120000_studio_music_entitlements.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename === "20261003120100_studio_music_license_orders.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20261003120200_create_practice_order_pending_kind.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20261003120300_create_course_upgrade_order_pending_kind.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20261003120400_fulfill_tochka_studio_music_license.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename === "20261003120500_studio_music_canonical_sales.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20261003120600_studio_music_entitlement_order_revoke.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20261003120700_studio_music_independent_pricing.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename === "20261004120000_studio_catalog_project_assets.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename === "20261004120100_studio_catalog_attach_asset_id.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename === "20261004120200_studio_catalog_render_principal.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20261005120000_create_course_upgrade_order_base_price_snapshot.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20261006140000_studio_music_legal_foundation_v1_2.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename ===
        "20261008120000_author_project_capacity_purchase.sql",
    ),
  );
  assert.ok(
    listed.files.some(
      (row) =>
        row.filename === "20261217120000_music_analyzer_runs_v01.sql",
    ),
    "music analyzer runs migration must stay in the active migrations directory",
  );
}

function testUnappliedOlderStampStillHoles() {
  const plan = planDatabaseMigrations({
    localVersions: [
      "20260823120000",
      "20260823140000",
      "20260823183000",
      "20260823190000",
    ],
    remoteVersions: ["20260823120000", "20260823183000"],
  });
  assert.equal(plan.action, "abort");
  assert.equal(plan.code, "database_migration_history_drift");
  assert.equal(plan.pending.some((version) => version < "20260823183000"), true);
}

function testProductionLikePendingAfterQuickOffersRestamp() {
  const listed = listLocalMigrationFiles(
    join(dirname(fileURLToPath(import.meta.url)), "../supabase/migrations"),
  );
  const maxRemote = "20260823183000";
  const remoteVersions = listed.versions.filter((version) => version <= maxRemote);
  const plan = planDatabaseMigrations({
    localVersions: listed.versions,
    remoteVersions,
  });
  const hasHole = plan.pending.some((version) => version < maxRemote);
  assert.equal(hasHole, false, `unexpected hole in pending=${JSON.stringify(plan.pending)}`);
  assert.equal(plan.action, "apply");
  assert.equal(plan.code, "apply");
  assert.deepEqual(plan.pending, [
    "20260823190000",
    "20260823191000",
    "20260823200000",
    "20260825120000",
    "20260825133000",
    "20260825150000",
    "20260825163000",
    "20260825164000",
    "20260825165000",
    "20260825166000",
    "20260826120000",
    "20260826180000",
    "20260827120000",
    "20260828120000",
    "20260829120000",
    "20260829130000",
    "20260830120000",
    "20260831120000",
    "20260901120000",
    "20260901120100",
    "20260901120200",
    "20260901120300",
    "20260901120400",
    "20260902120000",
    "20260902120100",
    "20260902120200",
    "20260903120000",
    "20260904120000",
    "20260905120000",
    "20260905120100",
    "20260906120000",
    "20260907120000",
    "20260908120000",
    "20260909090000",
    "20260910120000",
    "20260910130000",
    "20260911120000",
    "20260911130000",
    "20260911140000",
    "20260912120000",
    "20260913120000",
    "20260914120000",
    "20260914130000",
    "20260915120000",
    "20260915130000",
    "20260916120000",
    "20260917120000",
    "20260918120000",
    "20260919120000",
    "20260920120000",
    "20260921120000",
    "20260922120000",
    "20260923120000",
    "20260923120100",
    "20260924120000",
    "20260925120000",
    "20260925120100",
    "20260925120200",
    "20260925120300",
    "20260925120400",
    "20260925120500",
    "20260925120600",
    "20260926120000",
    "20260927120000",
    "20260928120000",
    "20260929120000",
    "20260930120000",
    "20261001120000",
    "20261002120000",
    "20261003120000",
    "20261003120100",
    "20261003120200",
    "20261003120300",
    "20261003120400",
    "20261003120500",
    "20261003120600",
    "20261003120700",
    "20261004120000",
    "20261004120100",
    "20261004120200",
    "20261005120000",
    "20261005121000",
    "20261006120000",
    "20261006120100",
    "20261006120200",
    "20261006120300",
    "20261006120400",
    "20261006130000",
    "20261006130100",
    "20261006140000",
    "20261006140100",
    "20261007120000",
    "20261007120100",
    "20261007130000",
    "20261007140000",
    "20261007140100",
    "20261007150000",
    "20261007160000",
    "20261007170000",
    "20261007180000",
    "20261007190000",
    "20261008120000",
    "20261008120100",
    "20261008120200",
    "20261009120000",
    "20261009120100",
    "20261009120200",
    "20261009120300",
    "20261009120400",
    "20261009120500",
    "20261019120000", "20261019120100", "20261020120000", "20261021120000", "20261022120000", "20261023120000", "20261024120000", "20261025120000", "20261026120000", "20261026120100", "20261027120000", "20261027120100", "20261028120000", "20261029120000", "20261030120000", "20261031120000", "20261031120200", "20261101120000", "20261102120000", "20261103120000", "20261103120100", "20261103120200", "20261104120000", "20261125120000", "20261126120000", "20261126130000", "20261127120000", "20261128120000", "20261128120100", "20261128120200", "20261128120300", "20261129120000", "20261130120000", "20261201120000", "20261202120000", "20261203120000", "20261203120100", "20261204120000", "20261205120000", "20261206120100", "20261206120200", "20261207120000", "20261208120000", "20261209120000", "20261210120000", "20261211120000", "20261212120000", "20261213120000", "20261214120000", "20261215120000", "20261216120000", "20261216121000", "20261217120000", "20261217120100", "20261217120200", "20261218120000", "20261218121000", "20261219120000", "20261219121000", "20261220120000", "20261220121000", "20261220122000", "20261220123000", "20261220124000", "20261220125000", "20261220130000", "20261220131000", "20261220140000", "20261221120000", "20261222120000", "20261223120000", "20261224120000", "20261225120000", "20261226120000", "20261227120000", "20261228120000", "20261231120000", "20261231130000", "20261231140000", "20261231150000", "20261231160000", "20270101120000", "20270102120000", "20270103120000", "20270104120000", "20270105120000", "20270107120000", "20270107190000", "20270108120000", "20270109120000", "20270110120000", "20270111120000", "20270112120000", "20270117120000", "20270118120000", "20270119120000", "20270120120000", "20270121120000", "20270122120000", "20270122130000", "20270123120000", "20270124130000", "20270124140000", "20270124150000", "20270125120000", "20270126120000", "20270127120000", "20270128120000", "20270129120000", "20270130120000", "20270131120000", "20270201120000",
    "20270202120000",
    "20270203120000",
    "20270204120000",
    "20270205120000",
    "20270205130000",
    "20270206120000",
    "20270207120000",
    "20270207130000",
    "20270208120000",
    "20270208130000", "20270209120000", "20270210170000", "20270210180000", "20270211120000", "20270212120000", "20270213120000", "20270214120000", "20270215120000", "20270216120000", "20270217120000", "20270218120000", "20270219120000", "20270220120000", "20270221120000", "20270222120000", "20270223120000", "20270224120000", "20270225120000", "20270226120000", "20270226130000", "20270226140000", "20270227120000", "20270228120000", "20270229120000", "20270301120000", "20270302120000", "20270303120000", "20270304120000", "20270305120000", "20270306120000", "20270307120000", "20270308120000", "20270309120000", "20270310120000", "20270310120100", "20270311120000", "20270312120000", "20270313120000", "20270314120000", "20270315120000", "20270316120000", "20270317120000", "20270330120000", "20270331120000", "20270401120000", "20270402120000", "20270403120000", "20270404120000", "20270404120100", "20270405120000", "20270406120000", "20270407120000", "20270408120000", "20270409120000", "20270410120000", "20270410120100",
    "20270411120000",
    "20271126120000",
    "20271126130000",
    "20271126140000",
    "20271204120000", "20271229120000", "20271229140000",
  ]);
  assert.equal(plan.database_migrations_pending, 295);
}

function testProductionLikePendingAfterPlaylistRestamp() {
  const listed = listLocalMigrationFiles(
    join(dirname(fileURLToPath(import.meta.url)), "../supabase/migrations"),
  );
  const maxRemote = "20260825162000";
  const remoteVersions = listed.versions.filter((version) => version <= maxRemote);
  const plan = planDatabaseMigrations({
    localVersions: listed.versions,
    remoteVersions,
  });
  const hasHole = plan.pending.some((version) => version < maxRemote);
  assert.equal(hasHole, false, `unexpected hole in pending=${JSON.stringify(plan.pending)}`);
  assert.equal(plan.action, "apply");
  assert.equal(plan.code, "apply");
  assert.deepEqual(plan.pending, [
    "20260825163000",
    "20260825164000",
    "20260825165000",
    "20260825166000",
    "20260826120000",
    "20260826180000",
    "20260827120000",
    "20260828120000",
    "20260829120000",
    "20260829130000",
    "20260830120000",
    "20260831120000",
    "20260901120000",
    "20260901120100",
    "20260901120200",
    "20260901120300",
    "20260901120400",
    "20260902120000",
    "20260902120100",
    "20260902120200",
    "20260903120000",
    "20260904120000",
    "20260905120000",
    "20260905120100",
    "20260906120000",
    "20260907120000",
    "20260908120000",
    "20260909090000",
    "20260910120000",
    "20260910130000",
    "20260911120000",
    "20260911130000",
    "20260911140000",
    "20260912120000",
    "20260913120000",
    "20260914120000",
    "20260914130000",
    "20260915120000",
    "20260915130000",
    "20260916120000",
    "20260917120000",
    "20260918120000",
    "20260919120000",
    "20260920120000",
    "20260921120000",
    "20260922120000",
    "20260923120000",
    "20260923120100",
    "20260924120000",
    "20260925120000",
    "20260925120100",
    "20260925120200",
    "20260925120300",
    "20260925120400",
    "20260925120500",
    "20260925120600",
    "20260926120000",
    "20260927120000",
    "20260928120000",
    "20260929120000",
    "20260930120000",
    "20261001120000",
    "20261002120000",
    "20261003120000",
    "20261003120100",
    "20261003120200",
    "20261003120300",
    "20261003120400",
    "20261003120500",
    "20261003120600",
    "20261003120700",
    "20261004120000",
    "20261004120100",
    "20261004120200",
    "20261005120000",
    "20261005121000",
    "20261006120000",
    "20261006120100",
    "20261006120200",
    "20261006120300",
    "20261006120400",
    "20261006130000",
    "20261006130100",
    "20261006140000",
    "20261006140100",
    "20261007120000",
    "20261007120100",
    "20261007130000",
    "20261007140000",
    "20261007140100",
    "20261007150000",
    "20261007160000",
    "20261007170000",
    "20261007180000",
    "20261007190000",
    "20261008120000",
    "20261008120100",
    "20261008120200",
    "20261009120000",
    "20261009120100",
    "20261009120200",
    "20261009120300",
    "20261009120400",
    "20261009120500",
    "20261019120000", "20261019120100", "20261020120000", "20261021120000", "20261022120000", "20261023120000", "20261024120000", "20261025120000", "20261026120000", "20261026120100", "20261027120000", "20261027120100", "20261028120000", "20261029120000", "20261030120000", "20261031120000", "20261031120200", "20261101120000", "20261102120000", "20261103120000", "20261103120100", "20261103120200", "20261104120000", "20261125120000", "20261126120000", "20261126130000", "20261127120000", "20261128120000", "20261128120100", "20261128120200", "20261128120300", "20261129120000", "20261130120000", "20261201120000", "20261202120000", "20261203120000", "20261203120100", "20261204120000", "20261205120000", "20261206120100", "20261206120200", "20261207120000", "20261208120000", "20261209120000", "20261210120000", "20261211120000", "20261212120000", "20261213120000", "20261214120000", "20261215120000", "20261216120000", "20261216121000", "20261217120000", "20261217120100", "20261217120200", "20261218120000", "20261218121000", "20261219120000", "20261219121000", "20261220120000", "20261220121000", "20261220122000", "20261220123000", "20261220124000", "20261220125000", "20261220130000", "20261220131000", "20261220140000", "20261221120000", "20261222120000", "20261223120000", "20261224120000", "20261225120000", "20261226120000", "20261227120000", "20261228120000", "20261231120000", "20261231130000", "20261231140000", "20261231150000", "20261231160000", "20270101120000", "20270102120000", "20270103120000", "20270104120000", "20270105120000", "20270107120000", "20270107190000", "20270108120000", "20270109120000", "20270110120000", "20270111120000", "20270112120000", "20270117120000", "20270118120000", "20270119120000", "20270120120000", "20270121120000", "20270122120000", "20270122130000", "20270123120000", "20270124130000", "20270124140000", "20270124150000", "20270125120000", "20270126120000", "20270127120000", "20270128120000", "20270129120000", "20270130120000", "20270131120000", "20270201120000",
    "20270202120000",
    "20270203120000",
    "20270204120000",
    "20270205120000",
    "20270205130000",
    "20270206120000",
    "20270207120000",
    "20270207130000",
    "20270208120000",
    "20270208130000", "20270209120000", "20270210170000", "20270210180000", "20270211120000", "20270212120000", "20270213120000", "20270214120000", "20270215120000", "20270216120000", "20270217120000", "20270218120000", "20270219120000", "20270220120000", "20270221120000", "20270222120000", "20270223120000", "20270224120000", "20270225120000", "20270226120000", "20270226130000", "20270226140000", "20270227120000", "20270228120000", "20270229120000", "20270301120000", "20270302120000", "20270303120000", "20270304120000", "20270305120000", "20270306120000", "20270307120000", "20270308120000", "20270309120000", "20270310120000", "20270310120100", "20270311120000", "20270312120000", "20270313120000", "20270314120000", "20270315120000", "20270316120000", "20270317120000", "20270330120000", "20270331120000", "20270401120000", "20270402120000", "20270403120000", "20270404120000", "20270404120100", "20270405120000", "20270406120000", "20270407120000", "20270408120000", "20270409120000", "20270410120000", "20270410120100",
    "20270411120000",
    "20271126120000",
    "20271126130000",
    "20271126140000",
    "20271204120000", "20271229120000", "20271229140000",
  ]);
  assert.equal(plan.database_migrations_pending, 289);
}

function testOrdinaryDeployAfterLatestMainHasNoHole() {
  const listed = listLocalMigrationFiles(
    join(dirname(fileURLToPath(import.meta.url)), "../supabase/migrations"),
  );
  const latestMain = "20260829120000";
  assert.ok(
    listed.versions.includes(latestMain),
    "latest origin/main migration stamp must still exist locally",
  );
  assert.ok(
    listed.files.some(
      (row) => row.filename === "20260829130000_author_contacts.sql",
    ),
    "author_contacts must be the ordinary next migration after latest main",
  );
  assert.equal(
    listed.versions.includes("20260827180000"),
    false,
    "old author_contacts stamp must not remain as a history hole",
  );
  const remoteVersions = listed.versions.filter((version) => version <= latestMain);
  assert.equal(remoteVersions.includes("20260829130000"), false);
  const plan = planDatabaseMigrations({
    localVersions: listed.versions,
    remoteVersions,
  });
  const hasHole = plan.pending.some((version) => version < latestMain);
  assert.equal(hasHole, false, `unexpected hole in pending=${JSON.stringify(plan.pending)}`);
  assert.equal(plan.action, "apply");
  assert.equal(plan.code, "apply");
  assert.deepEqual(plan.pending, [
    "20260829130000",
    "20260830120000",
    "20260831120000",
    "20260901120000",
    "20260901120100",
    "20260901120200",
    "20260901120300",
    "20260901120400",
    "20260902120000",
    "20260902120100",
    "20260902120200",
    "20260903120000",
    "20260904120000",
    "20260905120000",
    "20260905120100",
    "20260906120000",
    "20260907120000",
    "20260908120000",
    "20260909090000",
    "20260910120000",
    "20260910130000",
    "20260911120000",
    "20260911130000",
    "20260911140000",
    "20260912120000",
    "20260913120000",
    "20260914120000",
    "20260914130000",
    "20260915120000",
    "20260915130000",
    "20260916120000",
    "20260917120000",
    "20260918120000",
    "20260919120000",
    "20260920120000",
    "20260921120000",
    "20260922120000",
    "20260923120000",
    "20260923120100",
    "20260924120000",
    "20260925120000",
    "20260925120100",
    "20260925120200",
    "20260925120300",
    "20260925120400",
    "20260925120500",
    "20260925120600",
    "20260926120000",
    "20260927120000",
    "20260928120000",
    "20260929120000",
    "20260930120000",
    "20261001120000",
    "20261002120000",
    "20261003120000",
    "20261003120100",
    "20261003120200",
    "20261003120300",
    "20261003120400",
    "20261003120500",
    "20261003120600",
    "20261003120700",
    "20261004120000",
    "20261004120100",
    "20261004120200",
    "20261005120000",
    "20261005121000",
    "20261006120000",
    "20261006120100",
    "20261006120200",
    "20261006120300",
    "20261006120400",
    "20261006130000",
    "20261006130100",
    "20261006140000",
    "20261006140100",
    "20261007120000",
    "20261007120100",
    "20261007130000",
    "20261007140000",
    "20261007140100",
    "20261007150000",
    "20261007160000",
    "20261007170000",
    "20261007180000",
    "20261007190000",
    "20261008120000",
    "20261008120100",
    "20261008120200",
    "20261009120000",
    "20261009120100",
    "20261009120200",
    "20261009120300",
    "20261009120400",
    "20261009120500",
    "20261019120000", "20261019120100", "20261020120000", "20261021120000", "20261022120000", "20261023120000", "20261024120000", "20261025120000", "20261026120000", "20261026120100", "20261027120000", "20261027120100", "20261028120000", "20261029120000", "20261030120000", "20261031120000", "20261031120200", "20261101120000", "20261102120000", "20261103120000", "20261103120100", "20261103120200", "20261104120000", "20261125120000", "20261126120000", "20261126130000", "20261127120000", "20261128120000", "20261128120100", "20261128120200", "20261128120300", "20261129120000", "20261130120000", "20261201120000", "20261202120000", "20261203120000", "20261203120100", "20261204120000", "20261205120000", "20261206120100", "20261206120200", "20261207120000", "20261208120000", "20261209120000", "20261210120000", "20261211120000", "20261212120000", "20261213120000", "20261214120000", "20261215120000", "20261216120000", "20261216121000", "20261217120000", "20261217120100", "20261217120200", "20261218120000", "20261218121000", "20261219120000", "20261219121000", "20261220120000", "20261220121000", "20261220122000", "20261220123000", "20261220124000", "20261220125000", "20261220130000", "20261220131000", "20261220140000", "20261221120000", "20261222120000", "20261223120000", "20261224120000", "20261225120000", "20261226120000", "20261227120000", "20261228120000", "20261231120000", "20261231130000", "20261231140000", "20261231150000", "20261231160000", "20270101120000", "20270102120000", "20270103120000", "20270104120000", "20270105120000", "20270107120000", "20270107190000", "20270108120000", "20270109120000", "20270110120000", "20270111120000", "20270112120000", "20270117120000", "20270118120000", "20270119120000", "20270120120000", "20270121120000", "20270122120000", "20270122130000", "20270123120000", "20270124130000", "20270124140000", "20270124150000", "20270125120000", "20270126120000", "20270127120000", "20270128120000", "20270129120000", "20270130120000", "20270131120000", "20270201120000",
    "20270202120000",
    "20270203120000",
    "20270204120000",
    "20270205120000",
    "20270205130000",
    "20270206120000",
    "20270207120000",
    "20270207130000",
    "20270208120000",
    "20270208130000", "20270209120000", "20270210170000", "20270210180000", "20270211120000", "20270212120000", "20270213120000", "20270214120000", "20270215120000", "20270216120000", "20270217120000", "20270218120000", "20270219120000", "20270220120000", "20270221120000", "20270222120000", "20270223120000", "20270224120000", "20270225120000", "20270226120000", "20270226130000", "20270226140000", "20270227120000", "20270228120000", "20270229120000", "20270301120000", "20270302120000", "20270303120000", "20270304120000", "20270305120000", "20270306120000", "20270307120000", "20270308120000", "20270309120000", "20270310120000", "20270310120100", "20270311120000", "20270312120000", "20270313120000", "20270314120000", "20270315120000", "20270316120000", "20270317120000", "20270330120000", "20270331120000", "20270401120000", "20270402120000", "20270403120000", "20270404120000", "20270404120100", "20270405120000", "20270406120000", "20270407120000", "20270408120000", "20270409120000", "20270410120000", "20270410120100",
    "20270411120000",
    "20271126120000",
    "20271126130000",
    "20271126140000",
    "20271204120000", "20271229120000", "20271229140000",
  ]);
  assert.equal(plan.database_migrations_pending, 280);
}

function testReissuedVisibilityAfterProductionMaxHasNoHole() {
  const maxRemote = "20260831120000";
  const newVisibility = [
    "20260901120100",
    "20260901120200",
    "20260901120300",
    "20260901120400",
  ];
  const oldHoles = [
    "20260830120100",
    "20260830120200",
    "20260830120300",
    "20260830120400",
  ];
  const fixturePlan = planDatabaseMigrations({
    localVersions: [maxRemote, ...newVisibility],
    remoteVersions: [maxRemote],
  });
  assert.equal(fixturePlan.action, "apply");
  assert.deepEqual(fixturePlan.pending, newVisibility);
  assert.notEqual(fixturePlan.code, "database_migration_history_drift");
  assert.equal(fixturePlan.code, "apply");
  assert.equal(fixturePlan.pending.some((version) => version < maxRemote), false);
  assert.equal(
    oldHoles.some((version) => fixturePlan.pending.includes(version)),
    false,
  );

  const listed = listLocalMigrationFiles(
    join(dirname(fileURLToPath(import.meta.url)), "../supabase/migrations"),
  );
  for (const hole of oldHoles) {
    assert.equal(
      listed.versions.includes(hole),
      false,
      `old hole version must leave the local set: ${hole}`,
    );
  }
  for (const version of newVisibility) {
    assert.ok(
      listed.versions.includes(version),
      `reissued visibility version must exist locally: ${version}`,
    );
  }
  assert.equal(listed.versions.includes("20260901130000"), false);
  assert.ok(listed.versions.includes("20260902120200"));
  assert.ok(listed.versions.includes("20260902120000"));
  const remoteVersions = listed.versions.filter((version) => version <= maxRemote);
  assert.equal(remoteVersions.includes("20260830120100"), false);
  assert.equal(remoteVersions.includes("20260830120200"), false);
  assert.equal(remoteVersions.includes("20260830120300"), false);
  assert.equal(remoteVersions.includes("20260830120400"), false);
  const livePlan = planDatabaseMigrations({
    localVersions: listed.versions,
    remoteVersions,
  });
  assert.equal(livePlan.action, "apply");
  assert.notEqual(livePlan.code, "database_migration_history_drift");
  assert.equal(livePlan.code, "apply");
  assert.equal(livePlan.pending.some((version) => version < maxRemote), false);
  assert.ok(livePlan.pending.every((version) => version > maxRemote));
  for (const version of newVisibility) {
    assert.ok(livePlan.pending.includes(version));
  }
  for (const hole of oldHoles) {
    assert.equal(livePlan.pending.includes(hole), false);
  }
  const lastVisibility = "20260901120400";
  const supportStamp = "20260902120200";
  const courseStamp = "20260902120000";
  const searchStamp = "20260903120000";
  assert.ok(livePlan.pending.includes(supportStamp));
  assert.ok(livePlan.pending.includes(courseStamp));
  assert.ok(listed.versions.includes(searchStamp));
  assert.ok(livePlan.pending.includes(searchStamp));
  assert.ok(
    livePlan.pending.indexOf(supportStamp) > livePlan.pending.indexOf(lastVisibility),
    "support-mode stamp must follow restamped visibility migrations",
  );
  assert.ok(
    livePlan.pending.indexOf(courseStamp) > livePlan.pending.indexOf(lastVisibility),
    "course readiness stamp must follow last visibility",
  );
  assert.ok(
    livePlan.pending.indexOf(supportStamp) > livePlan.pending.indexOf("20260902120100"),
    "support-mode stamp must follow analytics RPC protection",
  );
  assert.ok(listed.versions.includes("20260902120100"));
  assert.ok(livePlan.pending.includes("20260902120100"));
  assert.ok(
    livePlan.pending.indexOf("20260902120100") > livePlan.pending.indexOf(courseStamp),
    "analytics RPC protection stamp must follow course readiness",
  );
  assert.ok(
    livePlan.pending.indexOf(searchStamp) > livePlan.pending.indexOf("20260902120100"),
    "visibility user search stamp must follow analytics RPC protection",
  );
  const productionMax = "20260902120000";
  const productionRemote = listed.versions.filter((version) => version <= productionMax);
  const productionPlan = planDatabaseMigrations({
    localVersions: listed.versions,
    remoteVersions: productionRemote,
  });
  assert.equal(productionPlan.pending.includes("20260901130000"), false);
  assert.ok(productionPlan.pending.includes(supportStamp));
  assert.ok(productionPlan.pending.every((version) => version > productionMax));
  assert.equal(productionPlan.action, "apply");
  assert.notEqual(productionPlan.code, "database_migration_history_drift");
}

function testPostWavProductionPendingMigrationsApply() {
  const listed = listLocalMigrationFiles(
    join(dirname(fileURLToPath(import.meta.url)), "../supabase/migrations"),
  );
  const productionMax = "20261007120000";
  const pendingVersions = ["20261007120100", "20261007130000", "20261007140000", "20261007140100", "20261007150000", "20261007160000", "20261007170000", "20261007180000",
    "20261007190000", "20261008120000", "20261008120100", "20261008120200", "20261009120000", "20261009120100", "20261009120200", "20261009120300", "20261009120400",
    "20261009120500", "20261019120000", "20261019120100", "20261020120000", "20261021120000", "20261022120000", "20261023120000", "20261024120000", "20261025120000", "20261026120000", "20261026120100", "20261027120000", "20261027120100", "20261028120000", "20261029120000", "20261030120000", "20261031120000", "20261031120200", "20261101120000", "20261102120000", "20261103120000", "20261103120100", "20261103120200", "20261104120000", "20261125120000", "20261126120000", "20261126130000", "20261127120000", "20261128120000", "20261128120100", "20261128120200", "20261128120300", "20261129120000", "20261130120000", "20261201120000", "20261202120000", "20261203120000", "20261203120100", "20261204120000", "20261205120000", "20261206120100", "20261206120200", "20261207120000", "20261208120000", "20261209120000", "20261210120000", "20261211120000", "20261212120000", "20261213120000", "20261214120000", "20261215120000", "20261216120000", "20261216121000", "20261217120000", "20261217120100", "20261217120200", "20261218120000", "20261218121000", "20261219120000", "20261219121000", "20261220120000", "20261220121000", "20261220122000", "20261220123000", "20261220124000", "20261220125000", "20261220130000", "20261220131000", "20261220140000", "20261221120000", "20261222120000", "20261223120000", "20261224120000", "20261225120000", "20261226120000", "20261227120000", "20261228120000", "20261231120000", "20261231130000", "20261231140000", "20261231150000", "20261231160000", "20270101120000", "20270102120000", "20270103120000", "20270104120000", "20270105120000", "20270107120000", "20270107190000", "20270108120000", "20270109120000", "20270110120000", "20270111120000", "20270112120000", "20270117120000", "20270118120000", "20270119120000", "20270120120000", "20270121120000", "20270122120000", "20270122130000", "20270123120000", "20270124130000", "20270124140000", "20270124150000", "20270125120000", "20270126120000", "20270127120000", "20270128120000", "20270129120000", "20270130120000", "20270131120000", "20270201120000", "20270202120000", "20270203120000", "20270204120000", "20270205120000", "20270205130000", "20270206120000", "20270207120000", "20270207130000", "20270208120000", "20270208130000", "20270209120000", "20270210170000", "20270210180000", "20270211120000", "20270212120000", "20270213120000", "20270214120000", "20270215120000", "20270216120000", "20270217120000", "20270218120000", "20270219120000", "20270220120000", "20270221120000", "20270222120000", "20270223120000", "20270224120000", "20270225120000", "20270226120000", "20270226130000", "20270226140000", "20270227120000", "20270228120000", "20270229120000", "20270301120000", "20270302120000", "20270303120000", "20270304120000", "20270305120000", "20270306120000", "20270307120000", "20270308120000", "20270309120000", "20270310120000", "20270310120100", "20270311120000", "20270312120000", "20270313120000", "20270314120000", "20270315120000", "20270316120000", "20270317120000", "20270330120000", "20270331120000", "20270401120000", "20270402120000", "20270403120000", "20270404120000", "20270404120100", "20270405120000", "20270406120000", "20270407120000", "20270408120000", "20270409120000", "20270410120000", "20270410120100", "20270411120000", "20271126120000", "20271126130000", "20271126140000", "20271204120000", "20271229120000", "20271229140000"];

  assert.ok(listed.versions.includes(productionMax));
  assert.equal(listed.versions.includes("20261006140200"), false);
  assert.equal(listed.versions.includes("20261006150000"), false);
  assert.equal(listed.versions.includes("20261007120200"), false);
  assert.ok(listed.versions.includes("20261007150000"));
  assert.ok(listed.versions.includes("20261007160000"));
  assert.ok(listed.versions.includes("20261007170000"));
  assert.ok(listed.versions.includes("20261007180000"));
  assert.ok(listed.versions.includes("20261007190000"));
  assert.ok(listed.versions.includes("20261008120000"));
  assert.ok(listed.versions.includes("20261008120100"));
  assert.ok(listed.versions.includes("20261008120200"));
  assert.ok(listed.versions.includes("20261009120000"));
  assert.ok(listed.versions.includes("20261009120100"));

  const plan = planDatabaseMigrations({
    localVersions: listed.versions,
    remoteVersions: listed.versions.filter((version) => version <= productionMax),
  });

  assert.deepEqual(plan.pending, pendingVersions);
  assert.equal(plan.database_migrations_pending, 203);
  assert.ok(plan.pending.every((version) => version > productionMax));
  assert.equal(plan.action, "apply");
  assert.equal(plan.code, "apply");
}

function testCurrentProductionAfterTopicsStudioRepair() {
  const listed = listLocalMigrationFiles(
    join(dirname(fileURLToPath(import.meta.url)), "../supabase/migrations"),
  );
  const productionMax = "20261007130000";
  const plan = planDatabaseMigrations({
    localVersions: listed.versions,
    remoteVersions: listed.versions.filter((version) => version <= productionMax),
  });
  assert.deepEqual(plan.pending, ["20261007140000", "20261007140100", "20261007150000", "20261007160000", "20261007170000", "20261007180000",
    "20261007190000", "20261008120000", "20261008120100", "20261008120200", "20261009120000", "20261009120100", "20261009120200", "20261009120300", "20261009120400",
    "20261009120500", "20261019120000", "20261019120100", "20261020120000", "20261021120000", "20261022120000", "20261023120000", "20261024120000", "20261025120000", "20261026120000", "20261026120100", "20261027120000", "20261027120100", "20261028120000", "20261029120000", "20261030120000", "20261031120000", "20261031120200", "20261101120000", "20261102120000", "20261103120000", "20261103120100", "20261103120200", "20261104120000", "20261125120000", "20261126120000", "20261126130000", "20261127120000", "20261128120000", "20261128120100", "20261128120200", "20261128120300", "20261129120000", "20261130120000", "20261201120000", "20261202120000", "20261203120000", "20261203120100", "20261204120000", "20261205120000", "20261206120100", "20261206120200", "20261207120000", "20261208120000", "20261209120000", "20261210120000", "20261211120000", "20261212120000", "20261213120000", "20261214120000", "20261215120000", "20261216120000", "20261216121000", "20261217120000", "20261217120100", "20261217120200", "20261218120000", "20261218121000", "20261219120000", "20261219121000", "20261220120000", "20261220121000", "20261220122000", "20261220123000", "20261220124000", "20261220125000", "20261220130000", "20261220131000", "20261220140000", "20261221120000", "20261222120000", "20261223120000", "20261224120000", "20261225120000", "20261226120000", "20261227120000", "20261228120000", "20261231120000", "20261231130000", "20261231140000", "20261231150000", "20261231160000", "20270101120000", "20270102120000", "20270103120000", "20270104120000", "20270105120000", "20270107120000", "20270107190000", "20270108120000", "20270109120000", "20270110120000", "20270111120000", "20270112120000", "20270117120000", "20270118120000", "20270119120000", "20270120120000", "20270121120000", "20270122120000", "20270122130000", "20270123120000", "20270124130000", "20270124140000", "20270124150000", "20270125120000", "20270126120000", "20270127120000", "20270128120000", "20270129120000", "20270130120000", "20270131120000", "20270201120000", "20270202120000", "20270203120000", "20270204120000", "20270205120000", "20270205130000", "20270206120000", "20270207120000", "20270207130000", "20270208120000", "20270208130000", "20270209120000", "20270210170000", "20270210180000", "20270211120000", "20270212120000", "20270213120000", "20270214120000", "20270215120000", "20270216120000", "20270217120000", "20270218120000", "20270219120000", "20270220120000", "20270221120000", "20270222120000", "20270223120000", "20270224120000", "20270225120000", "20270226120000", "20270226130000", "20270226140000", "20270227120000", "20270228120000", "20270229120000", "20270301120000", "20270302120000", "20270303120000", "20270304120000", "20270305120000", "20270306120000", "20270307120000", "20270308120000", "20270309120000", "20270310120000", "20270310120100", "20270311120000", "20270312120000", "20270313120000", "20270314120000", "20270315120000", "20270316120000", "20270317120000", "20270330120000", "20270331120000", "20270401120000", "20270402120000", "20270403120000", "20270404120000", "20270404120100", "20270405120000", "20270406120000", "20270407120000", "20270408120000", "20270409120000", "20270410120000", "20270410120100", "20270411120000", "20271126120000", "20271126130000", "20271126140000", "20271204120000", "20271229120000", "20271229140000"]);
  assert.equal(plan.database_migrations_pending, 201);
  assert.equal(plan.action, "apply");
  assert.equal(plan.code, "apply");
}

function testCurrentProductionAfterSlice2() {
  const listed = listLocalMigrationFiles(
    join(dirname(fileURLToPath(import.meta.url)), "../supabase/migrations"),
  );
  const productionMax = "20261007140000";
  const plan = planDatabaseMigrations({
    localVersions: listed.versions,
    remoteVersions: listed.versions.filter((version) => version <= productionMax),
  });
  assert.deepEqual(plan.pending, ["20261007140100", "20261007150000", "20261007160000", "20261007170000", "20261007180000",
    "20261007190000", "20261008120000", "20261008120100", "20261008120200", "20261009120000", "20261009120100", "20261009120200", "20261009120300", "20261009120400",
    "20261009120500", "20261019120000", "20261019120100", "20261020120000", "20261021120000", "20261022120000", "20261023120000", "20261024120000", "20261025120000", "20261026120000", "20261026120100", "20261027120000", "20261027120100", "20261028120000", "20261029120000", "20261030120000", "20261031120000", "20261031120200", "20261101120000", "20261102120000", "20261103120000", "20261103120100", "20261103120200", "20261104120000", "20261125120000", "20261126120000", "20261126130000", "20261127120000", "20261128120000", "20261128120100", "20261128120200", "20261128120300", "20261129120000", "20261130120000", "20261201120000", "20261202120000", "20261203120000", "20261203120100", "20261204120000", "20261205120000", "20261206120100", "20261206120200", "20261207120000", "20261208120000", "20261209120000", "20261210120000", "20261211120000", "20261212120000", "20261213120000", "20261214120000", "20261215120000", "20261216120000", "20261216121000", "20261217120000", "20261217120100", "20261217120200", "20261218120000", "20261218121000", "20261219120000", "20261219121000", "20261220120000", "20261220121000", "20261220122000", "20261220123000", "20261220124000", "20261220125000", "20261220130000", "20261220131000", "20261220140000", "20261221120000", "20261222120000", "20261223120000", "20261224120000", "20261225120000", "20261226120000", "20261227120000", "20261228120000", "20261231120000", "20261231130000", "20261231140000", "20261231150000", "20261231160000", "20270101120000", "20270102120000", "20270103120000", "20270104120000", "20270105120000", "20270107120000", "20270107190000", "20270108120000", "20270109120000", "20270110120000", "20270111120000", "20270112120000", "20270117120000", "20270118120000", "20270119120000", "20270120120000", "20270121120000", "20270122120000", "20270122130000", "20270123120000", "20270124130000", "20270124140000", "20270124150000", "20270125120000", "20270126120000", "20270127120000", "20270128120000", "20270129120000", "20270130120000", "20270131120000", "20270201120000", "20270202120000", "20270203120000", "20270204120000", "20270205120000", "20270205130000", "20270206120000", "20270207120000", "20270207130000", "20270208120000", "20270208130000", "20270209120000", "20270210170000", "20270210180000", "20270211120000", "20270212120000", "20270213120000", "20270214120000", "20270215120000", "20270216120000", "20270217120000", "20270218120000", "20270219120000", "20270220120000", "20270221120000", "20270222120000", "20270223120000", "20270224120000", "20270225120000", "20270226120000", "20270226130000", "20270226140000", "20270227120000", "20270228120000", "20270229120000", "20270301120000", "20270302120000", "20270303120000", "20270304120000", "20270305120000", "20270306120000", "20270307120000", "20270308120000", "20270309120000", "20270310120000", "20270310120100", "20270311120000", "20270312120000", "20270313120000", "20270314120000", "20270315120000", "20270316120000", "20270317120000", "20270330120000", "20270331120000", "20270401120000", "20270402120000", "20270403120000", "20270404120000", "20270404120100", "20270405120000", "20270406120000", "20270407120000", "20270408120000", "20270409120000", "20270410120000", "20270410120100", "20270411120000", "20271126120000", "20271126130000", "20271126140000", "20271204120000", "20271229120000", "20271229140000"]);
  assert.equal(plan.database_migrations_pending, 200);
  assert.equal(plan.action, "apply");
  assert.equal(plan.code, "apply");
}

function testCurrentProductionAfterStudioFreeMusic() {
  const listed = listLocalMigrationFiles(
    join(dirname(fileURLToPath(import.meta.url)), "../supabase/migrations"),
  );
  const productionMax = "20261007140100";
  const plan = planDatabaseMigrations({
    localVersions: listed.versions,
    remoteVersions: listed.versions.filter((version) => version <= productionMax),
  });
  assert.deepEqual(plan.pending, ["20261007150000", "20261007160000", "20261007170000", "20261007180000",
    "20261007190000", "20261008120000", "20261008120100", "20261008120200", "20261009120000", "20261009120100", "20261009120200", "20261009120300", "20261009120400",
    "20261009120500", "20261019120000", "20261019120100", "20261020120000", "20261021120000", "20261022120000", "20261023120000", "20261024120000", "20261025120000", "20261026120000", "20261026120100", "20261027120000", "20261027120100", "20261028120000", "20261029120000", "20261030120000", "20261031120000", "20261031120200", "20261101120000", "20261102120000", "20261103120000", "20261103120100", "20261103120200", "20261104120000", "20261125120000", "20261126120000", "20261126130000", "20261127120000", "20261128120000", "20261128120100", "20261128120200", "20261128120300", "20261129120000", "20261130120000", "20261201120000", "20261202120000", "20261203120000", "20261203120100", "20261204120000", "20261205120000", "20261206120100", "20261206120200", "20261207120000", "20261208120000", "20261209120000", "20261210120000", "20261211120000", "20261212120000", "20261213120000", "20261214120000", "20261215120000", "20261216120000", "20261216121000", "20261217120000", "20261217120100", "20261217120200", "20261218120000", "20261218121000", "20261219120000", "20261219121000", "20261220120000", "20261220121000", "20261220122000", "20261220123000", "20261220124000", "20261220125000", "20261220130000", "20261220131000", "20261220140000", "20261221120000", "20261222120000", "20261223120000", "20261224120000", "20261225120000", "20261226120000", "20261227120000", "20261228120000", "20261231120000", "20261231130000", "20261231140000", "20261231150000", "20261231160000", "20270101120000", "20270102120000", "20270103120000", "20270104120000", "20270105120000", "20270107120000", "20270107190000", "20270108120000", "20270109120000", "20270110120000", "20270111120000", "20270112120000", "20270117120000", "20270118120000", "20270119120000", "20270120120000", "20270121120000", "20270122120000", "20270122130000", "20270123120000", "20270124130000", "20270124140000", "20270124150000", "20270125120000", "20270126120000", "20270127120000", "20270128120000", "20270129120000", "20270130120000", "20270131120000", "20270201120000", "20270202120000", "20270203120000", "20270204120000", "20270205120000", "20270205130000", "20270206120000", "20270207120000", "20270207130000", "20270208120000", "20270208130000", "20270209120000", "20270210170000", "20270210180000", "20270211120000", "20270212120000", "20270213120000", "20270214120000", "20270215120000", "20270216120000", "20270217120000", "20270218120000", "20270219120000", "20270220120000", "20270221120000", "20270222120000", "20270223120000", "20270224120000", "20270225120000", "20270226120000", "20270226130000", "20270226140000", "20270227120000", "20270228120000", "20270229120000", "20270301120000", "20270302120000", "20270303120000", "20270304120000", "20270305120000", "20270306120000", "20270307120000", "20270308120000", "20270309120000", "20270310120000", "20270310120100", "20270311120000", "20270312120000", "20270313120000", "20270314120000", "20270315120000", "20270316120000", "20270317120000", "20270330120000", "20270331120000", "20270401120000", "20270402120000", "20270403120000", "20270404120000", "20270404120100", "20270405120000", "20270406120000", "20270407120000", "20270408120000", "20270409120000", "20270410120000", "20270410120100", "20270411120000", "20271126120000", "20271126130000", "20271126140000", "20271204120000", "20271229120000", "20271229140000"]);
  assert.equal(plan.database_migrations_pending, 199);
  assert.equal(plan.action, "apply");
  assert.equal(plan.code, "apply");
}

function testCurrentProductionAfterMusicDelivery() {
  const listed = listLocalMigrationFiles(
    join(dirname(fileURLToPath(import.meta.url)), "../supabase/migrations"),
  );
  const productionMax = "20261007150000";
  const plan = planDatabaseMigrations({
    localVersions: listed.versions,
    remoteVersions: listed.versions.filter((version) => version <= productionMax),
  });
  assert.deepEqual(plan.pending, ["20261007160000", "20261007170000", "20261007180000",
    "20261007190000", "20261008120000", "20261008120100", "20261008120200", "20261009120000", "20261009120100", "20261009120200", "20261009120300", "20261009120400",
    "20261009120500", "20261019120000", "20261019120100", "20261020120000", "20261021120000", "20261022120000", "20261023120000", "20261024120000", "20261025120000", "20261026120000", "20261026120100", "20261027120000", "20261027120100", "20261028120000", "20261029120000", "20261030120000", "20261031120000", "20261031120200", "20261101120000", "20261102120000", "20261103120000", "20261103120100", "20261103120200", "20261104120000", "20261125120000", "20261126120000", "20261126130000", "20261127120000", "20261128120000", "20261128120100", "20261128120200", "20261128120300", "20261129120000", "20261130120000", "20261201120000", "20261202120000", "20261203120000", "20261203120100", "20261204120000", "20261205120000", "20261206120100", "20261206120200", "20261207120000", "20261208120000", "20261209120000", "20261210120000", "20261211120000", "20261212120000", "20261213120000", "20261214120000", "20261215120000", "20261216120000", "20261216121000", "20261217120000", "20261217120100", "20261217120200", "20261218120000", "20261218121000", "20261219120000", "20261219121000", "20261220120000", "20261220121000", "20261220122000", "20261220123000", "20261220124000", "20261220125000", "20261220130000", "20261220131000", "20261220140000", "20261221120000", "20261222120000", "20261223120000", "20261224120000", "20261225120000", "20261226120000", "20261227120000", "20261228120000", "20261231120000", "20261231130000", "20261231140000", "20261231150000", "20261231160000", "20270101120000", "20270102120000", "20270103120000", "20270104120000", "20270105120000", "20270107120000", "20270107190000", "20270108120000", "20270109120000", "20270110120000", "20270111120000", "20270112120000", "20270117120000", "20270118120000", "20270119120000", "20270120120000", "20270121120000", "20270122120000", "20270122130000", "20270123120000", "20270124130000", "20270124140000", "20270124150000", "20270125120000", "20270126120000", "20270127120000", "20270128120000", "20270129120000", "20270130120000", "20270131120000", "20270201120000", "20270202120000", "20270203120000", "20270204120000", "20270205120000", "20270205130000", "20270206120000", "20270207120000", "20270207130000", "20270208120000", "20270208130000", "20270209120000", "20270210170000", "20270210180000", "20270211120000", "20270212120000", "20270213120000", "20270214120000", "20270215120000", "20270216120000", "20270217120000", "20270218120000", "20270219120000", "20270220120000", "20270221120000", "20270222120000", "20270223120000", "20270224120000", "20270225120000", "20270226120000", "20270226130000", "20270226140000", "20270227120000", "20270228120000", "20270229120000", "20270301120000", "20270302120000", "20270303120000", "20270304120000", "20270305120000", "20270306120000", "20270307120000", "20270308120000", "20270309120000", "20270310120000", "20270310120100", "20270311120000", "20270312120000", "20270313120000", "20270314120000", "20270315120000", "20270316120000", "20270317120000", "20270330120000", "20270331120000", "20270401120000", "20270402120000", "20270403120000", "20270404120000", "20270404120100", "20270405120000", "20270406120000", "20270407120000", "20270408120000", "20270409120000", "20270410120000", "20270410120100", "20270411120000", "20271126120000", "20271126130000", "20271126140000", "20271204120000", "20271229120000", "20271229140000"]);
  assert.equal(plan.database_migrations_pending, 198);
  assert.equal(plan.action, "apply");
  assert.equal(plan.code, "apply");
}

function testCurrentProductionAfterSeoQueryAnalysis() {
  const listed = listLocalMigrationFiles(
    join(dirname(fileURLToPath(import.meta.url)), "../supabase/migrations"),
  );
  const productionMax = "20261007160000";
  const plan = planDatabaseMigrations({
    localVersions: listed.versions,
    remoteVersions: listed.versions.filter((version) => version <= productionMax),
  });
  assert.deepEqual(plan.pending, ["20261007170000", "20261007180000",
    "20261007190000", "20261008120000", "20261008120100", "20261008120200", "20261009120000", "20261009120100", "20261009120200", "20261009120300", "20261009120400",
    "20261009120500", "20261019120000", "20261019120100", "20261020120000", "20261021120000", "20261022120000", "20261023120000", "20261024120000", "20261025120000", "20261026120000", "20261026120100", "20261027120000", "20261027120100", "20261028120000", "20261029120000", "20261030120000", "20261031120000", "20261031120200", "20261101120000", "20261102120000", "20261103120000", "20261103120100", "20261103120200", "20261104120000", "20261125120000", "20261126120000", "20261126130000", "20261127120000", "20261128120000", "20261128120100", "20261128120200", "20261128120300", "20261129120000", "20261130120000", "20261201120000", "20261202120000", "20261203120000", "20261203120100", "20261204120000", "20261205120000", "20261206120100", "20261206120200", "20261207120000", "20261208120000", "20261209120000", "20261210120000", "20261211120000", "20261212120000", "20261213120000", "20261214120000", "20261215120000", "20261216120000", "20261216121000", "20261217120000", "20261217120100", "20261217120200", "20261218120000", "20261218121000", "20261219120000", "20261219121000", "20261220120000", "20261220121000", "20261220122000", "20261220123000", "20261220124000", "20261220125000", "20261220130000", "20261220131000", "20261220140000", "20261221120000", "20261222120000", "20261223120000", "20261224120000", "20261225120000", "20261226120000", "20261227120000", "20261228120000", "20261231120000", "20261231130000", "20261231140000", "20261231150000", "20261231160000", "20270101120000", "20270102120000", "20270103120000", "20270104120000", "20270105120000", "20270107120000", "20270107190000", "20270108120000", "20270109120000", "20270110120000", "20270111120000", "20270112120000", "20270117120000", "20270118120000", "20270119120000", "20270120120000", "20270121120000", "20270122120000", "20270122130000", "20270123120000", "20270124130000", "20270124140000", "20270124150000", "20270125120000", "20270126120000", "20270127120000", "20270128120000", "20270129120000", "20270130120000", "20270131120000", "20270201120000", "20270202120000", "20270203120000", "20270204120000", "20270205120000", "20270205130000", "20270206120000", "20270207120000", "20270207130000", "20270208120000", "20270208130000", "20270209120000", "20270210170000", "20270210180000", "20270211120000", "20270212120000", "20270213120000", "20270214120000", "20270215120000", "20270216120000", "20270217120000", "20270218120000", "20270219120000", "20270220120000", "20270221120000", "20270222120000", "20270223120000", "20270224120000", "20270225120000", "20270226120000", "20270226130000", "20270226140000", "20270227120000", "20270228120000", "20270229120000", "20270301120000", "20270302120000", "20270303120000", "20270304120000", "20270305120000", "20270306120000", "20270307120000", "20270308120000", "20270309120000", "20270310120000", "20270310120100", "20270311120000", "20270312120000", "20270313120000", "20270314120000", "20270315120000", "20270316120000", "20270317120000", "20270330120000", "20270331120000", "20270401120000", "20270402120000", "20270403120000", "20270404120000", "20270404120100", "20270405120000", "20270406120000", "20270407120000", "20270408120000", "20270409120000", "20270410120000", "20270410120100", "20270411120000", "20271126120000", "20271126130000", "20271126140000", "20271204120000", "20271229120000", "20271229140000"]);
  assert.equal(plan.database_migrations_pending, 197);
  assert.equal(plan.action, "apply");
  assert.equal(plan.code, "apply");
}


function testCurrentProductionAfterSeoQueryAuthorProposals() {
  const listed = listLocalMigrationFiles(
    join(dirname(fileURLToPath(import.meta.url)), "../supabase/migrations"),
  );
  const productionMax = "20261007170000";
  const plan = planDatabaseMigrations({
    localVersions: listed.versions,
    remoteVersions: listed.versions.filter((version) => version <= productionMax),
  });
  assert.deepEqual(plan.pending, ["20261007180000",
    "20261007190000", "20261008120000", "20261008120100", "20261008120200", "20261009120000", "20261009120100", "20261009120200", "20261009120300", "20261009120400",
    "20261009120500", "20261019120000", "20261019120100", "20261020120000", "20261021120000", "20261022120000", "20261023120000", "20261024120000", "20261025120000", "20261026120000", "20261026120100", "20261027120000", "20261027120100", "20261028120000", "20261029120000", "20261030120000", "20261031120000", "20261031120200", "20261101120000", "20261102120000", "20261103120000", "20261103120100", "20261103120200", "20261104120000", "20261125120000", "20261126120000", "20261126130000", "20261127120000", "20261128120000", "20261128120100", "20261128120200", "20261128120300", "20261129120000", "20261130120000", "20261201120000", "20261202120000", "20261203120000", "20261203120100", "20261204120000", "20261205120000", "20261206120100", "20261206120200", "20261207120000", "20261208120000", "20261209120000", "20261210120000", "20261211120000", "20261212120000", "20261213120000", "20261214120000", "20261215120000", "20261216120000", "20261216121000", "20261217120000", "20261217120100", "20261217120200", "20261218120000", "20261218121000", "20261219120000", "20261219121000", "20261220120000", "20261220121000", "20261220122000", "20261220123000", "20261220124000", "20261220125000", "20261220130000", "20261220131000", "20261220140000", "20261221120000", "20261222120000", "20261223120000", "20261224120000", "20261225120000", "20261226120000", "20261227120000", "20261228120000", "20261231120000", "20261231130000", "20261231140000", "20261231150000", "20261231160000", "20270101120000", "20270102120000", "20270103120000", "20270104120000", "20270105120000", "20270107120000", "20270107190000", "20270108120000", "20270109120000", "20270110120000", "20270111120000", "20270112120000", "20270117120000", "20270118120000", "20270119120000", "20270120120000", "20270121120000", "20270122120000", "20270122130000", "20270123120000", "20270124130000", "20270124140000", "20270124150000", "20270125120000", "20270126120000", "20270127120000", "20270128120000", "20270129120000", "20270130120000", "20270131120000", "20270201120000", "20270202120000", "20270203120000", "20270204120000", "20270205120000", "20270205130000", "20270206120000", "20270207120000", "20270207130000", "20270208120000", "20270208130000", "20270209120000", "20270210170000", "20270210180000", "20270211120000", "20270212120000", "20270213120000", "20270214120000", "20270215120000", "20270216120000", "20270217120000", "20270218120000", "20270219120000", "20270220120000", "20270221120000", "20270222120000", "20270223120000", "20270224120000", "20270225120000", "20270226120000", "20270226130000", "20270226140000", "20270227120000", "20270228120000", "20270229120000", "20270301120000", "20270302120000", "20270303120000", "20270304120000", "20270305120000", "20270306120000", "20270307120000", "20270308120000", "20270309120000", "20270310120000", "20270310120100", "20270311120000", "20270312120000", "20270313120000", "20270314120000", "20270315120000", "20270316120000", "20270317120000", "20270330120000", "20270331120000", "20270401120000", "20270402120000", "20270403120000", "20270404120000", "20270404120100", "20270405120000", "20270406120000", "20270407120000", "20270408120000", "20270409120000", "20270410120000", "20270410120100", "20270411120000", "20271126120000", "20271126130000", "20271126140000", "20271204120000", "20271229120000", "20271229140000"]);
  assert.equal(plan.database_migrations_pending, 196);
  assert.equal(plan.action, "apply");
  assert.equal(plan.code, "apply");
}


function testCurrentProductionAfterMusicPublishPlayable() {
  const listed = listLocalMigrationFiles(
    join(dirname(fileURLToPath(import.meta.url)), "../supabase/migrations"),
  );
  const productionMax = "20261007180000";
  const plan = planDatabaseMigrations({
    localVersions: listed.versions,
    remoteVersions: listed.versions.filter((version) => version <= productionMax),
  });
  assert.deepEqual(plan.pending, ["20261007190000", "20261008120000", "20261008120100", "20261008120200", "20261009120000", "20261009120100", "20261009120200", "20261009120300", "20261009120400",
    "20261009120500", "20261019120000", "20261019120100", "20261020120000", "20261021120000", "20261022120000", "20261023120000", "20261024120000", "20261025120000", "20261026120000", "20261026120100", "20261027120000", "20261027120100", "20261028120000", "20261029120000", "20261030120000", "20261031120000", "20261031120200", "20261101120000", "20261102120000", "20261103120000", "20261103120100", "20261103120200", "20261104120000", "20261125120000", "20261126120000", "20261126130000", "20261127120000", "20261128120000", "20261128120100", "20261128120200", "20261128120300", "20261129120000", "20261130120000", "20261201120000", "20261202120000", "20261203120000", "20261203120100", "20261204120000", "20261205120000", "20261206120100", "20261206120200", "20261207120000", "20261208120000", "20261209120000", "20261210120000", "20261211120000", "20261212120000", "20261213120000", "20261214120000", "20261215120000", "20261216120000", "20261216121000", "20261217120000", "20261217120100", "20261217120200", "20261218120000", "20261218121000", "20261219120000", "20261219121000", "20261220120000", "20261220121000", "20261220122000", "20261220123000", "20261220124000", "20261220125000", "20261220130000", "20261220131000", "20261220140000", "20261221120000", "20261222120000", "20261223120000", "20261224120000", "20261225120000", "20261226120000", "20261227120000", "20261228120000", "20261231120000", "20261231130000", "20261231140000", "20261231150000", "20261231160000", "20270101120000", "20270102120000", "20270103120000", "20270104120000", "20270105120000", "20270107120000", "20270107190000", "20270108120000", "20270109120000", "20270110120000", "20270111120000", "20270112120000", "20270117120000", "20270118120000", "20270119120000", "20270120120000", "20270121120000", "20270122120000", "20270122130000", "20270123120000", "20270124130000", "20270124140000", "20270124150000", "20270125120000", "20270126120000", "20270127120000", "20270128120000", "20270129120000", "20270130120000", "20270131120000", "20270201120000", "20270202120000", "20270203120000", "20270204120000", "20270205120000", "20270205130000", "20270206120000", "20270207120000", "20270207130000", "20270208120000", "20270208130000", "20270209120000", "20270210170000", "20270210180000", "20270211120000", "20270212120000", "20270213120000", "20270214120000", "20270215120000", "20270216120000", "20270217120000", "20270218120000", "20270219120000", "20270220120000", "20270221120000", "20270222120000", "20270223120000", "20270224120000", "20270225120000", "20270226120000", "20270226130000", "20270226140000", "20270227120000", "20270228120000", "20270229120000", "20270301120000", "20270302120000", "20270303120000", "20270304120000", "20270305120000", "20270306120000", "20270307120000", "20270308120000", "20270309120000", "20270310120000", "20270310120100", "20270311120000", "20270312120000", "20270313120000", "20270314120000", "20270315120000", "20270316120000", "20270317120000", "20270330120000", "20270331120000", "20270401120000", "20270402120000", "20270403120000", "20270404120000", "20270404120100", "20270405120000", "20270406120000", "20270407120000", "20270408120000", "20270409120000", "20270410120000", "20270410120100", "20270411120000", "20271126120000", "20271126130000", "20271126140000", "20271204120000", "20271229120000", "20271229140000"]);
  assert.equal(plan.database_migrations_pending, 195);
  assert.equal(plan.action, "apply");
  assert.equal(plan.code, "apply");
}


function testCurrentProductionAfterCatalogSections() {
  const listed = listLocalMigrationFiles(
    join(dirname(fileURLToPath(import.meta.url)), "../supabase/migrations"),
  );
  const productionMax = "20261009120200";
  const plan = planDatabaseMigrations({
    localVersions: listed.versions,
    remoteVersions: listed.versions.filter((version) => version <= productionMax),
  });
  assert.deepEqual(plan.pending, ["20261009120300", "20261009120400",
    "20261009120500", "20261019120000", "20261019120100", "20261020120000", "20261021120000", "20261022120000", "20261023120000", "20261024120000", "20261025120000", "20261026120000", "20261026120100", "20261027120000", "20261027120100", "20261028120000", "20261029120000", "20261030120000", "20261031120000", "20261031120200", "20261101120000", "20261102120000", "20261103120000", "20261103120100", "20261103120200", "20261104120000", "20261125120000", "20261126120000", "20261126130000", "20261127120000", "20261128120000", "20261128120100", "20261128120200", "20261128120300", "20261129120000", "20261130120000", "20261201120000", "20261202120000", "20261203120000", "20261203120100", "20261204120000", "20261205120000", "20261206120100", "20261206120200", "20261207120000", "20261208120000", "20261209120000", "20261210120000", "20261211120000", "20261212120000", "20261213120000", "20261214120000", "20261215120000", "20261216120000", "20261216121000", "20261217120000", "20261217120100", "20261217120200", "20261218120000", "20261218121000", "20261219120000", "20261219121000", "20261220120000", "20261220121000", "20261220122000", "20261220123000", "20261220124000", "20261220125000", "20261220130000", "20261220131000", "20261220140000", "20261221120000", "20261222120000", "20261223120000", "20261224120000", "20261225120000", "20261226120000", "20261227120000", "20261228120000", "20261231120000", "20261231130000", "20261231140000", "20261231150000", "20261231160000", "20270101120000", "20270102120000", "20270103120000", "20270104120000", "20270105120000", "20270107120000", "20270107190000", "20270108120000", "20270109120000", "20270110120000", "20270111120000", "20270112120000", "20270117120000", "20270118120000", "20270119120000", "20270120120000", "20270121120000", "20270122120000", "20270122130000", "20270123120000", "20270124130000", "20270124140000", "20270124150000", "20270125120000", "20270126120000", "20270127120000", "20270128120000", "20270129120000", "20270130120000", "20270131120000", "20270201120000", "20270202120000", "20270203120000", "20270204120000", "20270205120000", "20270205130000", "20270206120000", "20270207120000", "20270207130000", "20270208120000", "20270208130000", "20270209120000", "20270210170000", "20270210180000", "20270211120000", "20270212120000", "20270213120000", "20270214120000", "20270215120000", "20270216120000", "20270217120000", "20270218120000", "20270219120000", "20270220120000", "20270221120000", "20270222120000", "20270223120000", "20270224120000", "20270225120000", "20270226120000", "20270226130000", "20270226140000", "20270227120000", "20270228120000", "20270229120000", "20270301120000", "20270302120000", "20270303120000", "20270304120000", "20270305120000", "20270306120000", "20270307120000", "20270308120000", "20270309120000", "20270310120000", "20270310120100", "20270311120000", "20270312120000", "20270313120000", "20270314120000", "20270315120000", "20270316120000", "20270317120000", "20270330120000", "20270331120000", "20270401120000", "20270402120000", "20270403120000", "20270404120000", "20270404120100", "20270405120000", "20270406120000", "20270407120000", "20270408120000", "20270409120000", "20270410120000", "20270410120100", "20270411120000", "20271126120000", "20271126130000", "20271126140000", "20271204120000", "20271229120000", "20271229140000"]);
  assert.equal(plan.database_migrations_pending, 188);
  assert.equal(plan.action, "apply");
  assert.equal(plan.code, "apply");
}



function testCurrentProductionAfterWavNormalize() {
  const listed = listLocalMigrationFiles(
    join(dirname(fileURLToPath(import.meta.url)), "../supabase/migrations"),
  );
  const productionMax = "20261009120400";
  const plan = planDatabaseMigrations({
    localVersions: listed.versions,
    remoteVersions: listed.versions.filter((version) => version <= productionMax),
  });
  assert.deepEqual(plan.pending, ["20261009120500", "20261019120000", "20261019120100", "20261020120000", "20261021120000", "20261022120000", "20261023120000", "20261024120000", "20261025120000", "20261026120000", "20261026120100", "20261027120000", "20261027120100", "20261028120000", "20261029120000", "20261030120000", "20261031120000", "20261031120200", "20261101120000", "20261102120000", "20261103120000", "20261103120100", "20261103120200", "20261104120000", "20261125120000", "20261126120000", "20261126130000", "20261127120000", "20261128120000", "20261128120100", "20261128120200", "20261128120300", "20261129120000", "20261130120000", "20261201120000", "20261202120000", "20261203120000", "20261203120100", "20261204120000", "20261205120000", "20261206120100", "20261206120200", "20261207120000", "20261208120000", "20261209120000", "20261210120000", "20261211120000", "20261212120000", "20261213120000", "20261214120000", "20261215120000", "20261216120000", "20261216121000", "20261217120000", "20261217120100", "20261217120200", "20261218120000", "20261218121000", "20261219120000", "20261219121000", "20261220120000", "20261220121000", "20261220122000", "20261220123000", "20261220124000", "20261220125000", "20261220130000", "20261220131000", "20261220140000", "20261221120000", "20261222120000", "20261223120000", "20261224120000", "20261225120000", "20261226120000", "20261227120000", "20261228120000", "20261231120000", "20261231130000", "20261231140000", "20261231150000", "20261231160000", "20270101120000", "20270102120000", "20270103120000", "20270104120000", "20270105120000", "20270107120000", "20270107190000", "20270108120000", "20270109120000", "20270110120000", "20270111120000", "20270112120000", "20270117120000", "20270118120000", "20270119120000", "20270120120000", "20270121120000", "20270122120000", "20270122130000", "20270123120000", "20270124130000", "20270124140000", "20270124150000", "20270125120000", "20270126120000", "20270127120000", "20270128120000", "20270129120000", "20270130120000", "20270131120000", "20270201120000", "20270202120000", "20270203120000", "20270204120000", "20270205120000", "20270205130000", "20270206120000", "20270207120000", "20270207130000", "20270208120000", "20270208130000", "20270209120000", "20270210170000", "20270210180000", "20270211120000", "20270212120000", "20270213120000", "20270214120000", "20270215120000", "20270216120000", "20270217120000", "20270218120000", "20270219120000", "20270220120000", "20270221120000", "20270222120000", "20270223120000", "20270224120000", "20270225120000", "20270226120000", "20270226130000", "20270226140000", "20270227120000", "20270228120000", "20270229120000", "20270301120000", "20270302120000", "20270303120000", "20270304120000", "20270305120000", "20270306120000", "20270307120000", "20270308120000", "20270309120000", "20270310120000", "20270310120100", "20270311120000", "20270312120000", "20270313120000", "20270314120000", "20270315120000", "20270316120000", "20270317120000", "20270330120000", "20270331120000", "20270401120000", "20270402120000", "20270403120000", "20270404120000", "20270404120100", "20270405120000", "20270406120000", "20270407120000", "20270408120000", "20270409120000", "20270410120000", "20270410120100", "20270411120000", "20271126120000", "20271126130000", "20271126140000", "20271204120000", "20271229120000", "20271229140000"]);
  assert.equal(plan.database_migrations_pending, 186);
  assert.equal(plan.action, "apply");
  assert.equal(plan.code, "apply");
}

function testDeploy946HoleIfSourceReleasedBelowCatalogMax() {
  const plan = planDatabaseMigrations({
    localVersions: [
      "20270411120000",
      "20270412120000",
      "20271126120000",
    ],
    remoteVersions: ["20270411120000", "20271126120000"],
  });
  assert.equal(plan.action, "abort");
  assert.equal(plan.code, "database_migration_history_drift");
  assert.deepEqual(plan.pending, ["20270412120000"]);
  assert.equal(plan.database_migrations_pending, 1);
}

function testProductionAfterCatalogSortSourceReleasedApplies() {
  const listed = listLocalMigrationFiles(
    join(dirname(fileURLToPath(import.meta.url)), "../supabase/migrations"),
  );
  const productionMax = "20271126120000";
  const plan = planDatabaseMigrations({
    localVersions: listed.versions,
    remoteVersions: listed.versions.filter((version) => version <= productionMax),
  });
  assert.equal(productionMax, plan.remoteVersions[plan.remoteVersions.length - 1]);
  assert.equal(plan.action, "apply");
  assert.equal(plan.code, "apply");
  assert.notEqual(plan.code, "database_migration_history_drift");
  assert.equal(plan.pending.some((version) => version < productionMax), false);
  assert.ok(plan.pending.includes("20271126130000"));
  assert.ok(plan.pending.includes("20271126140000"));
  assert.equal(listed.versions.includes("20270412120000"), false);
}

function testCurrentProductionAfterStudioDisableNewFree() {
  const listed = listLocalMigrationFiles(
    join(dirname(fileURLToPath(import.meta.url)), "../supabase/migrations"),
  );
  const productionMax = "20261009120300";
  const plan = planDatabaseMigrations({
    localVersions: listed.versions,
    remoteVersions: listed.versions.filter((version) => version <= productionMax),
  });
  assert.deepEqual(plan.pending, [
    "20261009120400",
    "20261009120500", "20261019120000", "20261019120100", "20261020120000", "20261021120000", "20261022120000", "20261023120000", "20261024120000", "20261025120000", "20261026120000", "20261026120100", "20261027120000", "20261027120100", "20261028120000", "20261029120000", "20261030120000", "20261031120000", "20261031120200", "20261101120000", "20261102120000", "20261103120000", "20261103120100", "20261103120200", "20261104120000", "20261125120000", "20261126120000", "20261126130000", "20261127120000", "20261128120000", "20261128120100", "20261128120200", "20261128120300", "20261129120000", "20261130120000", "20261201120000", "20261202120000", "20261203120000", "20261203120100", "20261204120000", "20261205120000", "20261206120100", "20261206120200", "20261207120000", "20261208120000", "20261209120000", "20261210120000", "20261211120000", "20261212120000", "20261213120000", "20261214120000", "20261215120000", "20261216120000", "20261216121000", "20261217120000", "20261217120100", "20261217120200", "20261218120000", "20261218121000", "20261219120000", "20261219121000", "20261220120000", "20261220121000", "20261220122000", "20261220123000", "20261220124000", "20261220125000", "20261220130000", "20261220131000", "20261220140000", "20261221120000", "20261222120000", "20261223120000", "20261224120000", "20261225120000", "20261226120000", "20261227120000", "20261228120000", "20261231120000", "20261231130000", "20261231140000", "20261231150000", "20261231160000", "20270101120000", "20270102120000", "20270103120000", "20270104120000", "20270105120000", "20270107120000", "20270107190000", "20270108120000", "20270109120000", "20270110120000", "20270111120000", "20270112120000", "20270117120000", "20270118120000", "20270119120000", "20270120120000", "20270121120000", "20270122120000", "20270122130000", "20270123120000", "20270124130000", "20270124140000", "20270124150000", "20270125120000", "20270126120000", "20270127120000", "20270128120000", "20270129120000", "20270130120000", "20270131120000", "20270201120000", "20270202120000", "20270203120000", "20270204120000", "20270205120000", "20270205130000", "20270206120000", "20270207120000", "20270207130000", "20270208120000", "20270208130000", "20270209120000", "20270210170000", "20270210180000", "20270211120000", "20270212120000", "20270213120000", "20270214120000", "20270215120000", "20270216120000", "20270217120000", "20270218120000", "20270219120000", "20270220120000", "20270221120000", "20270222120000", "20270223120000", "20270224120000", "20270225120000", "20270226120000", "20270226130000", "20270226140000", "20270227120000", "20270228120000", "20270229120000", "20270301120000", "20270302120000", "20270303120000", "20270304120000", "20270305120000", "20270306120000", "20270307120000", "20270308120000", "20270309120000", "20270310120000", "20270310120100", "20270311120000", "20270312120000", "20270313120000", "20270314120000", "20270315120000", "20270316120000", "20270317120000", "20270330120000", "20270331120000", "20270401120000", "20270402120000", "20270403120000", "20270404120000", "20270404120100", "20270405120000", "20270406120000", "20270407120000", "20270408120000", "20270409120000", "20270410120000",     "20270410120100",     "20270411120000", "20271126120000", "20271126130000", "20271126140000", "20271204120000", "20271229120000", "20271229140000"]);
  assert.equal(plan.database_migrations_pending, 187);
  assert.equal(plan.action, "apply");
  assert.equal(plan.code, "apply");
}

function testMusicStorageSourceReleasedAfterCatalogListenDeploy() {
  const listed = listLocalMigrationFiles(
    join(dirname(fileURLToPath(import.meta.url)), "../supabase/migrations"),
  );
  const productionMax = "20271126120000";
  assert.ok(
    listed.versions.includes("20271126130000"),
    "restamped music_storage_source_released",
  );
  assert.ok(
    listed.versions.includes("20271126140000"),
    "catalog qualified listen 40s threshold",
  );
  assert.equal(listed.versions.includes("20270412120000"), false);
  const stalePlan = planDatabaseMigrations({
    localVersions: [...listed.versions, "20270412120000"].filter(
      (version) =>
        version !== "20271126130000" &&
        version !== "20271126140000" &&
        version !== "20271204120000" &&
        version !== "20271229120000" &&
        version !== "20271229140000", "20271229140000",
    ),
    remoteVersions: listed.versions.filter((version) => version <= productionMax),
  });
  assert.equal(stalePlan.action, "abort");
  assert.equal(stalePlan.code, "database_migration_history_drift");
  assert.deepEqual(stalePlan.pending, ["20270412120000"]);

  const plan = planDatabaseMigrations({
    localVersions: listed.versions,
    remoteVersions: listed.versions.filter((version) => version <= productionMax),
  });
  assert.equal(plan.action, "apply");
  assert.equal(plan.code, "apply");
  assert.deepEqual(plan.pending, ["20271126130000", "20271126140000", "20271204120000", "20271229120000", "20271229140000"]);
  assert.equal(plan.database_migrations_pending, 5);
}

function main() {
  testNormalizeAndFilenames();
  testParseTableAndJson();
  testOrdinaryPendingNewestOnlyApply();
  testEmptyRemoteAbort();
  testHolesAbort();
  testNoop();
  testOlgaPendingAfterOlderRemotes();
  testRedactHidesPostgresUrlAndServiceRole();
  testCliModes();
  testPsqlVersionListAndHistory();
  testRepoOneFileOneVersion();
  testUnappliedOlderStampStillHoles();
  testProductionLikePendingAfterQuickOffersRestamp();
  testProductionLikePendingAfterPlaylistRestamp();
  testOrdinaryDeployAfterLatestMainHasNoHole();
  testPostWavProductionPendingMigrationsApply();
  testCurrentProductionAfterTopicsStudioRepair();
  testCurrentProductionAfterSlice2();
  testCurrentProductionAfterStudioFreeMusic();
  testCurrentProductionAfterMusicDelivery();
  testCurrentProductionAfterSeoQueryAnalysis();
  testCurrentProductionAfterSeoQueryAuthorProposals();
testCurrentProductionAfterMusicPublishPlayable();
  testCurrentProductionAfterCatalogSections();
  testCurrentProductionAfterStudioDisableNewFree();
  testDeploy946HoleIfSourceReleasedBelowCatalogMax();
  testProductionAfterCatalogSortSourceReleasedApplies();
  testCurrentProductionAfterWavNormalize();
  testReissuedVisibilityAfterProductionMaxHasNoHole();
  testMusicStorageSourceReleasedAfterCatalogListenDeploy();
  console.log("database-migrations-plan-unit: all tests passed");
}

main();
