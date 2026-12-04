import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildAuthRouteHref } from "../src/lib/auth/routes";
import { isAuthorPlaylist, listAuthorPlaylists, resolveAuthorPlaylistCreator } from "../src/lib/playlists/author-listing";
import { buildAuthorPlaylistListingApiUrl, parsePlaylistListingQuery, playlistListingItemHasForbiddenField } from "../src/lib/playlists/listing-contract";

const memberships = [{ user_id: "owner", author_id: "a" }, { user_id: "owner", author_id: "b" }];
const authors = [{ id: "a", name: "Первый автор", slug: "first" }, { id: "b", name: "Второй автор", slug: "second" }];
const row = { id: "00000000-0000-4000-8000-000000000001", title: "Практики", slug: "practices", user_id: "owner", owner_type: "user", is_editorial: false, visibility: "public", published_at: "2026-12-01T10:00:00Z", listed_at: null, cover_path: null };
assert.equal(isAuthorPlaylist(row, memberships), true, "author public playlist does not need listed_at");
assert.equal(isAuthorPlaylist({ ...row, user_id: "listener" }, memberships), false);
assert.equal(isAuthorPlaylist({ ...row, visibility: "private" }, memberships), false);
assert.equal(isAuthorPlaylist({ ...row, owner_type: "platform", is_editorial: true }, memberships), false);
assert.equal(isAuthorPlaylist({ ...row, published_at: null }, memberships), false);
assert.equal(isAuthorPlaylist({ ...row, slug: "  " }, memberships), false);
const counts = new Map([["a", 1], ["b", 10]]);
assert.deepEqual(resolveAuthorPlaylistCreator(["a", "b"], ["a", "a"], authors, counts), { name: "Первый автор", slug: "first" });
assert.equal(resolveAuthorPlaylistCreator(["a", "b"], ["a", "b"], authors, counts)?.name, "Второй автор");
assert.equal(resolveAuthorPlaylistCreator(["a", "b"], [], authors, counts)?.name, "Второй автор");
assert.equal(resolveAuthorPlaylistCreator(["a", "b"], ["stranger"], authors, counts)?.name, "Второй автор");
assert.equal(resolveAuthorPlaylistCreator(["b", "a"], [], authors, new Map())?.name, "Первый автор");
assert.equal(resolveAuthorPlaylistCreator([], ["a"], authors, counts), null);
const catalogReturn = "/catalog?q=%D1%81%D0%BE%D0%BD";
assert.equal(new URL(buildAuthRouteHref("/auth/sign-in", catalogReturn), "http://localhost").searchParams.get("next"), catalogReturn);
assert.equal(buildAuthRouteHref("/auth/sign-in", "/practice/author/item"), "/auth/sign-in?next=%2Fpractice%2Fauthor%2Fitem");
const apiUrl = new URL(buildAuthorPlaylistListingApiUrl({ q: "сон", topic: "rest", cursor: "cursor" }), "http://localhost");
assert.equal(apiUrl.searchParams.get("section"), "authors");
assert.equal(apiUrl.searchParams.get("q"), "сон");
assert.equal(apiUrl.searchParams.get("topic"), "rest");
assert.equal(apiUrl.searchParams.get("cursor"), "cursor");

