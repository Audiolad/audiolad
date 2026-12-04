// Fresh local cluster, Unix socket only. Never uses DB URLs or shared servers.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const migration = readFileSync(new URL("../supabase/migrations/20271204120000_author_page_playlists.sql", import.meta.url), "utf8");
assert.match(migration, /SECURITY DEFINER SET search_path = ''/);
assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
assert.match(migration, /p\.slug IS NOT NULL/);
const root = mkdtempSync(join(tmpdir(), "audiolad-author-playlists-"));
const bin = process.env.AUDIOLAD_TEST_PG_BIN || "/usr/lib/postgresql/17/bin";
let started = false;
try {
  execFileSync(join(bin, "initdb"), ["-D", join(root, "data"), "-A", "trust", "--no-locale"], { stdio: "ignore", timeout: 30000 });
  execFileSync(join(bin, "pg_ctl"), ["-D", join(root, "data"), "-l", join(root, "postgres.log"), "-o", `-k ${root} -c listen_addresses=''`, "-w", "start"], { stdio: "ignore", timeout: 30000 });
  started = true;
  const sql = [
    readFileSync(new URL("./lib/author-page-playlists-sql-stub.sql", import.meta.url), "utf8"),
    migration, migration, // Verify safe reapplication.
    readFileSync(new URL("../supabase/tests/author_page_playlists_smoke.sql", import.meta.url), "utf8"),
    "DROP FUNCTION public.set_playlist_author_page_visibility(uuid, uuid, boolean); DROP TABLE public.author_page_playlists;",
  ].join("\n");
  execFileSync(join(bin, "psql"), ["-h", root, "-d", "postgres", "-v", "ON_ERROR_STOP=1"], { input: sql, stdio: ["pipe", "ignore", "inherit"], timeout: 30000 });
  console.log("author-page-playlists-sql-unit: isolated PostgreSQL PASS (migration twice, RLS/RPC, rollback)");
} catch (error) {
  if (existsSync(join(root, "postgres.log"))) console.error(readFileSync(join(root, "postgres.log"), "utf8"));
  throw error;
} finally {
  if (started) execFileSync(join(bin, "pg_ctl"), ["-D", join(root, "data"), "-m", "immediate", "-w", "stop"], { stdio: "ignore" });
  rmSync(root, { recursive: true, force: true });
}
