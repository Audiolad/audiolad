import assert from "node:assert/strict";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { createRequire } from "node:module";
const { default: PlaylistAuthorPageSettings } = createRequire(import.meta.url)("../src/components/playlists/PlaylistAuthorPageSettings") as typeof import("../src/components/playlists/PlaylistAuthorPageSettings");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const originalFetch = globalThis.fetch;
let authors = [{ id: "author-a", name: "Анна", show: false }, { id: "author-b", name: "Борис", show: true }];
let failSave = false;
const writes: unknown[] = [];
globalThis.fetch = async (_url, init) => {
  if (init?.method === "PATCH") {
    writes.push(JSON.parse(String(init.body)));
    return Response.json({}, { status: failSave ? 403 : 200 });
  }
  return Response.json({ authors });
};
const container = document.createElement("div");
document.body.appendChild(container);
const root = createRoot(container);
function elements(node: Node = container): Element[] {
  return Array.from(node.childNodes).flatMap((child) => child.nodeType === 1 ? [child as Element, ...elements(child)] : []);
}
function text(node: Node): string {
  return node.nodeType === 3 ? node.nodeValue ?? "" : Array.from(node.childNodes).map(text).join("");
}
function props(element: Element): Record<string, unknown> {
  const key = Object.keys(element).find((name) => name.startsWith("__reactProps"))!;
  return (element as unknown as Record<string, Record<string, unknown>>)[key];
}
const boxes = () => elements().filter((el) => el.tagName === "INPUT");
async function render(playlistId: string, visibility: string) {
  await act(async () => root.render(createElement(PlaylistAuthorPageSettings, { key: playlistId, playlistId, visibility })));
}
try {
  await render("playlist-1", "private");
  assert.match(text(container), /Показывать на моей странице/);
  assert.match(text(container), /Выбор сохранится/);
  assert.equal(boxes().length, 2);
  assert.equal(props(boxes()[0]).checked, false);
  assert.equal(props(boxes()[1]).checked, true);
  await act(async () => (props(boxes()[0]).onChange as () => void)());
  assert.deepEqual(writes.at(-1), { authorId: "author-a", show: true });
  assert.equal(props(boxes()[0]).checked, true);
  assert.equal(props(boxes()[1]).checked, true, "other author choice remains unchanged");
  failSave = true;
  await act(async () => (props(boxes()[1]).onChange as () => void)());
  assert.equal(props(boxes()[1]).checked, true, "failed save preserves checked state");
  assert.match(text(container), /Не удалось сохранить выбор/);
  await render("playlist-1", "public");
  assert.doesNotMatch(text(container), /Выбор сохранится/);
  authors = [];
  await render("playlist-2", "public");
  assert.equal(text(container), "", "non-author sees no settings");
  assert.equal(boxes().length, 0);
  console.log("author-page-playlists-mounted-unit: PASS (real React, multi-author toggles, private explanation, failed save, non-author hidden)");
} finally {
  await act(async () => root.unmount());
  globalThis.fetch = originalFetch;
}
