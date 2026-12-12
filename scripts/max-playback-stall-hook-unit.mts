// Drives the real useMaxAudioPlayback hook (React + repository test DOM) through the
// production Android post-seek stall sequence (t1737u) with a Chromium-like audio double.
import assert from "node:assert/strict";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Manual clock for the long timers (watchdog 8 s, sign 10 s, blob 90 s); short ones stay real.
type Timer = { id: number; at: number; fn: () => void };
let now = 0;
let nextId = 100_000;
let timers: Timer[] = [];
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
(globalThis as unknown as { setTimeout: unknown }).setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
  if ((ms ?? 0) >= 1000) {
    const id = nextId++;
    timers.push({ id, at: now + (ms ?? 0), fn });
    return id;
  }
  return realSetTimeout(fn, ms, ...rest);
}) as unknown;
(globalThis as unknown as { clearTimeout: unknown }).clearTimeout = ((id: unknown) => {
  if (typeof id === "number" && id >= 100_000) {
    timers = timers.filter((t) => t.id !== id);
    return;
  }
  realClearTimeout(id as Parameters<typeof clearTimeout>[0]);
}) as unknown;
const realDateNow = Date.now;
// Element events below are fired outside act on purpose (like real media events); keep logs short.
const realConsoleError = console.error;
console.error = (...args: unknown[]) => {
  if (typeof args[0] === "string" && args[0].includes("not wrapped in act")) return;
  realConsoleError(...args);
};
console.warn = () => undefined;
Date.now = () => 1_800_000_000_000 + now;

async function flush() {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await new Promise((resolve) => realSetTimeout(resolve, 0));
    });
  }
}
async function advance(ms: number) {
  const until = now + ms;
  for (;;) {
    const due = timers.filter((t) => t.at <= until).sort((a, b) => a.at - b.at)[0];
    if (!due) break;
    timers = timers.filter((t) => t !== due);
    now = due.at;
    await act(async () => due.fn());
    await flush();
  }
  now = until;
  await flush();
}

// Chromium-like element: removeAttribute("src") + load() keeps the old currentSrc.
class FakeAudio {
  attrs = new Map<string, string>();
  currentSrc = "";
  networkState = 0;
  readyState = 0;
  paused = true;
  error: null = null;
  duration = NaN;
  preload = "auto";
  private time = 0;
  private listeners = new Map<string, Set<() => void>>();
  private pending: Array<(error: Error) => void> = [];
  events: string[] = [];
  get currentTime() { return this.time; }
  set currentTime(value: number) {
    this.time = value;
    this.emit("seeking");
  }
  getAttribute(name: string) { return this.attrs.get(name) ?? null; }
  removeAttribute(name: string) { this.attrs.delete(name); }
  set src(value: string) {
    // Setting src runs resource selection: currentSrc follows (as in Chromium).
    this.attrs.set("src", value);
    this.currentSrc = value;
    if (this.networkState === 0) this.networkState = 1;
  }
  get src() { return this.attrs.get("src") ?? ""; }
  addEventListener(name: string, fn: () => void) {
    if (!this.listeners.has(name)) this.listeners.set(name, new Set());
    this.listeners.get(name)!.add(fn);
  }
  removeEventListener(name: string, fn: () => void) { this.listeners.get(name)?.delete(fn); }
  emit(name: string) {
    this.events.push(name);
    for (const fn of [...(this.listeners.get(name) ?? [])]) fn();
  }
  private abortPending() {
    const pending = this.pending;
    this.pending = [];
    for (const reject of pending) {
      const error = new Error("interrupted");
      error.name = "AbortError";
      reject(error);
    }
  }
  load() {
    this.abortPending();
    const wasActive = this.networkState !== 0;
    this.readyState = 0;
    this.time = 0;
    this.duration = NaN;
    if (wasActive) {
      this.emit("abort");
      this.emit("emptied");
    }
    const src = this.getAttribute("src");
    if (!src) {
      this.networkState = 0; // NETWORK_EMPTY, currentSrc intentionally kept
      this.paused = true;
      return;
    }
    this.currentSrc = src;
    this.networkState = 2;
    this.emit("loadstart");
  }
  play(): Promise<void> {
    this.paused = false;
    this.emit("play");
    if (this.readyState < 3) this.emit("waiting");
    // Never resolves on its own: the network does not deliver (the stall).
    return new Promise((_resolve, reject) => { this.pending.push(reject); });
  }
  pause() {
    this.abortPending();
    if (!this.paused) {
      this.paused = true;
      this.emit("pause");
    }
  }
  tick(seconds: number) {
    // Playback progress (no seek): the media clock moves on its own.
    this.time = seconds;
    this.emit("timeupdate");
  }
  metadata(duration = 600) {
    this.readyState = 1;
    this.duration = duration;
    this.emit("durationchange");
    this.emit("loadedmetadata");
  }
  startPlaying() {
    this.readyState = 4;
    this.abortPending();
    this.emit("canplay");
    this.emit("playing");
  }
}

