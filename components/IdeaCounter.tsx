"use client";

import { AnimatePresence, motion } from "motion/react";
import { cn } from "@/lib/cn";

/** Live idea count. The number pops when it changes. Counts only: nobody sees other people's ideas in solo. */
export function IdeaCounter({
  count,
  size,
  label = "ideas so far",
  singular = "idea so far",
  className,
}: {
  count: number;
  size: "host" | "phone";
  label?: string;
  singular?: string;
  className?: string;
}) {
  return (
    <div className={cn("flex items-baseline gap-3", className)} aria-live="polite">
      <span className={cn("relative inline-flex overflow-hidden", size === "host" ? "h-[1em] min-w-[1ch] text-[12rem] leading-none" : "text-4xl")}>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={count}
            initial={{ y: "60%", opacity: 0, scale: 0.8 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: "-60%", opacity: 0 }}
            transition={{ type: "spring", stiffness: 500, damping: 30 }}
            className="font-black tabular-nums"
          >
            {count}
          </motion.span>
        </AnimatePresence>
      </span>
      <span className={cn("font-medium text-muted-foreground", size === "host" ? "text-4xl" : "text-lg")}>
        {count === 1 ? singular : label}
      </span>
    </div>
  );
}
