"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  captureMaxRecoveryPosition,
  clampMaxSeek,
  decideMaxPrimedPress,
  decideMaxSignedUrlRecovery,
  describeMaxPlayRejection,
  hasMaxAudioElementSource,
  isMaxPlayInterruption,
  isStaleMaxAudioRequest,
  maxPlayRejectionUserMessage,
  maxTrackSwitchVisibleReset,
  nextMaxTrackIndex,
  previousMaxTrackIndex,
  shouldAcceptMaxAudioResponse,
  shouldApplyMaxSeekRestore,
  shouldIgnoreMaxTeardownMediaError,
  shouldPlayMaxAppliedSource,
  shouldReflectMaxPlayEvent,
  shouldAdvanceAfterMaxPreviewEnd,
  shouldClearMaxPreviewEndedAfterSeek,
  shouldReplayMaxPreviewFromStart,
  shouldResetMaxRecoveryCycle,
  shouldPrimeMaxAudioSource,
  shouldShowMaxTrackNavigation,
  shouldResumeAfterMaxResign,
  shouldRevokeMaxAudioObjectUrl,
  shouldStartMaxPrimaryPlayFetch,
  skipMaxPlayback,
  unlockMaxAudioElementInGesture,
} from "@/lib/max/max-audio-playback";
import {
  MAX_MID_PLAY_STALL_MS,
  MAX_PLAY_STALL_MS,
  MAX_STALL_ATTEMPT_AFTER_FAIL,
  MAX_STALL_BLOB_MAX_BYTES,
  MAX_STALL_BLOB_TIMEOUT_MS,
  MAX_STALL_SIGN_TIMEOUT_MS,
  readMaxResponseBounded,
  buildMaxPlaybackDiag,
  decideMaxStallRecovery,
  isMaxMidPlaybackStalled,
  isMaxPlaybackStalled,
  maxStallAttemptOnLoad,
  pushMaxTraceEvent,
  type MaxPlaybackDiag,
} from "@/lib/max/playback-stall";
import type { MaxPlaybackSession, MaxPlaybackTrack } from "@/lib/max/playback-types";

export type MaxAudioFetchResult =
  | { ok: true; url: string; objectUrl?: boolean }
  | { ok: false; reason: string };

type UseMaxAudioPlaybackInput = {
  session: MaxPlaybackSession;
  fetchAudio: (
    trackId: string,
    signal: AbortSignal,
    diag?: MaxPlaybackDiag,
  ) => Promise<MaxAudioFetchResult>;
};

function playbackErrorMessage(reason: string): string {
  if (reason === "access_required") {
    return "Для прослушивания нужен доступ к продукту.";
  }
  if (reason === "playback_expired") {
    return "Сессия прослушивания устарела. Закройте и снова откройте АудиоЛад в MAX.";
  }
  if (reason === "preview_unavailable") {
    return "Предпрослушивание пока недоступно.";
  }
  return "Не удалось загрузить аудио.";
}

const PLAY_START_ERROR = "Не удалось начать воспроизведение.";

/**
 * The primed source carries preload="metadata". Real playback must buffer ahead:
 * desktop MAX otherwise plays only the bytes of the metadata range (~3 s) and stops.
 */
function ensureMaxFullPreload(audio: HTMLAudioElement) {
  if (audio.preload !== "auto") {
    audio.preload = "auto";
  }
}

function reportPlayRejection(error: unknown, stage: string) {
  const diagnostic = describeMaxPlayRejection(
    error,
    typeof navigator === "undefined" ? null : navigator.userAgent,
    stage,
  );
  console.warn("[max-playback] play rejected", diagnostic);
}

