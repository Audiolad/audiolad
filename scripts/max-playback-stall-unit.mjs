import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  MAX_MID_PLAY_STALL_MS,
  MAX_PLAY_STALL_MS,
  MAX_STALL_BLOB_MAX_BYTES,
  buildMaxPlaybackDiag,
  decideMaxStallRecovery,
  isMaxMidPlaybackStalled,
  isMaxPlaybackStalled,
  pushMaxTraceEvent,
  readMaxResponseBounded,
  sanitizeMaxPlaybackDiag,
} from "../src/lib/max/playback-stall.ts";

// Recovery ladder: sign again, then download as a blob, then give up.
assert.equal(decideMaxStallRecovery(0), "resign");
assert.equal(decideMaxStallRecovery(1), "blob");
assert.equal(decideMaxStallRecovery(2), "fail");
assert.equal(decideMaxStallRecovery(9), "fail");
assert.ok(MAX_PLAY_STALL_MS >= 5_000 && MAX_PLAY_STALL_MS <= 15_000);
assert.ok(MAX_STALL_BLOB_MAX_BYTES >= 50 * 1024 * 1024);

// The exact screenshot state: play accepted, no data yet, no error.
const stalled = { hasSource: true, intendedPlaying: true, paused: false, hasError: false, readyState: 0 };
assert.equal(isMaxPlaybackStalled(stalled), true);
assert.equal(isMaxPlaybackStalled({ ...stalled, readyState: 1 }), true);
assert.equal(isMaxPlaybackStalled({ ...stalled, readyState: 2 }), false);
assert.equal(isMaxPlaybackStalled({ ...stalled, readyState: 4 }), false);
assert.equal(isMaxPlaybackStalled({ ...stalled, paused: true }), false);
assert.equal(isMaxPlaybackStalled({ ...stalled, intendedPlaying: false }), false);
assert.equal(isMaxPlaybackStalled({ ...stalled, hasError: true }), false);
assert.equal(isMaxPlaybackStalled({ ...stalled, hasSource: false }), false);

// Trace buffer: bounded, names reduced to letters, offsets clamped.
let trace = [];
for (let i = 0; i < 40; i += 1) trace = pushMaxTraceEvent(trace, "play", i * 10);
assert.equal(trace.length, 16);
assert.equal(trace[15], "play@390");
assert.deepEqual(pushMaxTraceEvent([], "Load-Start 1", 5), ["loadstart@5"]);
assert.deepEqual(pushMaxTraceEvent([], "123", 5), []);
assert.deepEqual(pushMaxTraceEvent([], "x", -5), ["x@0"]);
assert.deepEqual(pushMaxTraceEvent([], "x", 5_000_000), ["x@999999"]);

const mac =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";
const diag = buildMaxPlaybackDiag({
  stage: "stall_resign",
  attempt: 0,
  readyState: 0,
  networkState: 2,
  paused: false,
  primedAtMs: 1_000,
  nowMs: 121_400,
  visibility: "visible",
  userAgent: mac,
  mode: "full",
  events: ["press@1", "play@2"],
});
assert.deepEqual(diag, {
  stage: "stall_resign",
  attempt: 0,
  readyState: 0,
  networkState: 2,
  paused: false,
  primed: true,
  primedAgeSec: 120,
  visibility: "visible",
  client: "mac-chrome",
  mode: "full",
  events: ["press@1", "play@2"],
});
assert.deepEqual(sanitizeMaxPlaybackDiag(JSON.parse(JSON.stringify(diag))), diag);
assert.equal(
  buildMaxPlaybackDiag({ ...diag, primedAtMs: null, nowMs: 5, visibility: "weird", userAgent: null }).visibility,
  "unknown",
);
assert.equal(
  buildMaxPlaybackDiag({ ...diag, primedAtMs: null, nowMs: 5, userAgent: mac, visibility: "visible" }).primedAgeSec,
  null,
);

