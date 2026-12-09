"use client";

import { useCountdown } from "@/lib/hooks/useCountdown";
import { formatClock, type TimerFields } from "@/lib/time";
import { cn } from "@/lib/cn";

/** Server-time countdown. `size="host"` is for the projector, `"phone"` for the participant header. */
export function Timer({
  fields,
  offsetMs,
  size,
  className,
}: {
  fields: TimerFields;
  offsetMs: number;
  size: "host" | "phone";
  className?: string;
}) {
  const remaining = useCountdown(fields, offsetMs);
  const paused = fields.paused_remaining_ms !== null;
  const low = remaining !== null && remaining <= 10_000 && !paused;

  return (
    <div className={cn("flex items-center gap-3", className)}>
      <span
        role="timer"
        aria-label={remaining === null ? "No timer" : `Time left ${formatClock(remaining)}`}
        className={cn(
          "font-mono font-bold tabular-nums leading-none",
          size === "host" ? "text-7xl" : "text-3xl",
          low ? "text-destructive" : "text-foreground",
          paused ? "opacity-60" : "",
        )}
      >
        {remaining === null ? "--:--" : formatClock(remaining)}
      </span>
      {paused ? (
        <span className={cn("rounded-full bg-muted px-3 py-1 font-semibold", size === "host" ? "text-2xl" : "text-sm")}>
          Paused
        </span>
      ) : null}
    </div>
  );
}
