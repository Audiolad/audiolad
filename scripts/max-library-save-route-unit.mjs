import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { MAX_HOSTNAME, MAX_LIBRARY_SAVE_PATH, MAX_ORIGIN } from "../src/lib/max/host.ts";
import { POST } from "../src/app/api/max/library/save/route.ts";

const routeSource = readFileSync(
  join(process.cwd(), "src/app/api/max/library/save/route.ts"),
  "utf8",
);
assert.match(routeSource, /readMaxAuthenticatedPost\(request, \["practiceId"\]\)/);
assert.match(routeSource, /createLibrarySaveAsync/);
assert.match(routeSource, /deleteLibrarySaveAsync/);
assert.doesNotMatch(routeSource, /body\.userId|body\.user_id/);

function request(body, headers = {}) {
  return new Request(`${MAX_ORIGIN}${MAX_LIBRARY_SAVE_PATH}`, {
    method: "POST",
    headers: {
      host: MAX_HOSTNAME,
      origin: MAX_ORIGIN,
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

const forbidden = await POST(
  request(
    { initData: "x", practiceId: "11111111-1111-4111-8111-111111111111", saved: true },
    { host: "audiolad.ru", origin: "https://audiolad.ru" },
  ),
);
assert.equal(forbidden.status, 404);

console.log("max-library-save-route-unit: ok");
