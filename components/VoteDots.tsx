import { cn } from "@/lib/cn";

/** A row of dots: `count` filled ones, capped at `max` with a "+n" for the rest. */
export function VoteDots({
  count,
  max = 10,
  size = "sm",
  className,
}: {
  count: number;
  max?: number;
  size?: "sm" | "lg";
  className?: string;
}) {
  const shown = Math.min(count, max);
  const extra = count - shown;
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1", className)} role="img" aria-label={`${count} ${count === 1 ? "vote" : "votes"}`}>
      {Array.from({ length: shown }, (_, i) => (
        <span key={i} aria-hidden className={cn("rounded-full bg-zinc-950", size === "lg" ? "size-4" : "size-2.5")} />
      ))}
      {extra > 0 ? (
        <span aria-hidden className={cn("font-bold tabular-nums", size === "lg" ? "text-lg" : "text-xs")}>
          +{extra}
        </span>
      ) : null}
    </span>
  );
}

/** "2 of 3 votes left" with a dot per vote: filled = still yours to place. */
export function VotesLeft({ left, total, className }: { left: number; total: number; className?: string }) {
  return (
    <div className={cn("flex items-center gap-3", className)} aria-live="polite">
      <span className="flex items-center gap-1.5" aria-hidden>
        {Array.from({ length: total }, (_, i) => (
          <span
            key={i}
            className={cn("size-3.5 rounded-full border-2 border-zinc-950", i < left ? "bg-zinc-950" : "bg-transparent")}
          />
        ))}
      </span>
      <span className="text-base font-semibold">
        {left === 0 ? "No votes left" : `${left} of ${total} ${total === 1 ? "vote" : "votes"} left`}
      </span>
    </div>
  );
}
