// Pure time helpers (spec section 3). Clients only display time; the server decides phases.

export interface TimerFields {
  phase_ends_at: string | null;
  paused_remaining_ms: number | null;
}

export interface OffsetSample {
  /** serverNow - clientNow, in ms. */
  offsetMs: number;
  /** Round trip of the call the sample came from, in ms. */
  rttMs: number;
}

/** Offset sample from one get_session_state call: server_now minus the midpoint of the call. */
export function offsetSample(
  serverNowIso: string,
  t0: number,
  t1: number,
): OffsetSample {
  const serverNow = Date.parse(serverNowIso);
  return { offsetMs: serverNow - (t0 + t1) / 2, rttMs: Math.max(0, t1 - t0) };
}

/** Keeps the sample with the lowest round trip. */
export function betterSample(
  current: OffsetSample | null,
  next: OffsetSample,
): OffsetSample {
  if (!current || next.rttMs <= current.rttMs) return next;
  return current;
}

/**
 * Remaining ms of the running phase: `paused_remaining_ms` when paused, otherwise
 * ends minus server time (client clock plus offset), never below 0.
 * Returns null when the phase has no timer (lobby, results).
 */
export function remainingMs(
  fields: TimerFields,
  clientNowMs: number,
  offsetMs: number,
): number | null {
  if (fields.paused_remaining_ms !== null) return fields.paused_remaining_ms;
  if (!fields.phase_ends_at) return null;
  return Math.max(0, Date.parse(fields.phase_ends_at) - (clientNowMs + offsetMs));
}

/** 75300 gives "1:15". Rounds up so the display shows 0:00 only at the very end. */
export function formatClock(ms: number): string {
  const totalSeconds = Math.ceil(Math.max(0, ms) / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}