// Network doubles.
type SignCall = { trackId: string; stage: string | null; attempt: number | null; resolve: (url: string) => void; signal: AbortSignal };
const signCalls: SignCall[] = [];
let autoSign = true;
let hangBlob = false;
let signCounter = 0;
async function fetchAudio(trackId: string, signal: AbortSignal, diag?: { stage: string; attempt: number; events: string[] }) {
  if (diag) {
    const json = JSON.stringify(diag);
    assert.doesNotMatch(json, /https?:|blob:|sig=|token/i, "diag never carries URLs or tokens");
  }
  return new Promise<{ ok: true; url: string } | { ok: false; reason: string }>((resolve) => {
    const call: SignCall = {
      trackId,
      stage: diag?.stage ?? null,
      attempt: diag?.attempt ?? null,
      signal,
      resolve: (url) => resolve({ ok: true, url }),
    };
    signCalls.push(call);
    signal.addEventListener("abort", () => resolve({ ok: false, reason: "aborted" }));
    if (autoSign) {
      signCounter += 1;
      const url = "https://storage.invalid/a" + signCounter + ".mp3?sig=x";
      queueMicrotask(() => call.resolve(url));
    }
  });
}
const blobFetches: string[] = [];
(globalThis as unknown as { fetch: unknown }).fetch = (async (url: string, init?: { signal?: AbortSignal }) => {
  blobFetches.push(url);
  if (hangBlob) {
    await new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
    });
  }
  return new Response(new Uint8Array(64), { headers: { "content-type": "audio/mpeg" } });
}) as unknown;
let blobCounter = 0;
URL.createObjectURL = (() => "blob:max-test-" + ++blobCounter) as typeof URL.createObjectURL;
URL.revokeObjectURL = (() => undefined) as typeof URL.revokeObjectURL;

const { useMaxAudioPlayback } = await import("../src/components/max/useMaxAudioPlayback");
type Hook = ReturnType<typeof useMaxAudioPlayback>;

const session = {
  authorSlug: "author",
  productSlug: "poslanie",
  title: "Послание",
  authorName: null,
  formatLabel: null,
  coverUrl: null,
  playbackMode: "full" as const,
  tracks: [{ trackId: "d28af8d8-0000-4000-8000-000000000001", title: "Послание", position: 1, durationSeconds: 600, coverUrl: null }],
};

async function mount() {
  const audio = new FakeAudio();
  let hook!: Hook;
  function Probe() {
    hook = useMaxAudioPlayback({ session, fetchAudio });
    (hook.audioRef as { current: unknown }).current = audio;
    return null;
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(createElement(Probe)));
  await flush();
  return { audio, get hook() { return hook; }, root };
}
const press = async (h: Hook) => { await act(async () => h.play()); await flush(); };
const pausePress = async (h: Hook) => { await act(async () => h.pause()); await flush(); };
const diagCalls = () => signCalls.filter((c) => c.stage !== null);

