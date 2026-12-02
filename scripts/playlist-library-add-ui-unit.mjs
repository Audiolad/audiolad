/** Library add-to-own-playlist UI and existing API boundaries: source contracts only. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const menu = read("src/components/playlists/LibraryPracticeMenu.tsx");
const tile = read("src/components/my-practices/LibraryCatalogTile.tsx");
const library = read("src/components/my-practices/MyPracticesLibrary.tsx");
const sheet = read("src/components/playlists/AddToPlaylistSheet.tsx");
const membership = read("src/lib/playlists/membership.ts");
const api = read("src/app/api/playlists/membership/route.ts");
const ownership = read("supabase/migrations/20260814120000_playlist_platform_ownership.sql");

assert.match(library, /entry.kind === "catalog"[\s\S]*?<LibraryCatalogTile/, "current library uses this tile");
const directButton = tile.match(/<button[\s\S]*?>\s*В плейлист\s*<\/button>/)?.[0];
assert.ok(directButton, "current library has a visible action outside the card link");
assert.match(directButton, /aria-haspopup="dialog"/);
assert.match(directButton, /min-h-11 w-full/);
assert.match(directButton, /setSheetOpen\(true\)/);
assert.match(tile, /queueMicrotask\(\(\) => playlistButtonRef.current\?\.focus\(\)\)/);
assert.match(tile, /entry.practice \?/, "unavailable products do not offer adding");
assert.equal((tile.match(/<AddToPlaylistSheet/g) ?? []).length, 1, "reuse one sheet");
assert.match(tile, /practiceId=\{entry.practiceId\}/);
assert.match(tile, /open=\{sheetOpen\}/);
assert.match(menu, /Добавить в плейлист/, "legacy menu remains available to its callers");
assert.match(sheet, /\/api\/playlists\/membership\?practiceId=/);
assert.match(sheet, /Создайте первый плейлист и добавьте в него этот материал/);
assert.match(sheet, /JSON.stringify\(\{ title, visibility: "private" \}\)/);
assert.match(sheet, /setSelected\(\(prev\) => new Set\(prev\).add\(created.id\)\)/);
assert.match(sheet, /fetch\("\/api\/playlists\/membership", \{\s*method: "PUT"/);
assert.match(sheet, /playlistIds: Array.from\(selected\)/);
assert.match(sheet, /const disabled = !item.contains && !item.canAdd/);
assert.match(membership, /\.eq\("user_id", userId\)\s*\.eq\("is_editorial", false\)/);
assert.match(api, /"set_practice_playlist_membership"/);
assert.match(ownership, /WHERE pl.user_id = v_user_id\s*AND pl.owner_type = 'user'\s*AND pl.is_editorial IS NOT TRUE\s*AND pl.id = ANY \(v_ids\)/);
assert.match(ownership, /IF v_owned_count <> cardinality\(v_ids\) THEN\s*RAISE EXCEPTION 'playlist_not_found'/);
console.log("playlist-library-add-ui-unit: ok");