// Server sanitizer: fixed fields only; anything unexpected drops the whole report.
const bad = (patch) => sanitizeMaxPlaybackDiag({ ...diag, ...patch });
assert.equal(bad({ stage: "Stall resign" }), null);
assert.equal(bad({ attempt: 99 }), null);
assert.equal(bad({ readyState: 7 }), null);
assert.equal(bad({ networkState: -1 }), null);
assert.equal(bad({ paused: "no" }), null);
assert.equal(bad({ visibility: "<script>" }), null);
assert.equal(bad({ client: "Mac OS 10.15 Chrome 159" }), null);
assert.equal(bad({ mode: "other" }), null);
assert.equal(bad({ primedAgeSec: -1 }), null);
assert.equal(bad({ events: ["https://example.test/?token=abc"] }), null);
assert.equal(bad({ events: Array.from({ length: 17 }, () => "play@1") }), null);
assert.equal(sanitizeMaxPlaybackDiag(null), null);
assert.equal(sanitizeMaxPlaybackDiag([]), null);
assert.equal(sanitizeMaxPlaybackDiag("x"), null);
const extra = sanitizeMaxPlaybackDiag({ ...diag, cookie: "secret", url: "https://x.test/?token=1" });
assert.deepEqual(extra, diag, "unknown keys are not copied");

