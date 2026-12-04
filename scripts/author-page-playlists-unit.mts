import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { handlePlaylistAuthorPages, parseAuthorPageChoice } from "../src/lib/playlists/author-page-api";
import { loadAuthorPagePlaylists } from "../src/lib/playlists/author-page";

const id = "11111111-1111-4111-8111-111111111111";
const a = "22222222-2222-4222-8222-222222222222";
const b = "33333333-3333-4333-8333-333333333333";
const userId = "44444444-4444-4444-8444-444444444444";
type Result = { data: unknown; error?: { code: string } | null };
function client(results: Result[], user: string | null = userId, rpcError: string | null = null) {
  const calls: unknown[][] = [];
  const supabase = {
    auth: { getUser: async () => ({ data: { user: user ? { id: user } : null }, error: null }) },
    from(table: string) {
      calls.push(["from", table]);
      const result = results.shift();
      assert.ok(result, `unexpected query: ${table}`);
      const query: Record<string, unknown> = {
        then: (resolve: (value: Result) => unknown) => Promise.resolve(result).then(resolve),
      };
      for (const method of ["select", "eq", "not", "in", "order", "maybeSingle"]) {
        query[method] = (...args: unknown[]) => { calls.push([method, ...args]); return query; };
      }
      return query;
    },
    rpc: async (...args: unknown[]) => { calls.push(["rpc", ...args]); return { error: rpcError ? { code: rpcError } : null }; },
  } as unknown as SupabaseClient;
  return { supabase, calls };
}
function request(body?: unknown) {
  return new Request("http://localhost/api/playlists/test/author-pages", body === undefined ? {} : {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
}
assert.deepEqual(parseAuthorPageChoice({ authorId: a, show: true }), { authorId: a, show: true });
for (const body of [null, [], {}, { authorId: a, show: "true" }, { authorId: "bad", show: true }, { authorId: a, show: true, userId }]) {
  assert.equal(parseAuthorPageChoice(body), null);
}
{
  const c = client([], null);
  assert.equal((await handlePlaylistAuthorPages(request(), id, c.supabase)).status, 401);
  assert.equal(c.calls.length, 0);
}
{
  const c = client([{ data: null }]);
  assert.equal((await handlePlaylistAuthorPages(request({ authorId: a, show: true }), id, c.supabase)).status, 404);
  assert.ok(c.calls.some((call) => call[0] === "eq" && call[1] === "user_id" && call[2] === userId));
  assert.ok(c.calls.some((call) => call[0] === "eq" && call[1] === "owner_type" && call[2] === "user"));
  assert.ok(!c.calls.some((call) => call[0] === "rpc"));
}
{
  const c = client([{ data: { id } }, { data: null }]);
  assert.equal((await handlePlaylistAuthorPages(request({ authorId: a, show: true }), id, c.supabase)).status, 403);
  assert.ok(!c.calls.some((call) => call[0] === "rpc"));
}
for (const show of [true, false]) {
  const c = client([{ data: { id } }, { data: { author_id: a } }]);
  assert.equal((await handlePlaylistAuthorPages(request({ authorId: a, show }), id, c.supabase)).status, 200);
  assert.deepEqual(c.calls.at(-1), ["rpc", "set_playlist_author_page_visibility", { p_playlist_id: id, p_author_id: a, p_show: show }]);
}
{
  const c = client([{ data: { id } }, { data: { author_id: a } }], userId, "42501");
  assert.equal((await handlePlaylistAuthorPages(request({ authorId: a, show: true }), id, c.supabase)).status, 403);
}
{
  const c = client([{ data: { id } }, { data: [
    { author_id: a, authors: { id: a, name: "Анна" } },
    { author_id: b, authors: [{ id: b, name: "Борис" }] },
  ] }, { data: [{ author_id: b }] }]);
  const response = await handlePlaylistAuthorPages(request(), id, c.supabase);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), { authors: [{ id: a, name: "Анна", show: false }, { id: b, name: "Борис", show: true }] });
}
{
  const c = client([{ data: { id } }, { data: [] }]);
  assert.deepEqual(await (await handlePlaylistAuthorPages(request(), id, c.supabase)).json(), { authors: [] });
}
{
  const row = { id, title: "Плейлист", slug: "chosen", visibility: "public", published_at: "2027-12-04", cover_path: null, items_count: 2, duration_seconds: 90, saves_count: 0 };
  const c = client([{ data: [
    { playlists: { ...row, visibility: "private" } },
    { playlists: { ...row, published_at: null } },
    { playlists: { ...row, slug: null } },
    { playlists: { ...row, slug: " " } },
    { playlists: row },
  ] }, { data: [] }]);
  const items = await loadAuthorPagePlaylists(c.supabase, a, "Анна", null);
  assert.equal(items.length, 1);
  assert.equal(items[0].href, "/p/chosen");
  assert.equal(items[0].creator, "Анна");
  assert.ok(c.calls.some((call) => call[0] === "eq" && call[1] === "author_id" && call[2] === a));
  assert.deepEqual(c.calls.filter((call) => call[0] === "order"), [
    ["order", "position", { ascending: true, nullsFirst: false }],
    ["order", "created_at", { ascending: false }], ["order", "playlist_id", { ascending: true }],
  ]);
}
{
  const c = client([{ data: [] }]);
  assert.deepEqual(await loadAuthorPagePlaylists(c.supabase, a, "Анна", null), []);
}
const root = new URL("../", import.meta.url);
const source = (path: string) => readFileSync(new URL(path, root), "utf8");
const page = source("src/app/(platform)/(listener)/authors/[slug]/page.tsx");
assert.ok(page.indexOf("<AuthorProductsSection") < page.indexOf("<AuthorPlaylistsSection"));
assert.match(source("src/components/authors/AuthorPublicSections.tsx"), /if \(!playlists.length\) return null/);
for (const file of ["PlaylistsClient.tsx", "PlaylistDetailClient.tsx"]) {
  assert.match(source(`src/components/playlists/${file}`), /<PlaylistAuthorPageSettings/);
}
assert.match(source("src/components/playlists/PlaylistAuthorPageSettings.tsx"), /Показывать на моей странице/);
console.log("author-page-playlists-unit: validation, API authorization, multi-author choices, public gate, ordering and UI integration passed");