// Exercise selection, hydration and public DTO with a query-recording fake.
// playlist_topics rows as returned to the service client (RLS bypassed).
const topicRows: Array<{ playlist_id: string; topics: { key: string; sort_order: number; is_active: boolean } }> = [];
// playlist_items rows for access hydration: playlist_id -> is_free flags.
const itemRows: Array<{ playlist_id: string; practices: { is_free: boolean; business_only: boolean } }> = [];
function client(failMemberships = false, playlists = [row]) {
  const calls: Array<{ table: string; method: string; args: unknown[] }> = [];
  return {
    calls,
    from(table: string) {
      let selected = "";
      const filters: Array<[string, unknown]> = [];
      let rangeFrom = 0;
      const builder = {
        select(columns: string) { selected = columns; calls.push({ table, method: "select", args: [columns] }); return this; },
        eq(column: string, value: unknown) { filters.push([column, value]); calls.push({ table, method: "eq", args: [column, value] }); return this; },
        in(column: string, values: unknown[]) { filters.push([column, values]); calls.push({ table, method: "in", args: [column, values] }); return this; },
        not(...args: unknown[]) { calls.push({ table, method: "not", args }); return this; },
        neq(...args: unknown[]) { calls.push({ table, method: "neq", args }); return this; },
        order(...args: unknown[]) { calls.push({ table, method: "order", args }); return this; },
        or(...args: unknown[]) { calls.push({ table, method: "or", args }); return this; },
        limit(...args: unknown[]) { calls.push({ table, method: "limit", args }); return this; },
        range(from: number) { rangeFrom = from; return this; },
        then(resolve: (result: { data: unknown[]; error: unknown; count?: number }) => unknown) {
          if (table === "author_members") return Promise.resolve(resolve({ data: rangeFrom ? [] : memberships, error: failMemberships ? { message: "unavailable" } : null }));
          if (table === "playlists") {
            const data = playlists.filter((playlist) => filters.every(([key, value]) => {
              if (key.includes(".")) return true;
              return Array.isArray(value) ? value.includes(playlist[key as keyof typeof row]) : playlist[key as keyof typeof row] === value;
            }));
            return Promise.resolve(resolve({ data, error: null }));
          }
          if (table === "playlist_items" && selected.includes("is_free")) return Promise.resolve(resolve({ data: itemRows.filter((t) => filters.every(([k, v]) => k !== "playlist_id" || (Array.isArray(v) && v.includes(t.playlist_id)))).slice(0, 1000), error: null }));
          if (table === "playlist_topics") return Promise.resolve(resolve({ data: topicRows.filter((t) => filters.every(([k, v]) => k !== "playlist_id" || (Array.isArray(v) && v.includes(t.playlist_id)))), error: null }));
          if (table === "authors") return Promise.resolve(resolve({ data: authors, error: null }));
          if (table === "practices") return Promise.resolve(resolve({ data: [], count: 10, error: null }));
          if (table === "playlist_items" && selected.includes("author_id")) return Promise.resolve(resolve({ data: [{ playlist_id: row.id, practices: { author_id: "a" } }], error: null }));
          if (table === "playlist_saves") return Promise.resolve(resolve({ data: [{ playlist_id: row.id }], error: null }));
          return Promise.resolve(resolve({ data: [], error: null }));
        },
      };
      return builder;
    },
  };
}
topicRows.push({ playlist_id: row.id, topics: { key: "rest", sort_order: 0, is_active: true } });
const db = client(false, [row, { ...row, user_id: "listener" }, { ...row, visibility: "private" }, { ...row, owner_type: "platform", is_editorial: true }]);
const query = parsePlaylistListingQuery({ q: "Практики", topic: "rest" });
const result = await listAuthorPlaylists(db as never, query, { serviceClient: db as never, userId: "viewer" });
assert.equal(result.items.length, 1);
assert.equal(result.items[0].creator, "Первый автор");
assert.equal(result.items[0].viewer.saved, true);
assert.equal(result.items[0].href, "/p/practices");
assert.equal(playlistListingItemHasForbiddenField(result.items[0]), false);
assert.ok(db.calls.some((call) => call.table === "author_members" && call.method === "select" && call.args[0] === "user_id, author_id"));
assert.ok(db.calls.some((call) => call.table === "playlists" && call.method === "or" && String(call.args[0]).includes("description.ilike")));
assert.ok(db.calls.some((call) => call.table === "playlist_topics" && call.method === "select"), "topics are read for author playlists");
assert.ok(!db.calls.some((call) => call.table === "playlists" && call.method === "select" && String(call.args[0]).includes("playlist_topics!inner")), "no RLS-limited topic embed on playlists");
assert.ok(!db.calls.some((call) => call.table === "playlists" && call.method === "not" && call.args[0] === "listed_at"));
assert.deepEqual(db.calls.filter((call) => call.table === "playlists" && call.method === "order").map((call) => call.args[0]), ["published_at", "id"]);
const many = client(false, Array.from({ length: 13 }, (_, index) => ({
  ...row, id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
})));
const noTopicQuery = { ...query, topic: null };
const firstPage = await listAuthorPlaylists(many as never, noTopicQuery, { serviceClient: many as never, userId: null });
assert.equal(firstPage.items.length, 12);
assert.ok(firstPage.nextCursor);
assert.equal(firstPage.items[0].id, "00000000-0000-4000-8000-000000000013", "equal publication dates use descending ID");
const secondPage = await listAuthorPlaylists(many as never, { ...noTopicQuery, cursor: firstPage.nextCursor }, { serviceClient: many as never, userId: null });
assert.equal(secondPage.items.length, 1, "second page continues after the keyset cursor");
assert.equal(secondPage.items[0].id, "00000000-0000-4000-8000-000000000001");
assert.equal(secondPage.nextCursor, null);
// Topic filter: only the author playlist assigned to the topic is returned.
const topicOnly = await listAuthorPlaylists(many as never, query, { serviceClient: many as never, userId: null });
assert.equal(topicOnly.items.length, 1);
assert.equal(topicOnly.items[0].id, row.id);
assert.deepEqual(topicOnly.items[0].topics, ["rest"], "topic keys are hydrated for unlisted author playlists");
// Access filter on the author endpoint.
const paidId = "00000000-0000-4000-8000-000000000002";
itemRows.push({ playlist_id: paidId, practices: { is_free: false, business_only: false } });
const paidOnly = await listAuthorPlaylists(many as never, { ...noTopicQuery, access: "paid" }, { serviceClient: many as never, userId: null });
assert.deepEqual(paidOnly.items.map((item) => item.id), [paidId], "access=paid keeps only paid author playlists");
const freeOnly = await listAuthorPlaylists(many as never, { ...noTopicQuery, access: "free" }, { serviceClient: many as never, userId: null });
assert.equal(freeOnly.items.length, 12);
assert.ok(freeOnly.items.every((item) => item.id !== paidId));
itemRows.length = 0;
// PostgREST caps one response at 1000 rows: 11 paid playlists x 100 tracks.
const capped = client(false, Array.from({ length: 11 }, (_, index) => ({
  ...row, id: `00000000-0000-4000-8000-${String(index + 101).padStart(12, "0")}`,
})));
for (let index = 0; index < 11; index += 1) {
  for (let track = 0; track < 100; track += 1) {
    itemRows.push({ playlist_id: `00000000-0000-4000-8000-${String(index + 101).padStart(12, "0")}`, practices: { is_free: false, business_only: false } });
  }
}
const cappedPaid = await listAuthorPlaylists(capped as never, { ...noTopicQuery, access: "paid" }, { serviceClient: capped as never, userId: null });
assert.equal(cappedPaid.items.length, 11, "access=paid keeps all paid author playlists despite the 1000-row cap");
const cappedFree = await listAuthorPlaylists(capped as never, { ...noTopicQuery, access: "free" }, { serviceClient: capped as never, userId: null });
assert.equal(cappedFree.items.length, 0, "paid author playlists never leak into access=free");
itemRows.length = 0;
const failed = client(true);
const previousError = console.error;
const logs: unknown[][] = [];
console.error = (...args) => { logs.push(args); };
try {
  assert.deepEqual(await listAuthorPlaylists(failed as never, query, { serviceClient: failed as never, userId: null }), { items: [], nextCursor: null });
} finally { console.error = previousError; }
assert.deepEqual(logs, [["playlist_author_listing_unavailable"]]);
const page = readFileSync(new URL("../src/app/(platform)/(listener)/(playlists)/playlists/catalog/page.tsx", import.meta.url), "utf8");
assert.ok(page.indexOf("Плейлисты авторов") < page.indexOf("Плейлисты АудиоЛада"));
console.log("playlist-author-listing-unit: ok");