export function useMaxAudioPlayback({
  session,
  fetchAudio,
}: UseMaxAudioPlaybackInput) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const generationRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const intendedPlayingRef = useRef(false);
  const recoveryAttemptedRef = useRef(false);
  const hadPlayingRef = useRef(false);
  const currentTrackIdRef = useRef<string | null>(null);
  const seekRestoreRef = useRef<(() => void) | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const fetchAudioRef = useRef(fetchAudio);
  // Signed URL put on the element before the first press (full listening only).
  const primedRef = useRef<{ trackId: string; at: number } | null>(null);
  const primeAttemptedRef = useRef<Set<string>>(new Set());
  // Stall watchdog: an accepted play() that never gets data (desktop MAX).
  const stallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stallAttemptRef = useRef(0);
  // Track the ladder belongs to, and where a given-up track should resume.
  const stallTrackRef = useRef<string | null>(null);
  const stallFailedResumeRef = useRef<{ trackId: string; at: number } | null>(null);
  const traceRef = useRef<string[]>([]);
  const traceStartRef = useRef(0);

  const [trackIndex, setTrackIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPreparing, setIsPreparing] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [previewEnded, setPreviewEnded] = useState(false);
  const [completed, setCompleted] = useState(false);

  const tracks = session.tracks;
  const currentTrack: MaxPlaybackTrack | null = tracks[trackIndex] ?? null;

  const clearSeekRestore = useCallback(() => {
    const audio = audioRef.current;
    const restore = seekRestoreRef.current;
    if (audio && restore) {
      audio.removeEventListener("loadedmetadata", restore);
    }
    seekRestoreRef.current = null;
  }, []);

  // Each armed watchdog gets a token; a late event or rejection that belongs to an
  // older play() passes its own token and must not cancel a newer watchdog.
  const stallTokenRef = useRef(0);
  const pauseEpochRef = useRef(0);
  const sourceEpochRef = useRef(0);
  const stallResumeRef = useRef(0);
  const dataSeenRef = useRef(false);
  // Mid-playback stall: the element played in this cycle, then waits with no progress.
  const midStallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playingInCycleRef = useRef(false);
  const playingEpochRef = useRef(0);
  const midStallBlobTrackRef = useRef<string | null>(null);
  // A user seek owns the position: a mid-playback recovery still in flight must not undo it.
  const userSeekEpochRef = useRef(0);
  // One owning mid-playback recovery at a time: buffering events during a slow download
  // must not start (and abort) another one.
  const midRecoveryTokenRef = useRef(0);
  const midRecoveryActiveRef = useRef<number | null>(null);
  const clearMidStallTimer = useCallback(() => {
    if (midStallTimerRef.current !== null) {
      clearTimeout(midStallTimerRef.current);
      midStallTimerRef.current = null;
    }
    // Every caller is a new owner of playback (press, pause, seek, playing, another
    // track, stop): a recovery still in flight no longer blocks a new watch.
    midRecoveryActiveRef.current = null;
  }, []);
  const onMidStallRef = useRef<(generation: number, epoch: number, armedAt: number) => void>(
    () => {},
  );
  // Position restore after a new source is our own seek, not a sign of life.
  const restoreSeekRef = useRef<number | null>(null);
  const clearStallTimer = useCallback((token?: number | null) => {
    if (token === null || (token !== undefined && token !== stallTokenRef.current)) {
      return;
    }
    if (stallTimerRef.current !== null) {
      clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
  }, []);

  const onStallRef = useRef<(generation: number) => void>(() => {});
  const armStallWatchdog = useCallback(
    (generation: number): number | null => {
      clearStallTimer();
      if (session.playbackMode !== "full") {
        return null; // previews keep the previous behaviour
      }
      stallTokenRef.current += 1;
      const token = stallTokenRef.current;
      dataSeenRef.current = false;
      stallTimerRef.current = setTimeout(() => {
        stallTimerRef.current = null;
        onStallRef.current(generation);
      }, MAX_PLAY_STALL_MS);
      return token;
    },
    [clearStallTimer, session.playbackMode],
  );

  const traceEvent = useCallback((name: string) => {
    if (!traceStartRef.current) {
      traceStartRef.current = Date.now();
    }
    traceRef.current = pushMaxTraceEvent(
      traceRef.current,
      name,
      Date.now() - traceStartRef.current,
    );
  }, []);

  const stopRequests = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const revokeObjectUrl = useCallback(() => {
    const current = objectUrlRef.current;
    if (shouldRevokeMaxAudioObjectUrl(current) && current) {
      URL.revokeObjectURL(current);
    }
    objectUrlRef.current = null;
  }, []);

  const clearCurrentMediaSource = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    sourceEpochRef.current += 1; // pending play() rejections of the old source are stale now
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
  }, []);

  const invalidatePlayback = useCallback(() => {
    clearStallTimer();
    clearMidStallTimer();
    playingInCycleRef.current = false;
    midStallBlobTrackRef.current = null;
    stallAttemptRef.current = 0;
    stallTrackRef.current = null;
    stallFailedResumeRef.current = null;
    stallResumeRef.current = 0;
    stopRequests();
    generationRef.current += 1;
    clearSeekRestore();
    intendedPlayingRef.current = false;
    primedRef.current = null;
    clearCurrentMediaSource();
    revokeObjectUrl();
    setIsPlaying(false);
    setIsPreparing(false);
    setCurrentTime(0);
    setDuration(0);
    setPreviewEnded(false);
    setCompleted(false);
  }, [clearCurrentMediaSource, clearMidStallTimer, clearSeekRestore, clearStallTimer, revokeObjectUrl, stopRequests]);

  const applySource = useCallback(
    async (input: {
      url: string;
      resumeAt: number;
      shouldPlay: boolean;
      generation: number;
      trackId: string;
      objectUrl?: boolean;
    }) => {
      const audio = audioRef.current;
      if (!audio) {
        return;
      }

      clearSeekRestore();
      if (objectUrlRef.current && objectUrlRef.current !== input.url) {
        revokeObjectUrl();
      }
      if (input.objectUrl) {
        objectUrlRef.current = input.url;
      }
      if (input.shouldPlay || intendedPlayingRef.current) {
        ensureMaxFullPreload(audio);
      }
      audio.src = input.url;
      audio.load();
      if (input.resumeAt > 0) {
        const restore = () => {
          if (
            !shouldApplyMaxSeekRestore({
              listenerGeneration: input.generation,
              liveGeneration: generationRef.current,
              listenerTrackId: input.trackId,
              liveTrackId: currentTrackIdRef.current,
            })
          ) {
            return;
          }
          const target = clampMaxSeek(
            input.resumeAt,
            audio.duration || input.resumeAt,
          );
          restoreSeekRef.current = target;
          audio.currentTime = target;
          audio.removeEventListener("loadedmetadata", restore);
          if (seekRestoreRef.current === restore) {
            seekRestoreRef.current = null;
          }
        };
        seekRestoreRef.current = restore;
        audio.addEventListener("loadedmetadata", restore);
      }

      const shouldPlayNow = shouldPlayMaxAppliedSource({
        requestedShouldPlay: input.shouldPlay,
        liveIntendedPlaying: intendedPlayingRef.current,
      });
      if (shouldPlayNow) {
        sourceEpochRef.current += 1;
        const sourceEpoch = sourceEpochRef.current;
        playingInCycleRef.current = false;
        clearMidStallTimer();
        ensureMaxFullPreload(audio);
        const stallToken = armStallWatchdog(input.generation);
        try {
          await audio.play();
        } catch (playError) {
          clearStallTimer(stallToken);
          if (
            sourceEpochRef.current !== sourceEpoch ||
            isMaxPlayInterruption(playError) ||
            isStaleMaxAudioRequest(input.generation, generationRef.current)
          ) {
            // A newer source or a pause owns the element now; this rejection is stale.
            return;
          }
          reportPlayRejection(playError, "after_source");
          setError(maxPlayRejectionUserMessage(playError, PLAY_START_ERROR));
          setIsPlaying(false);
        }
      }
    },
    [armStallWatchdog, clearMidStallTimer, clearSeekRestore, clearStallTimer, revokeObjectUrl],
  );

  const loadTrack = useCallback(
    async (index: number, shouldPlay: boolean, resumeAt = 0) => {
      const track = tracks[index];
      if (!track) {
        return;
      }

      stopRequests();
      clearSeekRestore();
      clearStallTimer();
      clearMidStallTimer();
      playingInCycleRef.current = false;
      if (midStallBlobTrackRef.current !== track.trackId) {
        midStallBlobTrackRef.current = null;
      }
      // Same track after a stall keeps escalating; another track starts over.
      stallAttemptRef.current = maxStallAttemptOnLoad({
        ladderTrackId: stallTrackRef.current,
        attempt: stallAttemptRef.current,
        trackId: track.trackId,
      });
      stallTrackRef.current = track.trackId;
      if (stallFailedResumeRef.current?.trackId !== track.trackId) {
        stallFailedResumeRef.current = null;
      }
      stallResumeRef.current = Math.max(0, resumeAt);
      primedRef.current = null;
      generationRef.current += 1;
      const generation = generationRef.current;
      const controller = new AbortController();
      abortRef.current = controller;
      recoveryAttemptedRef.current = false;
      hadPlayingRef.current = false;
      currentTrackIdRef.current = track.trackId;
      setError(null);
      setPreviewEnded(false);
      setCompleted(false);
      setTrackIndex(index);
      const visible = maxTrackSwitchVisibleReset();
      setIsPlaying(visible.isPlaying);
      setCurrentTime(visible.currentTime);
      setDuration(
        session.playbackMode === "preview" && typeof track.durationSeconds === "number"
          ? track.durationSeconds
          : visible.duration,
      );
      setIsPreparing(visible.isPreparing);
      clearCurrentMediaSource();

      const result = await fetchAudio(track.trackId, controller.signal);
      if (
        !shouldAcceptMaxAudioResponse({
          aborted: controller.signal.aborted,
          requestGeneration: generation,
          liveGeneration: generationRef.current,
        })
      ) {
        if (result.ok && result.objectUrl && shouldRevokeMaxAudioObjectUrl(result.url)) {
          URL.revokeObjectURL(result.url);
        }
        return;
      }

      if (!result.ok) {
        setIsPreparing(false);
        setError(playbackErrorMessage(result.reason));
        return;
      }

      setIsPreparing(false);
      await applySource({
        url: result.url,
        resumeAt,
        shouldPlay,
        generation,
        trackId: track.trackId,
        objectUrl: result.objectUrl,
      });
    },
    [applySource, clearCurrentMediaSource, clearMidStallTimer, clearSeekRestore, clearStallTimer, fetchAudio, session.playbackMode, stopRequests, tracks],
  );

  const startDirectPlay = useCallback((audio: HTMLAudioElement) => {
    setError(null);
    const generation = generationRef.current;
    // The ladder is not reset here: a press after a stall escalates (resign -> blob).
    // Only "playing", another track or a full stop starts it over.
    if (stallTrackRef.current !== currentTrackIdRef.current) {
      stallAttemptRef.current = 0;
      stallTrackRef.current = currentTrackIdRef.current;
      stallResumeRef.current = 0;
    }
    // A source with metadata knows the real position (a seek may have moved it);
    // before metadata keep the pending resume position of an earlier recovery.
    if (audio.readyState >= 1 && Number.isFinite(audio.currentTime)) {
      stallResumeRef.current = Math.max(0, audio.currentTime);
    }
    traceEvent("press");
    // A new press owns playback: cancel any recovery still signing or downloading.
    pauseEpochRef.current += 1;
    stopRequests();
    sourceEpochRef.current += 1;
    const sourceEpoch = sourceEpochRef.current;
    playingInCycleRef.current = false;
    clearMidStallTimer();
    ensureMaxFullPreload(audio);
    const stallToken = armStallWatchdog(generation);
    void audio.play().catch((playError: unknown) => {
      clearStallTimer(stallToken);
      if (
        sourceEpochRef.current !== sourceEpoch ||
        isMaxPlayInterruption(playError) ||
        isStaleMaxAudioRequest(generation, generationRef.current)
      ) {
        // A pause or a track switch interrupted this play(); the newer action owns the state.
        return;
      }
      reportPlayRejection(playError, "resume");
      setError(maxPlayRejectionUserMessage(playError, PLAY_START_ERROR));
      setIsPlaying(false);
    });
  }, [armStallWatchdog, clearMidStallTimer, clearStallTimer, stopRequests, traceEvent]);

  const play = useCallback(() => {
    const audio = audioRef.current;
    let hasSource = audio ? hasMaxAudioElementSource(audio) : false;
    if (
      audio &&
      decideMaxPrimedPress({
        primed: primedRef.current,
        targetTrackId: currentTrackIdRef.current,
        hasSource,
        nowMs: Date.now(),
      }) === "stale"
    ) {
      // A signed URL put on the element long ago may be expired: sign it again.
      primedRef.current = null;
      clearCurrentMediaSource();
      hasSource = false;
    }
    if (
      audio &&
      shouldReplayMaxPreviewFromStart({
        playbackMode: session.playbackMode,
        previewEnded,
        hasSource,
      })
    ) {
      setPreviewEnded(false);
      intendedPlayingRef.current = true;
      audio.currentTime = 0;
      setCurrentTime(0);
      void audio.play().catch((playError: unknown) => {
        reportPlayRejection(playError, "replay");
        setError(maxPlayRejectionUserMessage(playError, PLAY_START_ERROR));
      });
      return;
    }

    intendedPlayingRef.current = true;
    if (hasSource && audio) {
      // Includes the primed first press: play() runs directly inside the click.
      startDirectPlay(audio);
      return;
    }
    if (
      !shouldStartMaxPrimaryPlayFetch({
        isPreparing,
        hasSource,
      })
    ) {
      return;
    }
    // First press without a primed URL: unlock the element inside this click so
    // the play() after the fetch is allowed in desktop MAX.
    if (audio) {
      unlockMaxAudioElementInGesture(audio);
    }
    // After a given-up stall the source is gone: keep the listener's position.
    const failedAt = stallFailedResumeRef.current;
    const resumeAt =
      failedAt && failedAt.trackId === tracks[trackIndex]?.trackId ? failedAt.at : 0;
    void loadTrack(trackIndex, true, resumeAt);
  }, [clearCurrentMediaSource, isPreparing, loadTrack, previewEnded, session.playbackMode, startDirectPlay, trackIndex, tracks]);

  const pause = useCallback(() => {
    pauseEpochRef.current += 1;
    clearStallTimer();
    clearMidStallTimer();
    intendedPlayingRef.current = false;
    audioRef.current?.pause();
    setIsPlaying(false);
  }, [clearMidStallTimer, clearStallTimer]);

  const seek = useCallback((nextTime: number) => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    const clipDuration = audio.duration || duration;
    const next = clampMaxSeek(nextTime, clipDuration);
    if (
      shouldClearMaxPreviewEndedAfterSeek({
        previewEnded,
        nextTime: next,
        currentTime: audio.currentTime,
        duration: clipDuration,
      })
    ) {
      setPreviewEnded(false);
    }
    restoreSeekRef.current = null;
    clearSeekRestore(); // the user's position wins over a pending restore of a new source
    clearMidStallTimer();
    userSeekEpochRef.current += 1;
    audio.currentTime = next;
  }, [clearMidStallTimer, clearSeekRestore, duration, previewEnded]);

  const skipBy = useCallback((delta: number) => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    const clipDuration = audio.duration || duration;
    const next = skipMaxPlayback(audio.currentTime, delta, clipDuration);
    if (
      shouldClearMaxPreviewEndedAfterSeek({
        previewEnded,
        nextTime: next,
        currentTime: audio.currentTime,
        duration: clipDuration,
      })
    ) {
      setPreviewEnded(false);
    }
    restoreSeekRef.current = null;
    clearSeekRestore(); // the user's position wins over a pending restore of a new source
    clearMidStallTimer();
    userSeekEpochRef.current += 1;
    audio.currentTime = next;
  }, [clearMidStallTimer, clearSeekRestore, duration, previewEnded]);

  const selectTrack = useCallback(
    (index: number) => {
      if (index < 0 || index >= tracks.length) {
        return;
      }
      intendedPlayingRef.current = true;
      const audio = audioRef.current;
      if (audio) {
        const primedPress = decideMaxPrimedPress({
          primed: primedRef.current,
          targetTrackId: tracks[index]?.trackId ?? null,
          hasSource: hasMaxAudioElementSource(audio),
          nowMs: Date.now(),
        });
        if (primedPress === "direct") {
          // The track row of the primed track: play it straight inside the click.
          startDirectPlay(audio);
          return;
        }
        if (primedPress === "stale") {
          // Never-played primed URL of another track: drop it so the unlock runs on an empty element.
          primedRef.current = null;
          clearCurrentMediaSource();
        }
        unlockMaxAudioElementInGesture(audio);
      }
      void loadTrack(index, true);
    },
    [clearCurrentMediaSource, loadTrack, startDirectPlay, tracks],
  );

  const nextTrack = useCallback(() => {
    if (!shouldShowMaxTrackNavigation(session.playbackMode)) {
      return;
    }
    const next = nextMaxTrackIndex(trackIndex, tracks.length);
    if (next === null) {
      return;
    }
    selectTrack(next);
  }, [selectTrack, session.playbackMode, trackIndex, tracks.length]);

  const previousTrack = useCallback(() => {
    if (!shouldShowMaxTrackNavigation(session.playbackMode)) {
      return;
    }
    const previous = previousMaxTrackIndex(trackIndex, tracks.length);
    if (previous === null) {
      return;
    }
    selectTrack(previous);
  }, [selectTrack, session.playbackMode, trackIndex, tracks.length]);

  const failStalledPlayback = useCallback(() => {
    clearStallTimer();
    clearMidStallTimer();
    const failedTrackId = currentTrackIdRef.current;
    const failedAt = stallResumeRef.current;
    stallFailedResumeRef.current =
      failedTrackId && failedAt > 0 ? { trackId: failedTrackId, at: failedAt } : null;
    // The next press signs again (the source is cleared) and a new stall goes to the blob.
    stallAttemptRef.current = MAX_STALL_ATTEMPT_AFTER_FAIL;
    stallTrackRef.current = failedTrackId;
    intendedPlayingRef.current = false;
    primedRef.current = null;
    clearCurrentMediaSource();
    revokeObjectUrl(); // free a downloaded blob that never started
    setIsPlaying(false);
    setIsPreparing(false);
    setError(PLAY_START_ERROR);
  }, [clearCurrentMediaSource, clearMidStallTimer, clearStallTimer, revokeObjectUrl]);

  const recoverStalledPlayback = useCallback(
    async (generation: number) => {
      const audio = audioRef.current;
      const trackId = currentTrackIdRef.current;
      if (!audio || !trackId || isStaleMaxAudioRequest(generation, generationRef.current)) {
        return;
      }
      if (dataSeenRef.current) {
        return; // data or a seek arrived after the press: slow buffering, not a dead start
      }
      if (
        !isMaxPlaybackStalled({
          hasSource: hasMaxAudioElementSource(audio),
          intendedPlaying: intendedPlayingRef.current,
          paused: audio.paused,
          hasError: audio.error !== null,
          readyState: audio.readyState,
        })
      ) {
        return;
      }

      // Keep the listener's position: a resume that buffers slowly is not a restart.
      // A replacement source that stalls before metadata reports 0, so keep the first reading.
      const nowAt =
        Number.isFinite(audio.currentTime) && audio.currentTime > 0 ? audio.currentTime : 0;
      const resumeAt = Math.max(stallResumeRef.current, nowAt);
      stallResumeRef.current = resumeAt;
      const attempt = stallAttemptRef.current;
      const action = decideMaxStallRecovery(attempt);
      traceEvent("stall");
      const diag = buildMaxPlaybackDiag({
        stage: `stall_${action === "fail" ? "failed" : action}`,
        attempt,
        readyState: audio.readyState,
        networkState: audio.networkState,
        paused: audio.paused,
        primedAtMs: primedRef.current?.at ?? null,
        nowMs: Date.now(),
        visibility: typeof document === "undefined" ? null : document.visibilityState,
        userAgent: typeof navigator === "undefined" ? null : navigator.userAgent,
        mode: session.playbackMode,
        events: traceRef.current,
      });
      reportPlayRejection({ name: "Stall" }, diag.stage);
      stallAttemptRef.current = attempt + 1;
      if (action === "fail") {
        failStalledPlayback();
        return;
      }

      stopRequests();
      const controller = new AbortController();
      abortRef.current = controller;
      const pauseEpoch = pauseEpochRef.current;
      // Network steps must not hang forever: a timeout ends in the clear error.
      let timedOut = false;
      let deadline: ReturnType<typeof setTimeout> | null = null;
      const armDeadline = (ms: number) => {
        if (deadline !== null) clearTimeout(deadline);
        deadline = setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, ms);
      };
      const clearDeadline = () => {
        if (deadline !== null) clearTimeout(deadline);
        deadline = null;
      };
      const ownsRecovery = () =>
        !dataSeenRef.current &&
        !isStaleMaxAudioRequest(generation, generationRef.current) &&
        pauseEpochRef.current === pauseEpoch &&
        intendedPlayingRef.current &&
        // The original element may have started while we were signing or downloading.
        isMaxPlaybackStalled({
          hasSource: hasMaxAudioElementSource(audio),
          intendedPlaying: intendedPlayingRef.current,
          paused: audio.paused,
          hasError: audio.error !== null,
          readyState: audio.readyState,
        });
      const isLive = () => !controller.signal.aborted && ownsRecovery();

      armDeadline(MAX_STALL_SIGN_TIMEOUT_MS);
      const result = await fetchAudioRef.current(trackId, controller.signal, diag).catch(
        () => ({ ok: false as const, reason: "error" }),
      );
      clearDeadline();
      if (!isLive()) {
        if (result.ok && result.objectUrl && shouldRevokeMaxAudioObjectUrl(result.url)) {
          URL.revokeObjectURL(result.url);
        }
        if (timedOut && ownsRecovery()) {
          failStalledPlayback();
        }
        return;
      }
      if (!result.ok) {
        failStalledPlayback();
        return;
      }

      let url = result.url;
      let objectUrl = result.objectUrl === true;
      if (action === "blob" && !objectUrl) {
        // The element never gets data from the URL: download the file ourselves.
        try {
          armDeadline(MAX_STALL_BLOB_TIMEOUT_MS);
          const response = await fetch(url, { signal: controller.signal });
          if (!response.ok) {
            throw new Error("blob_unavailable");
          }
          const blob = await readMaxResponseBounded(response, MAX_STALL_BLOB_MAX_BYTES);
          clearDeadline();
          if (!isLive()) {
            return;
          }
          url = URL.createObjectURL(blob);
          objectUrl = true;
        } catch {
          clearDeadline();
          if (isLive() || (timedOut && ownsRecovery())) {
            failStalledPlayback();
          }
          return;
        }
      }
      if (!isLive()) {
        if (objectUrl && shouldRevokeMaxAudioObjectUrl(url)) {
          URL.revokeObjectURL(url);
        }
        return;
      }

      primedRef.current = null;
      clearCurrentMediaSource();
      await applySource({ url, resumeAt, shouldPlay: true, generation, trackId, objectUrl });
    },
    [applySource, clearCurrentMediaSource, failStalledPlayback, session.playbackMode, stopRequests, traceEvent],
  );

  // Playback started, then sat in "waiting" with no progress (desktop MAX stops
  // after the first ~3 s): download the whole file and resume at the same spot.
  const recoverMidPlaybackStall = useCallback(
    async (generation: number, epoch: number, armedAt: number) => {
      const audio = audioRef.current;
      const trackId = currentTrackIdRef.current;
      if (
        !audio ||
        !trackId ||
        session.playbackMode !== "full" ||
        isStaleMaxAudioRequest(generation, generationRef.current) ||
        playingEpochRef.current !== epoch
      ) {
        return;
      }
      if (
        !isMaxMidPlaybackStalled({
          intendedPlaying: intendedPlayingRef.current,
          paused: audio.paused,
          hasError: audio.error !== null,
          readyState: audio.readyState,
          armedAt,
          currentTime: audio.currentTime,
        })
      ) {
        return;
      }
      const resumeAt =
        Number.isFinite(audio.currentTime) && audio.currentTime > 0 ? audio.currentTime : 0;
      stallResumeRef.current = resumeAt;
      traceEvent("stall");
      if (objectUrlRef.current !== null || midStallBlobTrackRef.current === trackId) {
        // Even the downloaded file stalls: stop with the clear error; the next press resumes here.
        reportPlayRejection({ name: "Stall" }, "stall_mid_failed");
        failStalledPlayback();
        return;
      }
      const diag = buildMaxPlaybackDiag({
        stage: "stall_mid_blob",
        attempt: 0,
        readyState: audio.readyState,
        networkState: audio.networkState,
        paused: audio.paused,
        primedAtMs: null,
        nowMs: Date.now(),
        visibility: typeof document === "undefined" ? null : document.visibilityState,
        userAgent: typeof navigator === "undefined" ? null : navigator.userAgent,
        mode: session.playbackMode,
        events: traceRef.current,
      });
      reportPlayRejection({ name: "Stall" }, diag.stage);
      midRecoveryTokenRef.current += 1;
      const recoveryToken = midRecoveryTokenRef.current;
      midRecoveryActiveRef.current = recoveryToken;
      try {
        await runMidRecovery();
      } finally {
        if (midRecoveryActiveRef.current === recoveryToken) {
          midRecoveryActiveRef.current = null;
        }
      }
      return;

      async function runMidRecovery() {
        if (!audio || !trackId) {
          return;
        }
        stopRequests();
        const controller = new AbortController();
        abortRef.current = controller;
        const pauseEpoch = pauseEpochRef.current;
        const seekEpoch = userSeekEpochRef.current;
        let timedOut = false;
        let deadline: ReturnType<typeof setTimeout> | null = null;
        const armDeadline = (ms: number) => {
          if (deadline !== null) clearTimeout(deadline);
          deadline = setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, ms);
        };
        const clearDeadline = () => {
          if (deadline !== null) clearTimeout(deadline);
          deadline = null;
        };
        // A pause, a user seek, another track or the element resuming on its own wins.
        const ownsRecovery = () =>
          !isStaleMaxAudioRequest(generation, generationRef.current) &&
          pauseEpochRef.current === pauseEpoch &&
          userSeekEpochRef.current === seekEpoch &&
          playingEpochRef.current === epoch &&
          intendedPlayingRef.current &&
          currentTrackIdRef.current === trackId;
        const isLive = () => !controller.signal.aborted && ownsRecovery();

        let url: string;
        try {
          armDeadline(MAX_STALL_SIGN_TIMEOUT_MS);
          const result = await fetchAudioRef.current(trackId, controller.signal, diag).catch(
            () => ({ ok: false as const, reason: "error" }),
          );
          clearDeadline();
          if (!isLive()) {
            if (result.ok && result.objectUrl && shouldRevokeMaxAudioObjectUrl(result.url)) {
              URL.revokeObjectURL(result.url);
            }
            if (timedOut && ownsRecovery()) {
              failStalledPlayback();
            }
            return;
          }
          if (!result.ok) {
            failStalledPlayback();
            return;
          }
          url = result.url;
          if (!result.objectUrl) {
            armDeadline(MAX_STALL_BLOB_TIMEOUT_MS);
            const response = await fetch(url, { signal: controller.signal });
            if (!response.ok) {
              throw new Error("blob_unavailable");
            }
            const blob = await readMaxResponseBounded(response, MAX_STALL_BLOB_MAX_BYTES);
            clearDeadline();
            if (!isLive()) {
              return;
            }
            url = URL.createObjectURL(blob);
          }
        } catch {
          clearDeadline();
          if (isLive() || (timedOut && ownsRecovery())) {
            failStalledPlayback();
          }
          return;
        }
        if (!isLive()) {
          if (shouldRevokeMaxAudioObjectUrl(url)) {
            URL.revokeObjectURL(url);
          }
          return;
        }

        // Only a blob that is really applied counts: a cancelled attempt may run again later.
        midStallBlobTrackRef.current = trackId;
        primedRef.current = null;
        clearCurrentMediaSource();
        await applySource({ url, resumeAt, shouldPlay: true, generation, trackId, objectUrl: true });
      }
    },
    [applySource, clearCurrentMediaSource, failStalledPlayback, session.playbackMode, stopRequests, traceEvent],
  );

  useEffect(() => {
    onStallRef.current = (generation) => {
      void recoverStalledPlayback(generation);
    };
  }, [recoverStalledPlayback]);
  useEffect(() => {
    onMidStallRef.current = (generation, epoch, armedAt) => {
      void recoverMidPlaybackStall(generation, epoch, armedAt);
    };
  }, [recoverMidPlaybackStall]);

  // Sign the current track in advance so the first press is a plain play() in
  // the click (desktop MAX rejects a play() that follows an async fetch).
  const primeTrackId = tracks[trackIndex]?.trackId ?? null;
  const hasPrimeError = error !== null;
  useEffect(() => {
    fetchAudioRef.current = fetchAudio;
  }, [fetchAudio]);
  useEffect(() => {
    const audio = audioRef.current;
    const attempted = primeAttemptedRef.current;
    if (!audio || !primeTrackId) {
      return;
    }
    if (
      !shouldPrimeMaxAudioSource({
        playbackMode: session.playbackMode,
        hasTrack: true,
        hasSource: hasMaxAudioElementSource(audio),
        isPreparing,
        hasError: hasPrimeError,
        intendedPlaying: intendedPlayingRef.current,
        alreadyAttempted: attempted.has(primeTrackId),
      })
    ) {
      return;
    }
    attempted.add(primeTrackId);
    const generation = generationRef.current;
    const controller = new AbortController();
    let settled = false;
    void fetchAudioRef
      .current(primeTrackId, controller.signal)
      .then((result) => {
        settled = true;
        if (!result.ok) {
          return; // The press path signs again and reports the reason.
        }
        if (
          controller.signal.aborted ||
          isStaleMaxAudioRequest(generation, generationRef.current) ||
          hasMaxAudioElementSource(audio) ||
          intendedPlayingRef.current
        ) {
          if (result.objectUrl && shouldRevokeMaxAudioObjectUrl(result.url)) {
            URL.revokeObjectURL(result.url);
          }
          return;
        }
        currentTrackIdRef.current = primeTrackId;
        primedRef.current = { trackId: primeTrackId, at: Date.now() };
        traceEvent("prime");
        audio.preload = "metadata"; // load metadata now; the press only has to play()
        audio.src = result.url;
      })
      .catch(() => {
        settled = true;
      });
    return () => {
      controller.abort();
      if (!settled) {
        // Cancelled before it finished (not by a press): allow one more try.
        attempted.delete(primeTrackId);
      }
    };
  }, [hasPrimeError, isPreparing, primeTrackId, session.playbackMode, traceEvent]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }

    const onTime = () => setCurrentTime(audio.currentTime);
    const onDuration = () => setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
    const onPlay = () => {
      if (!shouldReflectMaxPlayEvent(hasMaxAudioElementSource(audio))) {
        return;
      }
      setIsPlaying(true);
    };
    const onPlaying = () => {
      clearStallTimer();
      clearMidStallTimer();
      playingInCycleRef.current = true;
      playingEpochRef.current += 1;
      stallAttemptRef.current = 0;
      stallResumeRef.current = 0;
      stallFailedResumeRef.current = null;
      primedRef.current = null;
      setIsPlaying(true);
      hadPlayingRef.current = true;
      if (shouldResetMaxRecoveryCycle("playing")) {
        recoveryAttemptedRef.current = false;
      }
    };
    // "waiting" (the element really ran out of data) restarts the watch from the
    // current position; a repeated "stalled" (network only) never pushes it back.
    const armMidStall = (restart: boolean) => {
      if (
        session.playbackMode !== "full" ||
        !playingInCycleRef.current ||
        !intendedPlayingRef.current ||
        audio.paused ||
        midRecoveryActiveRef.current !== null ||
        (!restart && midStallTimerRef.current !== null)
      ) {
        return;
      }
      clearMidStallTimer();
      const generation = generationRef.current;
      const epoch = playingEpochRef.current;
      const armedAt = audio.currentTime;
      midStallTimerRef.current = setTimeout(() => {
        midStallTimerRef.current = null;
        if (
          generationRef.current === generation &&
          playingEpochRef.current === epoch &&
          intendedPlayingRef.current &&
          !audio.paused &&
          audio.error === null &&
          audio.readyState < 3 &&
          Math.abs(audio.currentTime - armedAt) >= 0.5
        ) {
          armMidStall(true); // it moved since then but is buffering again: watch from here
          return;
        }
        onMidStallRef.current(generation, epoch, armedAt);
      }, MAX_MID_PLAY_STALL_MS);
    };
    const onPause = () => {
      clearMidStallTimer();
      // The watchdog is not cleared here: a queued pause event from a recovery swap
      // must not cancel the new watchdog. pause() clears it for a user pause, and
      // isMaxPlaybackStalled ignores a paused element.
      setIsPlaying(false);
    };
    const onEnded = () => {
      if (!shouldAdvanceAfterMaxPreviewEnd(session.playbackMode)) {
        intendedPlayingRef.current = false;
        setIsPlaying(false);
        setPreviewEnded(true);
        setCompleted(true);
        return;
      }
      const next = nextMaxTrackIndex(trackIndex, tracks.length);
      if (next === null) {
        setIsPlaying(false);
        intendedPlayingRef.current = false;
        setCompleted(true);
        return;
      }
      intendedPlayingRef.current = true;
      void loadTrack(next, true);
    };
    const onError = () => {
      if (shouldIgnoreMaxTeardownMediaError(audio)) {
        return;
      }
      clearStallTimer();
      if (primedRef.current && !intendedPlayingRef.current) {
        // The early metadata load of a primed URL failed before any press: drop it
        // silently; the press signs again (nothing to show yet).
        primedRef.current = null;
        clearCurrentMediaSource();
        return;
      }

      const decision = decideMaxSignedUrlRecovery({
        mediaErrorCode: audio.error?.code ?? null,
        hadSuccessfulPlaying: hadPlayingRef.current,
        recoveryUrlAttempted: recoveryAttemptedRef.current,
        currentTrackId: currentTrackIdRef.current,
        hasSrc: hasMaxAudioElementSource(audio),
      });

      if (decision.action !== "resign" || !currentTrackIdRef.current) {
        if (decision.errorMessage) {
          setError(decision.errorMessage);
        }
        setIsPlaying(false);
        return;
      }

      recoveryAttemptedRef.current = true;
      const resumeAt = captureMaxRecoveryPosition(audio.currentTime);
      const capturedShouldPlay = shouldResumeAfterMaxResign(intendedPlayingRef.current);
      const generation = generationRef.current;
      const trackId = currentTrackIdRef.current;
      const controller = new AbortController();
      abortRef.current = controller;
      void fetchAudio(trackId, controller.signal).then(async (result) => {
        if (
          controller.signal.aborted ||
          isStaleMaxAudioRequest(generation, generationRef.current)
        ) {
          if (result.ok && result.objectUrl && shouldRevokeMaxAudioObjectUrl(result.url)) {
            URL.revokeObjectURL(result.url);
          }
          return;
        }
        if (!result.ok) {
          setError(
            result.reason === "playback_expired"
              ? playbackErrorMessage(result.reason)
              : "Не удалось обновить аудио. Попробуйте ещё раз.",
          );
          return;
        }
        await applySource({
          url: result.url,
          resumeAt,
          shouldPlay: shouldPlayMaxAppliedSource({
            requestedShouldPlay: capturedShouldPlay,
            liveIntendedPlaying: intendedPlayingRef.current,
          }),
          generation,
          trackId,
          objectUrl: result.objectUrl,
        });
      });
    };

    const traceNames = [
      "play",
      "loadstart",
      "loadedmetadata",
      "loadeddata",
      "seeking",
      "canplay",
      "playing",
      "waiting",
      "stalled",
      "suspend",
      "abort",
      "emptied",
      "error",
      "pause",
    ] as const;
    const traceHandlers = traceNames.map((name) => {
      const handler = () => {
        traceEvent(name);
        if (name === "seeking") {
          const target = restoreSeekRef.current;
          restoreSeekRef.current = null;
          if (target !== null && Math.abs(audio.currentTime - target) < 0.5) {
            return; // our own position restore on a new source: not a sign of life
          }
        }
        if (name === "loadeddata" || name === "canplay" || name === "seeking") {
          dataSeenRef.current = true; // the element is alive: buffering is not a start stall
        }
        if (name === "waiting" || name === "stalled") {
          armMidStall(name === "waiting"); // played in this cycle, now buffering: watch for no progress
        }
      };
      audio.addEventListener(name, handler);
      return [name, handler] as const;
    });

    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("durationchange", onDuration);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("playing", onPlaying);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("error", onError);

    return () => {
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("durationchange", onDuration);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("playing", onPlaying);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("error", onError);
      for (const [name, handler] of traceHandlers) {
        audio.removeEventListener(name, handler);
      }
    };
  }, [
    applySource,
    clearCurrentMediaSource,
    clearMidStallTimer,
    clearStallTimer,
    fetchAudio,
    loadTrack,
    session.playbackMode,
    traceEvent,
    trackIndex,
    tracks.length,
  ]);

  useEffect(() => {
    return () => {
      invalidatePlayback();
    };
  }, [invalidatePlayback]);

  return {
    audioRef,
    currentTrack,
    trackIndex,
    isPlaying,
    isPreparing,
    currentTime,
    duration,
    error,
    previewEnded,
    completed,
    play,
    pause,
    seek,
    skipBy,
    selectTrack,
    nextTrack,
    previousTrack,
    canGoPrevious:
      shouldShowMaxTrackNavigation(session.playbackMode) &&
      previousMaxTrackIndex(trackIndex, tracks.length) !== null,
    canGoNext:
      shouldShowMaxTrackNavigation(session.playbackMode) &&
      nextMaxTrackIndex(trackIndex, tracks.length) !== null,
    stop: invalidatePlayback,
  };
}
