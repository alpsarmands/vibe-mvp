"use client";

import { motion } from "motion/react";
import { cn } from "@/lib/cn";
import { NOTE_COLORS } from "@/lib/board";

const GOLDEN_ANGLE = 137.5 * (Math.PI / 180);

/**
 * The 4 second "Merging ideas..." scene: notes fly in from around the screen and gather in the middle.
 * `texts` are the viewer's own ideas on a phone; with none (the projector) the notes are blank.
 * Positions come from the golden angle, so nothing random runs during render.
 */
export function MergingTransition({
  texts = [],
  count,
  size,
}: {
  texts?: string[];
  count: number;
  size: "host" | "phone";
}) {
  const total = Math.min(Math.max(texts.length > 0 ? texts.length : count, 6), 18);
  const spread = size === "host" ? 420 : 150;
  const note = size === "host" ? 120 : 64;

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-10 overflow-hidden p-6 text-center">
      <div className="relative" style={{ width: note, height: note }} aria-hidden>
        {Array.from({ length: total }, (_, i) => {
          const angle = i * GOLDEN_ANGLE;
          const radius = spread * (0.55 + 0.45 * ((i % 5) / 4));
          const text = texts.length > 0 ? texts[i % texts.length] : "";
          return (
            <motion.div
              key={i}
              className={cn("absolute inset-0 overflow-hidden rounded-md border p-1.5 text-left text-xs font-semibold text-zinc-950 shadow-md", NOTE_COLORS[i % NOTE_COLORS.length])}
              initial={{ x: Math.cos(angle) * radius * 1.4, y: Math.sin(angle) * radius, rotate: (i % 7) * 9 - 27, opacity: 0, scale: 1 }}
              animate={{ x: 0, y: 0, rotate: ((i % 3) - 1) * 4, opacity: 1, scale: 0.95 }}
              transition={{ duration: 3.2, delay: i * 0.06, ease: [0.45, 0, 0.2, 1] }}
              style={{ fontSize: size === "host" ? 14 : 10 }}
            >
              <span className="line-clamp-4 break-words">{text}</span>
            </motion.div>
          );
        })}
      </div>
      <div className="flex flex-col items-center gap-3">
        <h2 className={cn("font-bold", size === "host" ? "text-6xl" : "text-3xl")}>Merging ideas...</h2>
        <p className={cn("text-muted-foreground", size === "host" ? "text-3xl" : "text-lg")}>
          Similar ideas are being grouped. The team board is next.
        </p>
      </div>
    </div>
  );
}
