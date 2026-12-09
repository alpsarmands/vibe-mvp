"use client";

import { remainingMs, type TimerFields } from "@/lib/time";
import { useNow } from "./useNow";

/** Remaining ms of the running phase in server time, or null before the first tick or when there is no timer. */
export function useCountdown(fields: TimerFields | null, offsetMs: number): number | null {
  const now = useNow();
  if (!fields || now === 0) return fields?.paused_remaining_ms ?? null;
  return remainingMs(fields, now, offsetMs);
}
