import {
  captureRecoveryPosition,
  decideMediaErrorRecovery,
  settleSignedUrlRecoveryFailure,
  shouldApplySignedUrlRecovery,
  type MediaErrorRecoveryDecision,
} from "@/lib/audio/signed-url-media-error-recovery";

export function clampMaxSeek(seconds: number, duration: number): number {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return 0;
  }

  if (!Number.isFinite(duration) || duration <= 0) {
    return seconds;
  }

  return Math.min(seconds, duration);
}

export function skipMaxPlayback(
  currentTime: number,
  deltaSeconds: number,
  duration: number,
): number {
  return clampMaxSeek(currentTime + deltaSeconds, duration);
}

export function isStaleMaxAudioRequest(
  requestGeneration: number,
  liveGeneration: number,
): boolean {
  return requestGeneration !== liveGeneration;
}

export function shouldAcceptMaxAudioResponse(input: {
  aborted: boolean;
  requestGeneration: number;
  liveGeneration: number;
}): boolean {
  return !input.aborted && input.requestGeneration === input.liveGeneration;
}

export function captureMaxRecoveryPosition(currentTime: number): number {
  return captureRecoveryPosition(0, currentTime);
}

export function decideMaxSignedUrlRecovery(input: {
  mediaErrorCode: number | null;
  hadSuccessfulPlaying: boolean;
  recoveryUrlAttempted: boolean;
  currentTrackId: string | null;
  hasSrc: boolean;
}): MediaErrorRecoveryDecision {
  return decideMediaErrorRecovery({
    isHandlerCurrent: true,
    hasSrc: input.hasSrc,
    currentTrackId: input.currentTrackId,
    mediaErrorCode: input.mediaErrorCode,
    hadSuccessfulPlaying: input.hadSuccessfulPlaying,
    recoveryUrlAttempted: input.recoveryUrlAttempted,
    foregroundRecoveryInFlight: false,
  });
}

export function shouldResumeAfterMaxResign(wasIntendedPlaying: boolean): boolean {
  return wasIntendedPlaying;
}

export function hasMaxAudioElementSource(audio: {
  getAttribute: (name: string) => string | null;
  currentSrc: string;
  networkState?: number;
}): boolean {
  if (audio.getAttribute("src")) {
    return true;
  }
  // Chromium keeps the old currentSrc after removeAttribute("src") + load(); an
  // emptied element (NETWORK_EMPTY = 0) has no source even if currentSrc is set.
  return Boolean(audio.currentSrc) && audio.networkState !== 0;
}

export function shouldIgnoreMaxTeardownMediaError(audio: {
  getAttribute: (name: string) => string | null;
  currentSrc: string;
}): boolean {
  return !hasMaxAudioElementSource(audio);
}

export function shouldPlayMaxAppliedSource(input: {
  requestedShouldPlay: boolean;
  liveIntendedPlaying: boolean;
}): boolean {
  return input.requestedShouldPlay && input.liveIntendedPlaying;
}

export function maxTrackSwitchVisibleReset(): {
  isPlaying: false;
  currentTime: 0;
  duration: 0;
  isPreparing: true;
} {
  return {
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    isPreparing: true,
  };
}

export function shouldStartMaxPrimaryPlayFetch(input: {
  isPreparing: boolean;
  hasSource: boolean;
}): boolean {
  return !input.hasSource && !input.isPreparing;
}

export function shouldDisableMaxPrimaryPlayWhilePreparing(isPreparing: boolean): boolean {
  return isPreparing;
}

export function isMaxPreviewPlaybackMode(mode: string | null | undefined): boolean {
  return mode === "preview";
}

export function shouldShowMaxTrackNavigation(mode: string | null | undefined): boolean {
  return !isMaxPreviewPlaybackMode(mode);
}

export function shouldAdvanceAfterMaxPreviewEnd(mode: string | null | undefined): boolean {
  return !isMaxPreviewPlaybackMode(mode);
}