// --- 1. Exact production sequence: seeks, press, stall, pause during the re-sign, press again ... ---
{
  signCalls.length = 0;
  autoSign = true;
  const t = await mount();
  // The prime signs in advance (as on main); simulate its metadata load.
  t.audio.metadata();
  // First listen works, then the user pauses and seeks around while paused.
  await press(t.hook);
  t.audio.startPlaying();
  await flush();
  await pausePress(t.hook);
  await act(async () => t.hook.seek(148));
  await act(async () => t.hook.seek(205));
  t.audio.readyState = 1; // after the seek the new range never arrives
  // Press 1: stall after 8 s, attempt 0 re-signs. The re-sign hangs (slow network).
  autoSign = false;
  await press(t.hook);
  await advance(8_000);
  assert.deepEqual(diagCalls().map((c) => [c.stage, c.attempt]), [["stall_resign", 0]]);
  // The user taps «Пауза» while the re-sign is still pending, then «Слушать» again.
  await advance(5_000);
  await pausePress(t.hook);
  await press(t.hook);
  await advance(8_000);
  // Old code: ["stall_resign", 0] again. Now the ladder escalates to the blob download.
  assert.deepEqual(diagCalls().map((c) => [c.stage, c.attempt]), [["stall_resign", 0], ["stall_blob", 1]]);
  const blobSign = diagCalls()[1];
  blobSign.resolve("https://storage.invalid/blob-source.mp3?sig=x");
  await flush();
  assert.equal(blobFetches.length, 1, "bounded blob download ran");
  assert.equal(t.audio.getAttribute("src"), "blob:max-test-1");
  t.audio.metadata();
  assert.equal(t.audio.currentTime, 205, "blob source resumes at the listener's position");
  t.audio.startPlaying();
  await flush();
  assert.equal(t.hook.isPlaying, true);
  assert.equal(t.hook.error, null);
  // After real playback the ladder starts over: a later stall re-signs first.
  t.audio.readyState = 1;
  await pausePress(t.hook);
  await press(t.hook);
  await advance(8_000);
  assert.deepEqual(diagCalls().slice(2).map((c) => [c.stage, c.attempt]), [["stall_resign", 0]]);
  await act(async () => t.root.unmount());
  timers = [];
}

// --- 2. Give up, press again on the emptied element, pause before metadata, press, stall ---
{
  signCalls.length = 0;
  blobFetches.length = 0;
  autoSign = true;
  const t = await mount();
  t.audio.metadata();
  await press(t.hook);
  t.audio.startPlaying();
  await flush();
  await pausePress(t.hook);
  await act(async () => t.hook.seek(120));
  t.audio.readyState = 1;
  autoSign = false;
  await press(t.hook);
  await advance(8_000); // attempt 0 re-sign hangs
  await advance(10_000); // sign timeout -> give up, source cleared
  assert.equal(t.hook.error, "Не удалось начать воспроизведение.");
  assert.equal(t.audio.getAttribute("src"), null);
  assert.equal(t.audio.networkState, 0);
  assert.ok(t.audio.currentSrc, "Chromium keeps the stale currentSrc");
  // Next press: the emptied element is not a source, so the press signs a fresh URL.
  const before = signCalls.length;
  autoSign = true;
  await press(t.hook);
  const fresh = signCalls.slice(before);
  assert.equal(fresh.length, 1);
  assert.equal(fresh[0].stage, null, "a plain signing request (loadTrack), not a bare play()");
  assert.ok(t.audio.getAttribute("src"));
  // The user pauses before metadata arrives, then presses again; it stalls again.
  await pausePress(t.hook);
  autoSign = false;
  await press(t.hook);
  await advance(8_000);
  const last = diagCalls().at(-1)!;
  assert.deepEqual([last.stage, last.attempt], ["stall_blob", 1], "after giving up a new stall goes straight to the blob");
  last.resolve("https://storage.invalid/blob2.mp3?sig=x");
  await flush();
  assert.equal(blobFetches.length, 1);
  t.audio.metadata();
  assert.equal(t.audio.currentTime, 120, "position survives give-up, reload and pause before metadata");
  await act(async () => t.root.unmount());
  timers = [];
}

// --- 2b. Give up, press: metadata arrives (our position restore seeks) but no audio data ---
{
  signCalls.length = 0;
  blobFetches.length = 0;
  autoSign = true;
  const t = await mount();
  t.audio.metadata();
  await press(t.hook);
  t.audio.startPlaying();
  await flush();
  await pausePress(t.hook);
  await act(async () => t.hook.seek(90));
  t.audio.readyState = 1;
  autoSign = false;
  await press(t.hook);
  await advance(18_000); // attempt 0 re-sign hangs, times out, give up
  assert.equal(t.hook.error, "Не удалось начать воспроизведение.");
  autoSign = true;
  await press(t.hook); // signs fresh, resumes at 90
  t.audio.metadata(); // the restore seek to 90 fires "seeking"
  assert.equal(t.audio.currentTime, 90);
  autoSign = false;
  await advance(8_000);
  const last = diagCalls().at(-1)!;
  assert.deepEqual([last.stage, last.attempt], ["stall_blob", 1], "our own restore seek must not hide a dead start");
  await act(async () => t.root.unmount());
  timers = [];
}

