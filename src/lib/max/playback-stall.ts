import { coarseMaxClient } from "@/lib/max/max-audio-playback";

/**
 * Desktop MAX can leave an accepted play() hanging: the button shows «Пауза»
 * at 0:00 / 0:00 and the file is never requested. The player detects that
 * state, signs the track again, then falls back to a downloaded blob, and
 * reports a small sanitized snapshot with the next signing request.
 */
export const MAX_PLAY_STALL_MS = 8_000;
export const MAX_STALL_BLOB_MAX_BYTES = 150 * 1024 * 1024;

/**
 * Reads a response body into a Blob without ever holding more than maxBytes.
 * Content-Length is only a hint (it can be absent or wrong), so the real byte
 * count is enforced while streaming.
 */
export async function readMaxResponseBounded(
  response: Response,
  maxBytes: number,
): Promise<Blob> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error("blob_too_large");
  }
  const body = response.body;
  if (!body) {
    throw new Error("blob_no_stream");
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new Error("blob_too_large");
    }
    chunks.push(value);
  }
  return new Blob(chunks as BlobPart[], {
    type: response.headers.get("content-type") || "audio/mpeg",
  });
}

const TRACE_LIMIT = 16;
const VISIBILITY = new Set(["visible", "hidden", "prerender", "unknown"]);

export type MaxStallRecovery = "resign" | "blob" | "fail";

/** attempt 0 -> sign again; attempt 1 -> download as blob; later -> give up. */
export function decideMaxStallRecovery(attempt: number): MaxStallRecovery {
  if (attempt <= 0) return "resign";
  if (attempt === 1) return "blob";
  return "fail";
}

export function isMaxPlaybackStalled(input: {
  hasSource: boolean;
  intendedPlaying: boolean;
  paused: boolean;
  hasError: boolean;
  readyState: number;
}): boolean {
  return (
    input.hasSource &&
    input.intendedPlaying &&
    !input.paused &&
    !input.hasError &&
    input.readyState < 2
  );
}

export function pushMaxTraceEvent(
  trace: string[],
  name: string,
  elapsedMs: number,
): string[] {
  const safeName = name.toLowerCase().replace(/[^a-z]/g, "").slice(0, 16);
  if (!safeName) return trace;
  const at = Math.min(999_999, Math.max(0, Math.round(elapsedMs)));
  const next = [...trace, `${safeName}@${at}`];
  return next.length > TRACE_LIMIT ? next.slice(next.length - TRACE_LIMIT) : next;
}

export type MaxPlaybackDiag = {
  stage: string;
  attempt: number;
  readyState: number;
  networkState: number;
  paused: boolean;
  primed: boolean;
  primedAgeSec: number | null;
  visibility: string;
  client: string;
  mode: string;
  events: string[];
};

export function buildMaxPlaybackDiag(input: {
  stage: string;
  attempt: number;
  readyState: number;
  networkState: number;
  paused: boolean;
  primedAtMs: number | null;
  nowMs: number;
  visibility: string | null | undefined;
  userAgent: string | null | undefined;
  mode: string;
  events: string[];
}): MaxPlaybackDiag {
  return {
    stage: input.stage,
    attempt: input.attempt,
    readyState: input.readyState,
    networkState: input.networkState,
    paused: input.paused,
    primed: input.primedAtMs !== null,
    primedAgeSec:
      input.primedAtMs === null
        ? null
        : Math.max(0, Math.round((input.nowMs - input.primedAtMs) / 1000)),
    visibility: input.visibility && VISIBILITY.has(input.visibility) ? input.visibility : "unknown",
    client: coarseMaxClient(input.userAgent),
    mode: input.mode,
    events: input.events,
  };
}

function intInRange(value: unknown, min: number, max: number): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max
    ? value
    : null;
}

/** Server side: keep only fixed, harmless fields. Anything else drops the report. */
export function sanitizeMaxPlaybackDiag(raw: unknown): MaxPlaybackDiag | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const attempt = intInRange(value.attempt, 0, 5);
  const readyState = intInRange(value.readyState, 0, 4);
  const networkState = intInRange(value.networkState, 0, 3);
  const primedAgeSec =
    value.primedAgeSec === null ? null : intInRange(value.primedAgeSec, 0, 86_400);
  if (
    typeof value.stage !== "string" ||
    !/^[a-z_]{1,24}$/.test(value.stage) ||
    attempt === null ||
    readyState === null ||
    networkState === null ||
    typeof value.paused !== "boolean" ||
    typeof value.primed !== "boolean" ||
    (value.primedAgeSec !== null && primedAgeSec === null) ||
    typeof value.visibility !== "string" ||
    !VISIBILITY.has(value.visibility) ||
    typeof value.client !== "string" ||
    !/^[a-z]{2,10}-[a-z]{2,10}$/.test(value.client) ||
    (value.mode !== "full" && value.mode !== "preview") ||
    !Array.isArray(value.events) ||
    value.events.length > TRACE_LIMIT ||
    !value.events.every(
      (event) => typeof event === "string" && /^[a-z]{2,16}@\d{1,6}$/.test(event),
    )
  ) {
    return null;
  }
  return {
    stage: value.stage,
    attempt,
    readyState,
    networkState,
    paused: value.paused,
    primed: value.primed,
    primedAgeSec,
    visibility: value.visibility,
    client: value.client,
    mode: value.mode,
    events: value.events as string[],
  };
}
