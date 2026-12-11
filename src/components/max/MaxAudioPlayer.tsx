"use client";

import { useEffect, useRef } from "react";

import { useMaxAudioPlayback } from "@/components/max/useMaxAudioPlayback";
import { formatMaxDuration } from "@/lib/max/format-duration";
import { reportMaxLinkedListenSample } from "@/lib/max/listen-client";
import { reportGuestListenSample } from "@/lib/ratings/guest/listen-client";
import {
  isMaxPreviewPlaybackMode,
  formatMaxPlayerTrackListLabel,
  shouldDisableMaxPrimaryPlayWhilePreparing,
  shouldShowMaxPlayerTrackList,
  shouldShowMaxTrackNavigation,
  visibleMaxQueuePositionLabel,
  type MaxExternalQueueNavigation,
} from "@/lib/max/max-audio-playback";
import type { MaxPlaybackSession } from "@/lib/max/playback-types";
import type { MaxPlaybackDiag } from "@/lib/max/playback-stall";

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return "0:00";
  }
  return formatMaxDuration(seconds);
}

export default function MaxAudioPlayer({
  session,
  fetchAudio,
  onBindPlay,
  onBindPause,
  onBindSelectTrack,
  onPlayingChange,
  onActiveTrackChange,
  onPlaybackStarted,
  onPlaybackCompleted,
  externalQueue,
  hideTrackList = false,
  guestListen = false,
  linkedListen = false,
}: {
  session: MaxPlaybackSession;
  fetchAudio: (
    trackId: string,
    signal: AbortSignal,
    diag?: MaxPlaybackDiag,
  ) => Promise<
    { ok: true; url: string; objectUrl?: boolean } | { ok: false; reason: string }
  >;
  onBindPlay?: (play: () => void) => void;
  onBindPause?: (pause: () => void) => void;
  onBindSelectTrack?: (selectTrack: (index: number) => void) => void;
  onPlayingChange?: (isPlaying: boolean) => void;
  onActiveTrackChange?: (track: { trackId: string | null; index: number }) => void;
  onPlaybackStarted?: (input: { trackId: string | null }) => void;
  onPlaybackCompleted?: (input: {
    trackId: string | null;
    durationSeconds: number | null;
  }) => void;
  externalQueue?: MaxExternalQueueNavigation;
  /** Product pages already render the track rows. Playlist and promo keep the player list. */
  hideTrackList?: boolean;
  /** Unauthenticated MAX/VK listen samples for guest ratings. No-op when a site session exists. */
  guestListen?: boolean;
  /** Linked MAX listener: accrue practice_listen_stats for rating eligibility. */
  linkedListen?: boolean;
}) {
  const {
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
    canGoPrevious: internalCanGoPrevious,
    canGoNext: internalCanGoNext,
  } = useMaxAudioPlayback({ session, fetchAudio });
  const lastGuestListenRef = useRef({ trackId: "", positionMs: 0, at: 0 });

  useEffect(() => {
    if ((!guestListen && !linkedListen) || !isPlaying || !currentTrack?.trackId) {
      return;
    }
    const trackId = currentTrack.trackId;
    const positionMs = Math.max(0, Math.floor(currentTime * 1000));
    const last = lastGuestListenRef.current;
    const sameTrack = last.trackId === trackId;
    if (sameTrack && positionMs - last.positionMs < 5000 && Date.now() - last.at < 5000) {
      return;
    }
    const prior = sameTrack ? last.positionMs : null;
    lastGuestListenRef.current = { trackId, positionMs, at: Date.now() };
    if (linkedListen) {
      reportMaxLinkedListenSample({
        authorSlug: session.authorSlug,
        productSlug: session.productSlug,
        audioItemId: trackId,
        positionMs,
        priorPositionMs: prior,
      });
    } else {
      reportGuestListenSample({
        authorSlug: session.authorSlug,
        productSlug: session.productSlug,
        audioItemId: trackId,
        positionMs,
        priorPositionMs: prior,
      });
    }
  }, [
    currentTime,
    currentTrack?.trackId,
    guestListen,
    linkedListen,
    isPlaying,
    session.authorSlug,
    session.productSlug,
  ]);
  const usesExternalQueue = externalQueue != null;
  const internalNavigation = shouldShowMaxTrackNavigation(session.playbackMode);
  const showNavigation = usesExternalQueue || internalNavigation;
  const canGoPrevious = externalQueue ? externalQueue.canGoPrevious : internalCanGoPrevious;
  const canGoNext = externalQueue ? externalQueue.canGoNext : internalCanGoNext;
  const showTrackList = shouldShowMaxPlayerTrackList({
    hideTrackList,
    usesExternalQueue,
    showNavigation,
    trackCount: session.tracks.length,
  });
  const positionLabel = visibleMaxQueuePositionLabel({
    externalIndex: externalQueue ? externalQueue.index : null,
    externalLength: externalQueue ? externalQueue.length : null,
    trackIndex,
    trackCount: session.tracks.length,
    showInternalNavigation: !usesExternalQueue && internalNavigation,
  });

  useEffect(() => {
    onBindPlay?.(play);
  }, [onBindPlay, play]);

  useEffect(() => {
    onBindPause?.(pause);
  }, [onBindPause, pause]);

  useEffect(() => {
    onBindSelectTrack?.(selectTrack);
  }, [onBindSelectTrack, selectTrack]);

  useEffect(() => {
    onPlayingChange?.(isPlaying);
  }, [isPlaying, onPlayingChange]);

  useEffect(() => {
    onActiveTrackChange?.({
      trackId: currentTrack?.trackId ?? null,
      index: trackIndex,
    });
  }, [currentTrack?.trackId, onActiveTrackChange, trackIndex]);

  const startedNotifiedRef = useRef(false);
  const completionNotifiedRef = useRef(false);

  const isPreview = isMaxPreviewPlaybackMode(session.playbackMode);
  const currentTitle = currentTrack?.title ?? session.title;
  const previewDuration =
    isPreview && typeof currentTrack?.durationSeconds === "number"
      ? currentTrack.durationSeconds
      : 0;
  const sliderMax = isPreview && previewDuration > 0 ? previewDuration : duration > 0 ? duration : 0;

  useEffect(() => {
    startedNotifiedRef.current = false;
    completionNotifiedRef.current = false;
  }, [session.authorSlug, session.productSlug]);

  useEffect(() => {
    if (!isPlaying || startedNotifiedRef.current) return;
    startedNotifiedRef.current = true;
    onPlaybackStarted?.({ trackId: currentTrack?.trackId ?? null });
  }, [currentTrack?.trackId, isPlaying, onPlaybackStarted]);

  useEffect(() => {
    if (!completed) {
      completionNotifiedRef.current = false;
      return;
    }
    if (completionNotifiedRef.current) return;
    completionNotifiedRef.current = true;
    onPlaybackCompleted?.({
      trackId: currentTrack?.trackId ?? null,
      durationSeconds: sliderMax > 0 ? sliderMax : null,
    });
  }, [completed, currentTrack?.trackId, onPlaybackCompleted, sliderMax]);

  return (
    <section className="mt-6 rounded-2xl border border-[#e8def5] bg-white p-4">
      <audio ref={audioRef} preload="none" />
      {isPreview ? (
        <p className="mb-2 text-xs font-medium text-[#7042c5]">
          Предпрослушивание · до 1 минуты
        </p>
      ) : null}
      <p className="text-sm font-medium text-[#25135c]">{currentTitle}</p>
      {positionLabel ? (
        <p className="mt-1 text-xs text-[#6c5d94]" data-max-queue-position="">
          {positionLabel}
        </p>
      ) : null}
      {isPreparing ? (
        <p className="mt-2 text-sm text-[#6c5d94]">Подготавливаем аудио…</p>
      ) : null}
      {error ? (
        <p className="mt-2 text-sm text-[#8a3a5a]">{error}</p>
      ) : null}
      {previewEnded ? (
        <p className="mt-2 text-sm text-[#6c5d94]">Предпрослушивание завершено.</p>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {showNavigation ? (
          <button
            type="button"
            onClick={externalQueue ? externalQueue.onPrevious : previousTrack}
            disabled={!canGoPrevious}
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-[#eadff8] text-sm font-medium text-[#7042c5] disabled:opacity-40"
          >
            Пред
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => skipBy(-15)}
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-[#eadff8] text-sm font-medium text-[#7042c5]"
        >
          −15
        </button>
        <button
          type="button"
          onClick={isPlaying ? pause : play}
          disabled={shouldDisableMaxPrimaryPlayWhilePreparing(isPreparing)}
          className="inline-flex min-h-11 flex-1 items-center justify-center rounded-full bg-[#7042c5] px-5 text-sm font-medium text-white disabled:opacity-40"
        >
          {isPlaying ? "Пауза" : "Слушать"}
        </button>
        <button
          type="button"
          onClick={() => skipBy(15)}
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-[#eadff8] text-sm font-medium text-[#7042c5]"
        >
          +15
        </button>
        {showNavigation ? (
          <button
            type="button"
            onClick={externalQueue ? externalQueue.onNext : nextTrack}
            disabled={!canGoNext}
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-[#eadff8] text-sm font-medium text-[#7042c5] disabled:opacity-40"
          >
            След
          </button>
        ) : null}
      </div>

      <input
        type="range"
        min={0}
        max={sliderMax || 1}
        step={1}
        value={clampDisplayTime(currentTime, sliderMax)}
        onChange={(event) => seek(Number(event.target.value))}
        className="mt-4 w-full"
        aria-label="Положение трека"
      />
      <p className="mt-1 text-xs text-[#6c5d94]">
        {formatClock(currentTime)} / {formatClock(sliderMax)}
      </p>

      {showTrackList ? (
        <ol className="mt-4 space-y-2">
          {session.tracks.map((track, index) => {
            const active = index === trackIndex;
            return (
              <li key={track.trackId}>
                <button
                  type="button"
                  onClick={() => selectTrack(index)}
                  className={`flex min-h-11 w-full items-center justify-between rounded-xl px-3 text-left text-sm ${
                    active ? "bg-[#f3edfb] font-medium text-[#7042c5]" : "text-[#25135c]"
                  }`}
                >
                  <span>
                    {formatMaxPlayerTrackListLabel({
                      trackCount: session.tracks.length,
                      position: track.position,
                      title: track.title,
                    })}
                  </span>
                  {track.durationSeconds !== null ? (
                    <span className="text-xs text-[#6c5d94]">
                      {formatMaxDuration(track.durationSeconds)}
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ol>
      ) : null}
    </section>
  );
}

function clampDisplayTime(current: number, max: number): number {
  if (!Number.isFinite(current) || current < 0) {
    return 0;
  }
  if (!Number.isFinite(max) || max <= 0) {
    return 0;
  }
  return Math.min(current, max);
}