// --- 3. Normal playback and normal seeks never trigger recovery ---
{
  signCalls.length = 0;
  autoSign = true;
  const t = await mount();
  t.audio.metadata();
  await press(t.hook);
  t.audio.startPlaying();
  await flush();
  // Seek during playback: buffering, then data again.
  await act(async () => t.hook.seek(300));
  t.audio.readyState = 1;
  t.audio.emit("waiting");
  await advance(3_000);
  t.audio.startPlaying();
  await advance(20_000);
  // Pause, seek while paused, press; data arrives quickly.
  await pausePress(t.hook);
  await act(async () => t.hook.seek(50));
  t.audio.readyState = 1;
  await press(t.hook);
  await advance(2_000);
  t.audio.startPlaying();
  await advance(30_000);
  // Slow buffering after a seek right after the press is not a dead start.
  await pausePress(t.hook);
  await press(t.hook);
  await act(async () => t.hook.seek(80));
  t.audio.readyState = 1;
  await advance(30_000);
  assert.equal(diagCalls().length, 0, "no stall recovery during normal playback and seeks");
  assert.equal(t.hook.error, null);
  await act(async () => t.root.unmount());
  timers = [];
}

const MID_ERROR = "Не удалось начать воспроизведение.";
const midDiag = () => diagCalls().filter((c) => c.stage === "stall_mid_blob");

// --- 4. t1741u desktop MAX: primed press plays 0:03, then waits forever ("Пауза", 0:03 / 18:54) ---
{
  signCalls.length = 0;
  blobFetches.length = 0;
  autoSign = true;
  hangBlob = false;
  const t = await mount();
  assert.equal(t.audio.preload, "metadata", "the primed URL loads only metadata before a press");
  t.audio.metadata(1135);
  await press(t.hook);
  assert.equal(t.audio.preload, "auto", "a real press buffers ahead (no metadata-only range)");
  t.audio.startPlaying();
  await flush();
  t.audio.tick(3);
  t.audio.readyState = 2;
  t.audio.emit("waiting");
  t.audio.emit("stalled");
  await advance(9_000);
  assert.equal(diagCalls().length, 0, "a few seconds of buffering are not a stall");
  await advance(1_000);
  assert.deepEqual(diagCalls().map((c) => [c.stage, c.attempt]), [["stall_mid_blob", 0]]);
  await flush();
  assert.equal(blobFetches.length, 1, "the whole file is downloaded once (bounded)");
  assert.match(t.audio.getAttribute("src") ?? "", /^blob:max-test-/);
  t.audio.metadata(1135);
  assert.equal(t.audio.currentTime, 3, "the blob resumes at 0:03");
  t.audio.startPlaying();
  await flush();
  assert.equal(t.hook.isPlaying, true);
  assert.equal(t.hook.error, null);
  // Normal buffering on the blob that recovers is left alone.
  t.audio.tick(20);
  t.audio.readyState = 2;
  t.audio.emit("waiting");
  await advance(4_000);
  t.audio.startPlaying();
  await advance(20_000);
  assert.equal(diagCalls().length, 1);
  // Even the downloaded file stalls: clear error, no download loop, position kept.
  t.audio.tick(40);
  t.audio.readyState = 2;
  t.audio.emit("waiting");
  await advance(10_000);
  assert.equal(t.hook.error, MID_ERROR);
  assert.equal(t.hook.isPlaying, false);
  assert.equal(diagCalls().length, 1, "no second download");
  assert.equal(blobFetches.length, 1);
  await press(t.hook);
  t.audio.metadata(1135);
  assert.equal(t.audio.currentTime, 40, "the next press resumes where it stopped");
  await act(async () => t.root.unmount());
  timers = [];
}

