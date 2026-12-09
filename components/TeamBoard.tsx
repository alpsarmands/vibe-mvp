"use client";

import { motion } from "motion/react";
import { useMemo } from "react";
import { layoutSpiral, noteSize, sortForBoard, type BoardVariant } from "@/lib/board";
import { useElementSize } from "@/lib/hooks/useElementSize";
import type { Voting } from "@/lib/hooks/useVoting";
import type { Group } from "@/lib/types";
import { cn } from "@/lib/cn";
import { Button } from "./ui/button";
import { StickyNote, tiltFor } from "./StickyNote";

const POP = { type: "spring", stiffness: 260, damping: 22 } as const;

/**
 * The team board. On the projector the notes sit on a golden-angle spiral, biggest and most voted in
 * the middle. On a phone they sit in a wrapping grid with the same size rule. Notes pop in staggered
 * and slide to their new place with a spring when votes change the order.
 */
export function TeamBoard({
  groups,
  variant,
  voting,
  onOpen,
}: {
  groups: Group[];
  variant: BoardVariant;
  voting?: Voting;
  onOpen: (group: Group) => void;
}) {
  const sorted = useMemo(() => sortForBoard(groups), [groups]);
  return variant === "host" ? (
    <SpiralBoard groups={sorted} onOpen={onOpen} />
  ) : (
    <PhoneGrid groups={sorted} voting={voting} onOpen={onOpen} />
  );
}

function SpiralBoard({ groups, onOpen }: { groups: Group[]; onOpen: (group: Group) => void }) {
  const [ref, box] = useElementSize<HTMLDivElement>();

  // A bigger projector grows the base note a little; layout is rebuilt only when the step changes.
  const baseScale = box.width === 0 ? 1 : Math.round(Math.min(Math.max(box.width / 1280, 1), 1.5) * 10) / 10;
  const squash = box.width === 0 ? 0.6 : Math.round(Math.min(Math.max(box.height / box.width, 0.4), 0.9) * 10) / 10;

  const layout = useMemo(
    () =>
      layoutSpiral(
        groups.map((g) => ({ id: g.id, size: noteSize(g.author_count, "host", baseScale) })),
        18,
        squash,
      ),
    [groups, baseScale, squash],
  );

  const pad = 32;
  const fit =
    layout.width === 0 || box.width === 0
      ? 1
      : Math.min(1, (box.width - pad * 2) / layout.width, (box.height - pad * 2) / layout.height);
  const byId = new Map(groups.map((g) => [g.id, g]));

  return (
    <div ref={ref} className="relative min-h-0 w-full flex-1 overflow-hidden" aria-label="Team board">
      {box.width > 0 ? (
        <motion.div
          className="absolute top-1/2 left-1/2 size-0"
          animate={{ scale: fit }}
          transition={{ type: "spring", stiffness: 120, damping: 20 }}
        >
          {layout.notes.map((placed, index) => {
            const group = byId.get(placed.id);
            if (!group) return null;
            return (
              <StickyNote
                key={group.id}
                group={group}
                size={placed.size}
                showTotal
                positioned
                onOpen={onOpen}
                initial={{ x: placed.x - placed.size / 2, y: placed.y - placed.size / 2, scale: 0, opacity: 0, rotate: tiltFor(group.id) }}
                animate={{ x: placed.x - placed.size / 2, y: placed.y - placed.size / 2, scale: 1, opacity: 1, rotate: tiltFor(group.id) }}
                transition={{ ...POP, delay: index < 40 ? index * 0.05 : 0 }}
              />
            );
          })}
        </motion.div>
      ) : null}
    </div>
  );
}

function PhoneGrid({
  groups,
  voting,
  onOpen,
}: {
  groups: Group[];
  voting?: Voting;
  onOpen: (group: Group) => void;
}) {
  const [ref, box] = useElementSize<HTMLUListElement>();
  const baseScale = box.width === 0 ? 1 : Math.min(Math.max(box.width / 340, 0.85), 1.3);

  return (
    <ul ref={ref} className="flex flex-wrap items-start justify-center gap-3" aria-label="Team board">
      {groups.map((group, index) => {
        const size = Math.round(noteSize(group.author_count, "phone", baseScale));
        const pending = voting?.pending.has(group.id) ?? false;
        return (
          <motion.li
            key={group.id}
            layout
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ ...POP, delay: index < 30 ? index * 0.04 : 0 }}
            className="flex flex-col gap-1.5"
            style={{ width: size }}
          >
            <StickyNote group={group} size={size} fontRatio={0.13} onOpen={onOpen} animate={{ rotate: tiltFor(group.id) }} />
            <div className="flex items-center justify-between gap-1.5">
              <span className={cn("text-sm font-semibold tabular-nums", group.vote_total === 0 && "text-muted-foreground")}>
                {group.vote_total} {group.vote_total === 1 ? "vote" : "votes"}
              </span>
              {group.my_votes > 0 ? <span className="text-xs font-semibold text-muted-foreground">you: {group.my_votes}</span> : null}
            </div>
            {voting ? (
              <div className="flex gap-1.5">
                {group.my_votes > 0 ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-11 flex-1 px-0"
                    disabled={pending}
                    aria-label={`Remove a vote from: ${group.rep_text}`}
                    onClick={() => void voting.retract(group.id)}
                  >
                    -
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  className="h-11 flex-1 px-0"
                  disabled={pending || voting.votesLeft === 0}
                  aria-label={`Vote for: ${group.rep_text}`}
                  onClick={() => void voting.cast(group.id)}
                >
                  {group.my_votes > 0 ? "+" : "Vote"}
                </Button>
              </div>
            ) : null}
          </motion.li>
        );
      })}
    </ul>
  );
}
