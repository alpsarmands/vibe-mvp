"use client";

import { motion, type HTMLMotionProps } from "motion/react";
import type { Group } from "@/lib/types";
import { noteColor } from "@/lib/board";
import { cn } from "@/lib/cn";
import { VoteDots } from "./VoteDots";

/** Small stable tilt from the id, so a note keeps its angle when the board reorders. */
export function tiltFor(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 17 + id.charCodeAt(i)) >>> 0;
  return ((hash % 5) - 2) * 0.8;
}

type NoteMotionProps = Omit<HTMLMotionProps<"button">, "children" | "onClick" | "className" | "style" | "aria-label">;

/**
 * One merged group on the board. The size comes from the number of authors (lib/board.ts).
 * It is a button: a click opens the GroupSheet. Text is plain React text.
 */
export function StickyNote({
  group,
  size,
  onOpen,
  showTotal,
  ...motionProps
}: {
  group: Group;
  size: number;
  onOpen: (group: Group) => void;
  /** Show the vote total as dots (host screen). On phones the vote strip below the note shows it. */
  showTotal?: boolean;
} & NoteMotionProps) {
  const fontPx = Math.max(12, Math.round(size * 0.15));
  const lines = Math.max(2, Math.floor((size - 36) / (fontPx * 1.25)) - (showTotal ? 1 : 0));
  const versions = group.idea_count;

  return (
    <motion.button
      type="button"
      onClick={() => onOpen(group)}
      aria-label={`${group.rep_text}. ${group.author_count} ${group.author_count === 1 ? "person" : "people"}, ${group.vote_total} ${group.vote_total === 1 ? "vote" : "votes"}. Open details.`}
      className={cn(
        "flex flex-col justify-between overflow-hidden rounded-md border p-2.5 text-left text-zinc-950 shadow-md",
        "cursor-pointer transition-shadow hover:shadow-xl",
        noteColor(group.id),
      )}
      style={{ width: size, height: size, fontSize: fontPx }}
      {...motionProps}
    >
      <span
        className="block font-semibold leading-tight break-words"
        style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: lines, overflow: "hidden" }}
      >
        {group.rep_text}
      </span>
      <span className="mt-1 flex items-end justify-between gap-1" style={{ fontSize: Math.max(11, Math.round(fontPx * 0.7)) }}>
        <span className="font-medium opacity-80">
          {versions > 1 ? `${versions} versions` : group.author_count > 1 ? `${group.author_count} people` : ""}
        </span>
        {showTotal && group.vote_total > 0 ? <VoteDots count={group.vote_total} max={8} /> : null}
      </span>
    </motion.button>
  );
}
