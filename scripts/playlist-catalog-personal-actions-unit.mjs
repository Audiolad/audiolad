/** Personal playlist entry points: source contracts, no dependencies or network. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const page = read("src/app/(platform)/(listener)/(playlists)/playlists/catalog/page.tsx");
const personal = read("src/app/(platform)/(listener)/(playlists)/playlists/page.tsx");
const client = read("src/components/playlists/PlaylistsClient.tsx");
const auth = read("src/lib/auth/routes.ts");
const proxy = read("src/lib/supabase/proxy.ts");
const signIn = read("src/app/(platform)/auth/sign-in/page.tsx");

// Both actions follow the search/spacer and precede the results, including empty results.
assert.match(page, /<PlaylistCatalogSearch[\s\S]*?<nav[\s\S]*?Личные плейлисты[\s\S]*?<\/nav>[\s\S]*?listener-playlists-catalog-content/);
const nav = page.match(/<nav[\s\S]*?<\/nav>/)?.[0];
assert.ok(nav);
assert.match(nav, /flex flex-col gap-2 sm:flex-row/, "390px layout stacks actions without hiding them");
assert.equal((nav.match(/min-h-11/g) ?? []).length, 2, "both touch targets are at least 44px");
assert.match(nav, />\s*Создать свой плейлист\s*<\/Link>/);
assert.match(nav, /href="\/playlists"[\s\S]*?>\s*Мои плейлисты\s*<\/Link>/);
assert.doesNotMatch(nav, /hidden|\/api\/|editorial/, "actions are always visible and only navigate");
assert.match(nav, /isAuthenticated\s*\? "\/playlists\?create=1"\s*:\s*buildAuthRouteHref\("\/auth\/sign-in", "\/playlists\?create=1"\)/);
assert.match(page, /import \{ buildAuthRouteHref \} from "@\/lib\/auth\/routes"/);

// Check the helper and both server/proxy redirects keep the same next convention.
assert.match(auth, /const validatedNext = resolveValidatedNextPath\(next\)/);
assert.match(auth, /params\.set\("next", validatedNext\)/);
assert.match(proxy, /signInUrl\.searchParams\.set\("next", `\$\{pathname\}\$\{search\}`\)/);
assert.match(signIn, /getSafeNextPath/);
assert.match(personal, /searchParams: Promise<\{ create\?: string \}>/);
assert.match(personal, /const initialCreate = create === "1"/);
assert.match(personal, /if \(!user\) \{\s*redirect\(\s*buildAuthRouteHref\(\s*"\/auth\/sign-in",\s*initialCreate \? "\/playlists\?create=1" : "\/playlists"/);
assert.match(personal, /initialCreate=\{initialCreate\}/);

// Exercise the actual initial dialog expression for authenticated arrivals and guards.
const initialDialog = client.match(/useState<DialogMode>\(\(\) => \(\{\s*type:\s*([\s\S]*?),\s*\}\)\)/)?.[1];
assert.ok(initialDialog, "dialog uses the server create intent at initialization");
const dialogType = new Function("initialCreate", "loadError", "playlists", "PLAYLIST_MAX_PER_USER", `return (${initialDialog});`);
assert.equal(dialogType(true, false, [], 50), "create");
assert.equal(dialogType(false, false, [], 50), "closed");
assert.equal(dialogType(true, true, [], 50), "closed");
assert.equal(dialogType(true, false, Array(50), 50), "closed");
assert.match(client, /url\.searchParams\.delete\("create"\)[\s\S]*window\.history\.replaceState\(window\.history\.state, "", next\)/, "consume create intent without remounting the dialog");
assert.match(client, /useState\(false\)/);
assert.match(client, /is_editorial: createEditorial/);
const navSource = read("src/lib/navigation/listener-nav.ts");
assert.equal((navSource.match(/href: "\/playlists\/catalog"/g) ?? []).length, 2);
console.log("playlist-catalog-personal-actions-unit: ok");