export function shouldReplayMaxPreviewFromStart(input: {
  playbackMode: string | null | undefined;
  previewEnded: boolean;
  hasSource: boolean;
}): boolean {
  return (
    isMaxPreviewPlaybackMode(input.playbackMode) &&
    input.previewEnded &&
    input.hasSource
  );
}

/**
 * After a natural preview end, seeking/skipping backward must drop the
 * "preview finished" state. Staying at the clip end (e.g. +15 there)
 * must not clear it.
 */
export function shouldClearMaxPreviewEndedAfterSeek(input: {
  previewEnded: boolean;
  nextTime: number;
  currentTime: number;
  duration: number;
}): boolean {
  if (!input.previewEnded) {
    return false;
  }

  const end =
    Number.isFinite(input.duration) && input.duration > 0
      ? input.duration
      : input.currentTime;
  const next = clampMaxSeek(input.nextTime, end);
  return next < end;
}

export function isMaxBlobObjectUrl(url: string | null | undefined): boolean {
  return typeof url === "string" && url.startsWith("blob:");
}

export function shouldRevokeMaxAudioObjectUrl(url: string | null | undefined): boolean {
  return isMaxBlobObjectUrl(url);
}

export function settleMaxResignFailure(reason: "stale" | "aborted" | "failed") {
  return settleSignedUrlRecoveryFailure({ ok: false, reason });
}

export function isCurrentMaxRecovery(input: {
  recoveredTrackId: string;
  recoveredGeneration: number;
  currentTrackId: string | null;
  currentGeneration: number;
}): boolean {
  return shouldApplySignedUrlRecovery(input);
}

export function nextMaxTrackIndex(current: number, length: number): number | null {
  if (length <= 0 || current + 1 >= length) {
    return null;
  }
  return current + 1;
}

/** Previous / Next for a playlist queue. Album playback does not use this. */
export type MaxExternalQueueNavigation = {
  onPrevious: () => void;
  onNext: () => void;
  canGoPrevious: boolean;
  canGoNext: boolean;
  /** Zero-based index in the external queue, not in the narrowed session. */
  index: number;
  length: number;
};

/** The product page has its own track rows, so the player list can be turned off. */
export function shouldShowMaxPlayerTrackList(input: {
  hideTrackList: boolean;
  usesExternalQueue: boolean;
  showNavigation: boolean;
  trackCount: number;
}): boolean {
  if (input.hideTrackList || input.usesExternalQueue) {
    return false;
  }
  return input.showNavigation || input.trackCount > 1;
}

/**
 * On the product page the contents list is the only track list.
 * The player keeps Previous / Next and the position label.
 */
export function maxPdpVisibleTrackListCount(input: {
  contentCount: number;
  sessionTrackCount: number;
  hidePlayerTrackList: boolean;
}): number {
  const productList = input.contentCount > 0 ? 1 : 0;
  const playerList = shouldShowMaxPlayerTrackList({
    hideTrackList: input.hidePlayerTrackList,
    usesExternalQueue: false,
    showNavigation: true,
    trackCount: input.sessionTrackCount,
  })
    ? 1
    : 0;
  return productList + playerList;
}

export function formatMaxQueuePositionLabel(index: number, length: number): string | null {
  if (!Number.isInteger(index) || !Number.isInteger(length)) {
    return null;
  }
  if (length <= 0 || index < 0 || index >= length) {
    return null;
  }
  return `Трек ${index + 1} из ${length}`;
}

/**
 * Lower player track list. A single session track shows the title alone.
 * Multi-track albums keep the stored position number.
 */
export function formatMaxPlayerTrackListLabel(input: {
  trackCount: number;
  position: number;
  title: string;
}): string {
  if (input.trackCount > 1) {
    return `${input.position}. ${input.title}`;
  }
  return input.title;
}

/**
 * Playlist position wins when an external queue is connected.
 * Album mode counts session tracks and stays hidden for a single track or preview.
 */