// --- 5. Mid-playback buffering that recovers, a pause or a seek never triggers the download ---
{
  signCalls.length = 0;
  blobFetches.length = 0;
  autoSign = true;
  const t = await mount();
  t.audio.metadata(1135);
  await press(t.hook);
  t.audio.startPlaying();
  await flush();
  // Buffering 6 s, then data again.
  t.audio.tick(30);
  t.audio.readyState = 2;
  t.audio.emit("waiting");
  await advance(6_000);
  t.audio.startPlaying();
  await advance(30_000);
  // Buffering, the user pauses: nothing happens while paused.
  t.audio.tick(60);
  t.audio.readyState = 2;
  t.audio.emit("waiting");
  await advance(3_000);
  await pausePress(t.hook);
  await advance(60_000);
  // Press, then a slow start (5 s) before any "playing": not a mid-playback stall.
  await act(async () => t.hook.seek(200));
  t.audio.readyState = 1;
  await press(t.hook);
  t.audio.emit("waiting");
  await advance(5_000);
  // Playing, seek, data comes after 5 s.
  t.audio.startPlaying();
  await flush();
  await act(async () => t.hook.seek(500));
  t.audio.readyState = 1;
  t.audio.emit("waiting");
  await advance(5_000);
  t.audio.startPlaying();
  await advance(30_000);
  // Buffering where the clock still moves (readyState drops but time advances) is not stuck.
  t.audio.readyState = 2;
  t.audio.emit("waiting");
  t.audio.tick(505);
  await advance(10_000);
  assert.equal(midDiag().length, 0, "no mid-playback recovery during normal playback");
  assert.equal(blobFetches.length, 0);
  assert.equal(t.hook.error, null);
  await act(async () => t.root.unmount());
  timers = [];
}

// --- 6. The element resumes on its own while the recovery signs or downloads: keep it ---
{
  signCalls.length = 0;
  blobFetches.length = 0;
  autoSign = false;
  const t = await mount();
  signCalls.at(-1)?.resolve("https://storage.invalid/prime.mp3?sig=x");
  await flush();
  t.audio.metadata(1135);
  await press(t.hook);
  t.audio.startPlaying();
  await flush();
  t.audio.tick(3);
  t.audio.readyState = 2;
  t.audio.emit("waiting");
  await advance(10_000);
  assert.equal(midDiag().length, 1);
  const srcBefore = t.audio.getAttribute("src");
  t.audio.startPlaying(); // the network woke up
  await flush();
  midDiag()[0].resolve("https://storage.invalid/late.mp3?sig=x");
  await flush();
  assert.equal(blobFetches.length, 0, "no download after the element resumed");
  assert.equal(t.audio.getAttribute("src"), srcBefore, "the playing source is kept");
  // A later real stall of the same track still gets its first download (the cancelled try does not count).
  autoSign = true;
  t.audio.tick(30);
  t.audio.readyState = 2;
  t.audio.emit("waiting");
  await advance(10_000);
  await flush();
  assert.equal(midDiag().length, 2);
  assert.equal(blobFetches.length, 1, "the first real download runs");
  assert.equal(t.hook.error, null);
  t.audio.metadata(1135);
  assert.equal(t.audio.currentTime, 30);
  await act(async () => t.root.unmount());
  timers = [];
}
{
  signCalls.length = 0;
  blobFetches.length = 0;
  autoSign = true;
  hangBlob = true;
  const t = await mount();
  t.audio.metadata(1135);
  await press(t.hook);
  t.audio.startPlaying();
  await flush();
  t.audio.tick(3);
  t.audio.readyState = 2;
  t.audio.emit("waiting");
  await advance(10_000);
  await flush();
  assert.equal(blobFetches.length, 1, "download started");
  const srcBefore = t.audio.getAttribute("src");
  await pausePress(t.hook);
  await advance(90_000);
  assert.equal(t.audio.getAttribute("src"), srcBefore, "a pause cancels the swap");
  assert.equal(t.hook.error, null);
  hangBlob = false;
  await act(async () => t.root.unmount());
  timers = [];
}
// --- 7. A user seek while the mid-playback recovery signs: the seek wins, no jump back ---
{
  signCalls.length = 0;
  blobFetches.length = 0;
  autoSign = true;
  hangBlob = false;
  const t = await mount();
  t.audio.metadata(1135);
  await press(t.hook);
  t.audio.startPlaying();
  await flush();
  t.audio.tick(3);
  t.audio.readyState = 2;
  autoSign = false;
  t.audio.emit("waiting");
  await advance(10_000);
  assert.equal(midDiag().length, 1);
  const srcBefore = t.audio.getAttribute("src");
  await act(async () => t.hook.seek(600)); // the user moves on before "playing"
  midDiag()[0].resolve("https://storage.invalid/old-pos.mp3?sig=x");
  await flush();
  assert.equal(blobFetches.length, 0, "a recovery for the old position is dropped");
  assert.equal(t.audio.getAttribute("src"), srcBefore);
  assert.equal(t.audio.currentTime, 600, "no jump back to 0:03");
  assert.equal(t.hook.error, null);
  await act(async () => t.root.unmount());
  timers = [];
}