// Hook wiring.
const hook = readFileSync(join(process.cwd(), "src/components/max/useMaxAudioPlayback.ts"), "utf8");
assert.match(hook, /armStallWatchdog\(input\.generation\)/, "applySource arms the watchdog before awaiting play()");
const direct = hook.slice(hook.indexOf("const startDirectPlay = useCallback"), hook.indexOf("const play = useCallback"));
assert.match(direct, /armStallWatchdog\(generation\)/);
assert.ok(direct.indexOf("armStallWatchdog(generation)") < direct.indexOf("audio.play()"));
const onPlayingFn = hook.slice(hook.indexOf("const onPlaying = "), hook.indexOf("const onPause = "));
assert.match(onPlayingFn, /clearStallTimer\(\)/);
assert.match(onPlayingFn, /stallAttemptRef\.current = 0/);
const pauseFn = hook.slice(hook.indexOf("const pause = useCallback"), hook.indexOf("const seek = useCallback"));
assert.match(pauseFn, /clearStallTimer\(\)/);
const invalidateFn = hook.slice(hook.indexOf("const invalidatePlayback = useCallback"), hook.indexOf("const applySource = useCallback"));
assert.match(invalidateFn, /clearStallTimer\(\)/);
const recoverFn = hook.slice(hook.indexOf("const recoverStalledPlayback"), hook.indexOf("onStallRef.current = "));
assert.match(recoverFn, /isMaxPlaybackStalled\(/);
assert.match(recoverFn, /fetchAudioRef\.current\(trackId, controller\.signal, diag\)/);
assert.match(recoverFn, /action === "blob"/);
assert.match(recoverFn, /URL\.createObjectURL\(blob\)/);
assert.match(recoverFn, /failStalledPlayback\(\)/);
assert.match(hook, /audio\.preload = "metadata"/);
assert.doesNotMatch(hook, /—/);

// The product page sends the snapshot with the signing request; the route logs sanitized fields only.
const home = readFileSync(join(process.cwd(), "src/components/max/MaxAuthenticatedHome.tsx"), "utf8");
assert.match(home, /\.\.\.\(diag \? \{ diag \} : \{\}\)/);
const route = readFileSync(join(process.cwd(), "src/app/api/max/playback/audio/route.ts"), "utf8");
assert.match(route, /sanitizeMaxPlaybackDiag\(parsed\.body\.diag\)/);
assert.ok(route.indexOf("verifyMaxPlaybackTicket") < route.indexOf("sanitizeMaxPlaybackDiag(parsed.body.diag)"), "only ticket holders can log");
assert.doesNotMatch(route, /console\.warn\([^)]*(initData|cookie|token)/i);
const playerSrc = readFileSync(join(process.cwd(), "src/lib/max/playback-stall.ts"), "utf8");
assert.doesNotMatch(playerSrc, /—/);


// Bounded body read: the real byte count is enforced, not only Content-Length.
{
  const ok = await readMaxResponseBounded(
    new Response(new Uint8Array(100), { headers: { "content-type": "audio/mpeg" } }),
    1000,
  );
  assert.equal(ok.size, 100);
  assert.equal(ok.type, "audio/mpeg");
  // No content-length (streamed) but a body above the cap.
  const stream = new ReadableStream({
    start(controller) {
      for (let i = 0; i < 5; i += 1) controller.enqueue(new Uint8Array(400));
      controller.close();
    },
  });
  await assert.rejects(readMaxResponseBounded(new Response(stream), 1000), /blob_too_large/);
  // A lying content-length is not trusted, a big declared one is rejected early.
  await assert.rejects(
    readMaxResponseBounded(
      new Response(new Uint8Array(10), { headers: { "content-length": "5000" } }),
      1000,
    ),
    /blob_too_large/,
  );
}

// Race guards: tokens, pause epoch, full-mode only.
assert.match(hook, /clearStallTimer\(stallToken\)/);
assert.doesNotMatch(onPauseSlice(), /clearStallTimer/);
assert.match(hook, /session\.playbackMode !== "full"[\s\S]{0,80}return null/);
assert.match(hook, /pauseEpochRef\.current === pauseEpoch/);
assert.match(hook, /readMaxResponseBounded\(response, MAX_STALL_BLOB_MAX_BYTES\)/);
function onPauseSlice() {
  const a = hook.indexOf("const onPause = ");
  return hook.slice(a, hook.indexOf("const onEnded = ", a)).replace(/\/\/.*$/gm, "");
}


// Allowlists: free text in stage / client / events is rejected.
{
  const good = buildMaxPlaybackDiag({
    stage: "stall_resign", attempt: 0, readyState: 0, networkState: 3, paused: false,
    primedAtMs: null, nowMs: 1, visibility: "visible",
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X) Chrome/159.0 Safari/537.36",
    mode: "full", events: ["press@0", "play@3", "loadstart@9"],
  });
  assert.ok(sanitizeMaxPlaybackDiag(good));
  assert.equal(sanitizeMaxPlaybackDiag(good).client, "mac-chrome");
  assert.equal(sanitizeMaxPlaybackDiag({ ...good, stage: "sometokenvalue" }), null);
  assert.equal(sanitizeMaxPlaybackDiag({ ...good, client: "secret-token" }), null);
  assert.equal(sanitizeMaxPlaybackDiag({ ...good, events: ["secrettoken@5"] }), null);
}
assert.match(hook, /sourceEpochRef\.current !== sourceEpoch/);
assert.match(hook, /clearCurrentMediaSource = useCallback\(\(\) => \{[\s\S]{0,260}sourceEpochRef\.current \+= 1/);
const liveFn = hook.slice(hook.indexOf("const ownsRecovery = "), hook.indexOf("const result = await fetchAudioRef"));
assert.match(liveFn, /isMaxPlaybackStalled\(/);


// Recovery timeouts, press supersedes recovery, blob freed on failure.
assert.match(hook, /armDeadline\(MAX_STALL_SIGN_TIMEOUT_MS\)/);
assert.match(hook, /armDeadline\(MAX_STALL_BLOB_TIMEOUT_MS\)/);
assert.match(hook, /timedOut && ownsRecovery\(\)/);
const failFn = hook.slice(hook.indexOf("const failStalledPlayback"), hook.indexOf("const recoverStalledPlayback"));
assert.match(failFn, /revokeObjectUrl\(\)/);
const directFn = hook.slice(hook.indexOf("const startDirectPlay = useCallback"), hook.indexOf("const play = useCallback"));
assert.match(directFn, /pauseEpochRef\.current \+= 1;[\s\S]*stopRequests\(\)/);


// Recovery keeps the listener position.
assert.match(hook, /await applySource\(\{ url, resumeAt, shouldPlay: true, generation, trackId, objectUrl \}\)/);


assert.match(hook, /Math\.max\(stallResumeRef\.current, nowAt\)/);
assert.ok((hook.match(/stallResumeRef\.current = 0;/g) ?? []).length >= 3);


// A seek or loaded data after the press means slow buffering, not a dead start.
assert.match(hook, /dataSeenRef\.current = true/);
assert.match(hook, /if \(dataSeenRef\.current\) \{\s*return;/);
assert.ok(sanitizeMaxPlaybackDiag({
  stage: "stall_blob", attempt: 1, readyState: 0, networkState: 2, paused: false, primed: true,
  primedAgeSec: 4, visibility: "visible", client: "mac-chrome", mode: "full",
  events: ["press@0", "loadeddata@5", "seeking@6"],
}));


assert.match(hook, /const ownsRecovery = \(\) =>\s*!dataSeenRef\.current &&/);


// t1737u: production Android post-seek stall. Every press reset the ladder to
// attempt 0, so four presses only ever re-signed and the blob fallback never ran.
{
  const { MAX_STALL_ATTEMPT_AFTER_FAIL, maxStallAttemptOnLoad } = await import("../src/lib/max/playback-stall.ts");
  const { hasMaxAudioElementSource } = await import("../src/lib/max/max-audio-playback.ts");
  assert.equal(maxStallAttemptOnLoad({ ladderTrackId: "t1", attempt: 1, trackId: "t1" }), 1);
  assert.equal(maxStallAttemptOnLoad({ ladderTrackId: "t1", attempt: 2, trackId: "t2" }), 0);
  assert.equal(maxStallAttemptOnLoad({ ladderTrackId: null, attempt: 2, trackId: "t1" }), 0);
  assert.equal(decideMaxStallRecovery(MAX_STALL_ATTEMPT_AFTER_FAIL), "blob");

  // Model of the hook's ladder (same rules as useMaxAudioPlayback) driven by element-level events.
  function run(steps, trackId = "t1") {
    const s = { attempt: 0, track: null, src: true, actions: [] };
    for (const step of steps) {
      if (step === "load") {
        s.attempt = maxStallAttemptOnLoad({ ladderTrackId: s.track, attempt: s.attempt, trackId });
        s.track = trackId;
        s.src = true;
      } else if (step === "press") {
        if (!s.src) {
          // Source was cleared after giving up: the press signs again (loadTrack).
          s.attempt = maxStallAttemptOnLoad({ ladderTrackId: s.track, attempt: s.attempt, trackId });
          s.track = trackId;
          s.src = true;
          s.actions.push("load");
        } else if (s.track !== trackId) {
          s.attempt = 0;
          s.track = trackId;
        }
      } else if (step === "stall") {
        const action = decideMaxStallRecovery(s.attempt);
        s.actions.push(action);
        if (action === "fail") {
          s.attempt = MAX_STALL_ATTEMPT_AFTER_FAIL;
          s.src = false;
        } else {
          s.attempt += 1;
        }
      } else if (step === "playing") {
        s.attempt = 0;
      }
      // "seeking" and "pause" do not touch the ladder.
    }
    return s.actions;
  }
  // seeking x3, pause, press, stall (resign), pause during the resign, press, stall ... as logged in prod.
  const prod = [
    "load", "seeking", "seeking", "seeking", "pause",
    "press", "stall", "pause", "seeking", "seeking",
    "press", "stall", "pause",
    "press", "stall", "pause",
    "press", "stall",
  ];
  assert.deepEqual(run(prod), ["resign", "blob", "fail", "load", "blob"]);
  // Normal playback and seeks: "playing" resets the ladder, a later stall starts with resign again.
  assert.deepEqual(
    run(["load", "press", "playing", "seeking", "seeking", "pause", "press", "playing", "seeking", "stall"]),
    ["resign"],
  );
  assert.deepEqual(run(["load", "press", "stall", "playing", "pause", "press", "stall"]), ["resign", "resign"]);
  // Desktop MAX (PR #1388/#1389): first stall re-signs, second escalates to blob.
  assert.deepEqual(run(["load", "press", "stall", "stall"]), ["resign", "blob"]);

  // Chromium keeps currentSrc after removeAttribute("src") + load(): the prod log showed a
  // press on an emptied element (networkState 0) that went to a bare play() and stalled again.
  const emptied = { getAttribute: () => null, currentSrc: "https://x.test/a.mp3", networkState: 0 };
  assert.equal(hasMaxAudioElementSource(emptied), false);
  assert.equal(hasMaxAudioElementSource({ ...emptied, networkState: 2 }), true);
  assert.equal(hasMaxAudioElementSource({ ...emptied, getAttribute: () => "https://x.test/a.mp3" }), true);
  assert.equal(hasMaxAudioElementSource({ getAttribute: () => null, currentSrc: "", networkState: 1 }), false);

  // Hook wiring.
  const directFn2 = hook.slice(hook.indexOf("const startDirectPlay = useCallback"), hook.indexOf("const play = useCallback"));
  assert.doesNotMatch(directFn2.replace(/if \(stallTrackRef\.current !== currentTrackIdRef\.current\) \{[\s\S]*?\}/, ""), /stallAttemptRef\.current = 0/,
    "a press must not reset the stall ladder of the same track");
  const loadFn = hook.slice(hook.indexOf("const loadTrack = useCallback"), hook.indexOf("const startDirectPlay = useCallback"));
  assert.match(loadFn, /maxStallAttemptOnLoad\(\{/);
  assert.doesNotMatch(loadFn, /stallAttemptRef\.current = 0/);
  assert.match(loadFn, /stallResumeRef\.current = Math\.max\(0, resumeAt\)/);
  const failFn2 = hook.slice(hook.indexOf("const failStalledPlayback"), hook.indexOf("const recoverStalledPlayback"));
  assert.match(failFn2, /stallAttemptRef\.current = MAX_STALL_ATTEMPT_AFTER_FAIL/);
  assert.match(failFn2, /stallFailedResumeRef\.current =/);
  const playFn = hook.slice(hook.indexOf("const play = useCallback"), hook.indexOf("const pause = useCallback"));
  assert.match(playFn, /void loadTrack\(trackIndex, true, resumeAt\)/);
  const onPlayingFn2 = hook.slice(hook.indexOf("const onPlaying = "), hook.indexOf("const onPause = "));
  assert.match(onPlayingFn2, /stallFailedResumeRef\.current = null/);
  const invalidateFn2 = hook.slice(hook.indexOf("const invalidatePlayback = useCallback"), hook.indexOf("const applySource = useCallback"));
  assert.match(invalidateFn2, /stallTrackRef\.current = null/);
}

// t1741u: desktop MAX plays ~3 s of the first range, then waits forever ("Пауза", 0:03).
{
  assert.ok(MAX_MID_PLAY_STALL_MS >= 8_000 && MAX_MID_PLAY_STALL_MS <= 20_000);
  const mid = { intendedPlaying: true, paused: false, hasError: false, readyState: 2, armedAt: 3, currentTime: 3.1 };
  assert.equal(isMaxMidPlaybackStalled(mid), true);
  assert.equal(isMaxMidPlaybackStalled({ ...mid, readyState: 1 }), true);
  assert.equal(isMaxMidPlaybackStalled({ ...mid, readyState: 3 }), false, "future data: just buffering");
  assert.equal(isMaxMidPlaybackStalled({ ...mid, currentTime: 6 }), false, "time moved: not stuck");
  assert.equal(isMaxMidPlaybackStalled({ ...mid, paused: true }), false);
  assert.equal(isMaxMidPlaybackStalled({ ...mid, intendedPlaying: false }), false);
  assert.equal(isMaxMidPlaybackStalled({ ...mid, hasError: true }), false);
  assert.equal(isMaxMidPlaybackStalled({ ...mid, currentTime: NaN }), false);
  const midDiag = { ...diag, stage: "stall_mid_blob", attempt: 0, primed: false, primedAgeSec: null };
  assert.deepEqual(sanitizeMaxPlaybackDiag(JSON.parse(JSON.stringify(midDiag))), midDiag);
  assert.equal(sanitizeMaxPlaybackDiag({ ...midDiag, stage: "stall_mid_other" }), null);
  // A real press buffers ahead: the primed preload="metadata" must not stay on.
  const src = readFileSync(join(process.cwd(), "src/components/max/useMaxAudioPlayback.ts"), "utf8");
  const direct = src.slice(src.indexOf("const startDirectPlay = useCallback"), src.indexOf("const play = useCallback"));
  assert.ok(direct.indexOf("ensureMaxFullPreload(audio)") > -1 && direct.indexOf("ensureMaxFullPreload(audio)") < direct.indexOf("audio.play()"));
}

console.log("max-playback-stall-unit: ok");