export function visibleMaxQueuePositionLabel(input: {
  externalIndex: number | null;
  externalLength: number | null;
  trackIndex: number;
  trackCount: number;
  showInternalNavigation: boolean;
}): string | null {
  if (input.externalIndex != null && input.externalLength != null) {
    return formatMaxQueuePositionLabel(input.externalIndex, input.externalLength);
  }
  if (!input.showInternalNavigation || input.trackCount <= 1) {
    return null;
  }
  return formatMaxQueuePositionLabel(input.trackIndex, input.trackCount);
}

/** Session track index for a content row. Ids outside the authorized session are not playable. */
export function resolveMaxAuthorizedTrackIndex(
  tracks: readonly { trackId: string }[],
  audioItemId: string,
): number | null {
  const id = audioItemId.trim();
  if (!id) {
    return null;
  }
  const index = tracks.findIndex((track) => track.trackId === id);
  return index >= 0 ? index : null;
}

export type MaxProductTrackPressAction =
  | { type: "ignore" }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "select"; index: number };

/**
 * Product rows may start only a track already present on the authorized session.
 * Preview sessions contain the single returned preview track, so other rows do nothing.
 */
export function decideMaxProductTrackAction(input: {
  tracks: readonly { trackId: string }[];
  audioItemId: string;
  activeTrackId: string | null;
  listenArmed: boolean;
  isPlaying: boolean;
}): MaxProductTrackPressAction {
  const index = resolveMaxAuthorizedTrackIndex(input.tracks, input.audioItemId);
  if (index == null) {
    return { type: "ignore" };
  }
  const trackId = input.tracks[index]?.trackId;
  if (!trackId) {
    return { type: "ignore" };
  }
  if (input.listenArmed && input.activeTrackId === trackId) {
    return input.isPlaying ? { type: "pause" } : { type: "resume" };
  }
  return { type: "select", index };
}

export function previousMaxTrackIndex(current: number, length: number): number | null {
  if (length <= 0 || current <= 0) {
    return null;
  }
  return current - 1;
}

export function canGoToNextMaxTrack(current: number, length: number): boolean {
  return nextMaxTrackIndex(current, length) !== null;
}

export function canGoToPreviousMaxTrack(current: number, length: number): boolean {
  return previousMaxTrackIndex(current, length) !== null;
}

export function shouldAdvanceAfterMaxTrackEnd(current: number, length: number): boolean {
  return nextMaxTrackIndex(current, length) !== null;
}

export function shouldResetMaxRecoveryCycle(event: "playing" | "play" | "src" | "fetch"): boolean {
  return event === "playing";
}

export function shouldApplyMaxSeekRestore(input: {
  listenerGeneration: number;
  liveGeneration: number;
  listenerTrackId: string;
  liveTrackId: string | null;
}): boolean {
  return (
    input.listenerGeneration === input.liveGeneration &&
    input.liveTrackId !== null &&
    input.listenerTrackId === input.liveTrackId
  );
}

/**
 * Some embedded Chromium hosts (desktop MAX) lock each media element until it
 * gets a play() call inside a user gesture. The first press has no signed URL
 * yet, so the real play() runs after the fetch, outside the gesture, and is
 * rejected. Calling play() synchronously in the click unlocks the element; the
 * later play() with the signed URL is then allowed. Without a source the
 * browser fetches nothing, and the pending promise is aborted by the next
 * load(), which is expected and ignored.
 */
export function unlockMaxAudioElementInGesture(audio: {
  getAttribute: (name: string) => string | null;
  currentSrc: string;
  play: () => Promise<void> | void;
}): boolean {
  if (hasMaxAudioElementSource(audio)) {
    return false;
  }
  try {
    const pending = audio.play();
    if (pending && typeof (pending as Promise<void>).catch === "function") {
      (pending as Promise<void>).catch(() => {});
    }
  } catch {
    // Older engines throw synchronously; the real play() reports problems.
  }
  return true;
}

/** Media "play" events from the gesture unlock (no source yet) are not real playback. */
export function shouldReflectMaxPlayEvent(hasSource: boolean): boolean {
  return hasSource;
}