// --- 8. "stalled" while buffered audio still plays, progress, then the real freeze ---
{
  signCalls.length = 0;
  blobFetches.length = 0;
  autoSign = true;
  hangBlob = false;
  const t = await mount();
  t.audio.metadata(1135);
  await press(t.hook);
  t.audio.startPlaying();
  await flush();
  t.audio.tick(3);
  t.audio.emit("stalled"); // network hiccup, buffered audio keeps playing (readyState 4)
  await advance(3_000);
  t.audio.tick(6);
  await advance(2_000);
  t.audio.readyState = 2;
  t.audio.emit("waiting"); // now it really ran out at 0:06
  for (let i = 0; i < 3; i += 1) {
    await advance(3_000);
    t.audio.emit("stalled"); // repeated "stalled" must not push the deadline back
  }
  assert.equal(midDiag().length, 0);
  await advance(1_000); // 10 s after "waiting"
  assert.equal(midDiag().length, 1, "the freeze after progress is still recovered");
  await flush();
  assert.equal(blobFetches.length, 1);
  t.audio.metadata(1135);
  assert.equal(t.audio.currentTime, 6);
  await act(async () => t.root.unmount());
  timers = [];
}
// --- 8b. "stalled", progress, readyState drops without a "waiting" event: re-checked from there ---
{
  signCalls.length = 0;
  blobFetches.length = 0;
  autoSign = true;
  const t = await mount();
  t.audio.metadata(1135);
  await press(t.hook);
  t.audio.startPlaying();
  await flush();
  t.audio.tick(3);
  t.audio.emit("stalled");
  await advance(4_000);
  t.audio.tick(7);
  t.audio.readyState = 2;
  await advance(6_000); // first check: it moved, so watch again from 0:07
  assert.equal(midDiag().length, 0);
  await advance(9_000);
  assert.equal(midDiag().length, 0);
  await advance(1_000);
  assert.equal(midDiag().length, 1);
  await flush();
  t.audio.metadata(1135);
  assert.equal(t.audio.currentTime, 7);
  await act(async () => t.root.unmount());
  timers = [];
}

// --- 9. A user seek after the blob is applied but before its metadata: the seek wins ---
{
  signCalls.length = 0;
  blobFetches.length = 0;
  autoSign = true;
  hangBlob = false;
  const t = await mount();
  t.audio.metadata(1135);
  await press(t.hook);
  t.audio.startPlaying();
  await flush();
  t.audio.tick(3);
  t.audio.readyState = 2;
  t.audio.emit("waiting");
  await advance(10_000);
  await flush();
  assert.match(t.audio.getAttribute("src") ?? "", /^blob:max-test-/);
  await act(async () => t.hook.seek(500));
  t.audio.metadata(1135);
  assert.equal(t.audio.currentTime, 500, "no jump back to 0:03 when metadata arrives");
  await act(async () => t.root.unmount());
  timers = [];
}

// --- 10. Buffering events during a slow download do not start (and abort) another recovery ---
{
  signCalls.length = 0;
  blobFetches.length = 0;
  autoSign = true;
  hangBlob = true;
  const t = await mount();
  t.audio.metadata(1135);
  await press(t.hook);
  t.audio.startPlaying();
  await flush();
  t.audio.tick(3);
  t.audio.readyState = 2;
  t.audio.emit("waiting");
  await advance(10_000);
  await flush();
  assert.equal(blobFetches.length, 1, "download started");
  for (let i = 0; i < 10; i += 1) {
    t.audio.emit(i % 2 ? "waiting" : "stalled");
    await advance(5_000);
  }
  assert.equal(midDiag().length, 1, "no second recovery while the first one owns playback");
  assert.equal(blobFetches.length, 1);
  assert.equal(t.hook.error, null);
  await advance(40_000); // the 90 s download deadline ends in the clear error, not a silent freeze
  assert.equal(t.hook.error, MID_ERROR);
  assert.equal(midDiag().length, 1);
  hangBlob = false;
  await act(async () => t.root.unmount());
  timers = [];
}

Date.now = realDateNow;
console.log("max-playback-stall-hook-unit: ok");
