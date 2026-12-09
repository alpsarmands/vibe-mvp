"use client";

import { motion } from "motion/react";
import { useMemo } from "react";
import { sortForResults } from "@/lib/board";
import type { Group } from "@/lib/types";
import { cn } from "@/lib/cn";
import { VoteDots } from "./VoteDots";

const RANK_STYLES = [
  "border-amber-400 bg-amber-100",
  "border-zinc-400 bg-zinc-100",
  "border-orange-400 bg-orange-100",
] as const;
const RANK_LABELS = ["1st", "2nd", "3rd"] as const;

/** Final ranking: votes first, then how many people had the idea. The top 3 (with votes) are highlighted. */
export function Results({
  groups,
  size,
  onOpen,
}: {
  groups: Group[];
  size: "host" | "phone";
  onOpen: (group: Group) => void;
}) {
  const sorted = useMemo(() => sortForResults(groups), [groups]);
  const host = size === "host";

  if (sorted.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <h2 className={cn("font-bold", host ? "text-5xl" : "text-2xl")}>No ideas to rank</h2>
        <p className={cn("text-muted-foreground", host ? "text-3xl" : "text-base")}>
          Nobody added an idea in this session.
        </p>
      </div>
    );
  }

  const anyVotes = sorted.some((g) => g.vote_total > 0);

  return (
    <div className={cn("mx-auto flex w-full flex-col gap-6", host ? "max-w-6xl px-10 py-8" : "px-4 py-5")}>
      <h2 className={cn("font-bold", host ? "text-6xl" : "text-3xl")}>Results</h2>
      {!anyVotes ? (
        <p className={cn("text-muted-foreground", host ? "text-3xl" : "text-base")}>
          Nobody voted, so ideas are ordered by how many people had them.
        </p>
      ) : null}
      <ol className="flex flex-col gap-3" aria-label="Ranked ideas">
        {sorted.map((group, index) => {
          const top = anyVotes && index < 3 && group.vote_total > 0;
          return (
            <motion.li
              key={group.id}
              layout
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ type: "spring", stiffness: 260, damping: 26, delay: Math.min(index, 12) * 0.06 }}
            >
              <button
                type="button"
                onClick={() => onOpen(group)}
                className={cn(
                  "flex w-full items-center gap-4 rounded-2xl border text-left",
                  host ? "px-8 py-5" : "px-4 py-3",
                  top ? cn("border-2 shadow-md", RANK_STYLES[index]) : "border-border bg-card",
                )}
              >
                <span
                  className={cn(
                    "shrink-0 rounded-full text-center font-black tabular-nums",
                    top ? "bg-zinc-950 text-white" : "bg-muted text-foreground",
                    host ? "min-w-20 px-4 py-2 text-4xl" : "min-w-12 px-2 py-1 text-lg",
                  )}
                >
                  {top ? RANK_LABELS[index] : index + 1}
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className={cn("font-semibold break-words", host ? (top ? "text-5xl" : "text-3xl") : top ? "text-xl" : "text-base")}>
                    {group.rep_text}
                  </span>
                  <span className={cn("text-muted-foreground", host ? "text-2xl" : "text-sm")}>
                    {group.author_count} {group.author_count === 1 ? "person" : "people"}
                    {group.idea_count > 1 ? `, ${group.idea_count} versions` : ""}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <span className={cn("font-black tabular-nums", host ? "text-6xl" : "text-2xl")}>{group.vote_total}</span>
                  <span className={cn("text-muted-foreground", host ? "text-xl" : "text-xs")}>
                    {group.vote_total === 1 ? "vote" : "votes"}
                  </span>
                  {host && group.vote_total > 0 ? <VoteDots count={group.vote_total} max={12} size="lg" /> : null}
                </span>
              </button>
            </motion.li>
          );
        })}
      </ol>
    </div>
  );
}