export type MaxPlayRejectionDiagnostic = {
  errorName: string;
  client: string;
  stage: string;
};

/** Coarse client class only: no full UA, no versions beyond the engine family. */
export function coarseMaxClient(userAgent: string | null | undefined): string {
  const ua = userAgent ?? "";
  const os = /iPhone|iPad|iPod/.test(ua)
    ? "ios"
    : /Android/.test(ua)
      ? "android"
      : /Macintosh|Mac OS X/.test(ua)
        ? "mac"
        : /Windows/.test(ua)
          ? "windows"
          : /Linux/.test(ua)
            ? "linux"
            : "other";
  const engine = /Chrome\/|CriOS\//.test(ua)
    ? "chrome"
    : /Firefox\/|FxiOS\//.test(ua)
      ? "firefox"
      : /Safari\//.test(ua)
        ? "safari"
        : "other";
  return `${os}-${engine}`;
}

export function describeMaxPlayRejection(
  error: unknown,
  userAgent: string | null | undefined,
  stage: string,
): MaxPlayRejectionDiagnostic {
  const rawName =
    error && typeof error === "object" && "name" in error
      ? String((error as { name: unknown }).name)
      : "unknown";
  const errorName = /^[A-Za-z]{1,40}$/.test(rawName) ? rawName : "unknown";
  return { errorName, client: coarseMaxClient(userAgent), stage };
}

/** Signed storage URLs live one hour; re-sign a primed URL well before that. */
export const MAX_PRIMED_SOURCE_MAX_AGE_MS = 45 * 60 * 1000;

/**
 * Desktop MAX can reject a play() that runs after an async signed-URL fetch.
 * For full listening the hook therefore signs the current track as soon as the
 * player is ready and puts the URL on the element (preload="none": no bytes are
 * downloaded). The first press then calls play() directly inside the click.
 * Previews are blob clips and keep the on-press path.
 */
export function shouldPrimeMaxAudioSource(input: {
  playbackMode: string;
  hasTrack: boolean;
  hasSource: boolean;
  isPreparing: boolean;
  hasError: boolean;
  intendedPlaying: boolean;
  alreadyAttempted: boolean;
}): boolean {
  return (
    input.playbackMode === "full" &&
    input.hasTrack &&
    !input.hasSource &&
    !input.isPreparing &&
    !input.hasError &&
    !input.intendedPlaying &&
    !input.alreadyAttempted
  );
}

export function isMaxPrimedSourceFresh(primedAtMs: number, nowMs: number): boolean {
  return nowMs - primedAtMs < MAX_PRIMED_SOURCE_MAX_AGE_MS;
}

/**
 * What a press does with a URL primed before the first press.
 * - "direct": the element holds a fresh URL for this track; call play() in the click.
 * - "stale": the URL is old or belongs to another track; drop it and sign again.
 * - "none": nothing was primed.
 */
export function decideMaxPrimedPress(input: {
  primed: { trackId: string; at: number } | null;
  targetTrackId: string | null;
  hasSource: boolean;
  nowMs: number;
}): "direct" | "stale" | "none" {
  if (!input.primed || !input.hasSource) {
    return "none";
  }
  if (
    input.targetTrackId !== null &&
    input.primed.trackId === input.targetTrackId &&
    isMaxPrimedSourceFresh(input.primed.at, input.nowMs)
  ) {
    return "direct";
  }
  return "stale";
}

/** play() interrupted by a later pause(), load() or source change is not a failure. */
export function isMaxPlayInterruption(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "name" in error &&
      (error as { name: unknown }).name === "AbortError",
  );
}

export const MAX_PLAY_BLOCKED_ERROR = "Нажмите «Слушать» ещё раз.";

/** A browser that still blocks play() asks for one more tap; the source stays set. */
export function maxPlayRejectionUserMessage(error: unknown, fallback: string): string {
  const name =
    error && typeof error === "object" && "name" in error
      ? String((error as { name: unknown }).name)
      : "";
  return name === "NotAllowedError" ? MAX_PLAY_BLOCKED_ERROR : fallback;
}

