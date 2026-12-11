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
import type { MaxPlaybackSession, MaxPlaybackTrack } from "@/lib/max/playback-types";

export type MaxAudioFetchResult =
  | { ok: true; url: string; objectUrl?: boolean }
  | { ok: false; reason: string };

type UseMaxAudioPlaybackInput = {
  session: MaxPlaybackSession;
  fetchAudio: (
    trackId: string,
    signal: AbortSignal,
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
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
  }, []);

  const invalidatePlayback = useCallback(() => {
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
  }, [clearCurrentMediaSource, clearSeekRestore, revokeObjectUrl, stopRequests]);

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
          audio.currentTime = clampMaxSeek(
            input.resumeAt,
            audio.duration || input.resumeAt,
          );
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
        try {
          await audio.play();
        } catch (playError) {
          reportPlayRejection(playError, "after_source");
          setError(maxPlayRejectionUserMessage(playError, PLAY_START_ERROR));
          setIsPlaying(false);
        }
      }
    },
    [clearSeekRestore, revokeObjectUrl],
  );

  const loadTrack = useCallback(
    async (index: number, shouldPlay: boolean, resumeAt = 0) => {
      const track = tracks[index];
      if (!track) {
        return;
      }

      stopRequests();
      clearSeekRestore();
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
    [applySource, clearCurrentMediaSource, clearSeekRestore, fetchAudio, session.playbackMode, stopRequests, tracks],
  );

  const startDirectPlay = useCallback((audio: HTMLAudioElement) => {
    setError(null);
    const generation = generationRef.current;
    void audio.play().catch((playError: unknown) => {
      if (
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
  }, []);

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
    void loadTrack(trackIndex, true);
  }, [clearCurrentMediaSource, isPreparing, loadTrack, previewEnded, session.playbackMode, startDirectPlay, trackIndex]);

  const pause = useCallback(() => {
    intendedPlayingRef.current = false;
    audioRef.current?.pause();
    setIsPlaying(false);
  }, []);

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
    audio.currentTime = next;
  }, [duration, previewEnded]);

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
    audio.currentTime = next;
  }, [duration, previewEnded]);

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
        audio.src = result.url; // preload="none": the file is fetched on play()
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
  }, [hasPrimeError, isPreparing, primeTrackId, session.playbackMode]);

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
      primedRef.current = null;
      setIsPlaying(true);
      hadPlayingRef.current = true;
      if (shouldResetMaxRecoveryCycle("playing")) {
        recoveryAttemptedRef.current = false;
      }
    };
    const onPause = () => setIsPlaying(false);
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
    };
  }, [applySource, fetchAudio, loadTrack, session.playbackMode, trackIndex, tracks.length]);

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
