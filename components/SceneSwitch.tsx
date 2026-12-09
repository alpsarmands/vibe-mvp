"use client";

import { AnimatePresence, motion, MotionConfig } from "motion/react";
import type { ReactNode } from "react";

/**
 * Switches scenes with a short exit and enter, keyed by phase: solo notes zoom out, team notes pop in.
 * Reduced-motion users get plain cuts (MotionConfig).
 */
export function SceneSwitch({ sceneKey, children }: { sceneKey: string; children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={sceneKey}
          className="flex min-h-0 flex-1 flex-col"
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, scale: 1.06 }}
          transition={{ duration: 0.25, ease: "easeOut" }}
        >
          {children}
        </motion.div>
      </AnimatePresence>
    </MotionConfig>
  );
}
