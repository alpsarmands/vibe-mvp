"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef } from "react";
import type { Group, VisibleIdea } from "@/lib/types";
import type { Voting } from "@/lib/hooks/useVoting";
import { cn } from "@/lib/cn";
import { Button } from "./ui/button";
import { Spinner } from "./ui/feedback";
import { VoteDots } from "./VoteDots";

/**
 * Dialog for one group: every version people wrote ("see all N versions"). Names show only when the
 * session is not anonymous (the server sends author_name null otherwise). Phones can vote from here too.
 */
export function GroupSheet({
  group,
  ideas,
  loading,
  variant,
  voting,
  onClose,
}: {
  group: Group | null;
  ideas: VisibleIdea[];
  loading: boolean;
  variant: "host" | "phone";
  voting?: Voting;
  onClose: () => void;
}) {
  return (
    <AnimatePresence>
      {group ? (
        <SheetBody key={group.id} group={group} ideas={ideas} loading={loading} variant={variant} voting={voting} onClose={onClose} />
      ) : null}
    </AnimatePresence>
  );
}

function SheetBody({
  group,
  ideas,
  loading,
  variant,
  voting,
  onClose,
}: {
  group: Group;
  ideas: VisibleIdea[];
  loading: boolean;
  variant: "host" | "phone";
  voting?: Voting;
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const host = variant === "host";
  const versions = ideas.filter((i) => i.group_id === group.id);
  const pending = voting?.pending.has(group.id) ?? false;

  // Keep the latest onClose without re-running the focus effect on every parent render.
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  // Focus moves into the dialog and comes back to the note when it closes. Escape closes it.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      before?.focus?.();
    };
  }, []);

  return (
    <motion.div
      className={cn("fixed inset-0 z-50 flex", host ? "items-center justify-center p-10" : "items-end")}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
    >
      <div className="absolute inset-0 bg-zinc-950/50" onClick={onClose} aria-hidden />
      <motion.div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="group-title"
        tabIndex={-1}
        initial={host ? { scale: 0.92, opacity: 0 } : { y: "100%" }}
        animate={host ? { scale: 1, opacity: 1 } : { y: 0 }}
        exit={host ? { scale: 0.92, opacity: 0 } : { y: "100%" }}
        transition={{ type: "spring", stiffness: 380, damping: 36 }}
        className={cn(
          "relative flex max-h-[85dvh] w-full flex-col gap-4 overflow-y-auto bg-card p-6 shadow-2xl",
          host ? "max-w-3xl rounded-3xl" : "rounded-t-3xl",
        )}
      >
        <div className="flex items-start justify-between gap-4">
          <h2 id="group-title" className={cn("font-bold leading-tight break-words", host ? "text-4xl" : "text-2xl")}>
            {group.rep_text}
          </h2>
          <Button variant="outline" size="sm" onClick={onClose} aria-label="Close details">
            Close
          </Button>
        </div>

        <p className={cn("text-muted-foreground", host ? "text-2xl" : "text-base")}>
          {group.author_count} {group.author_count === 1 ? "person" : "people"} had this idea.
          {group.vote_total > 0 ? ` ${group.vote_total} ${group.vote_total === 1 ? "vote" : "votes"}.` : ""}
        </p>

        <section aria-label="All versions" className="flex flex-col gap-2">
          <h3 className={cn("font-semibold", host ? "text-2xl" : "text-lg")}>
            {group.idea_count === 1 ? "The idea" : `All ${group.idea_count} versions`}
          </h3>
          {loading && versions.length === 0 ? (
            <div className="flex items-center gap-3 text-muted-foreground">
              <Spinner />
              <span>Loading versions...</span>
            </div>
          ) : versions.length === 0 ? (
            <p className="text-muted-foreground">No versions to show.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {versions.map((idea, i) => (
                <li key={`${idea.group_id}-${i}`} className={cn("rounded-xl border border-border bg-muted px-4 py-3", host ? "text-2xl" : "text-base")}>
                  <p className="break-words whitespace-pre-wrap">{idea.body}</p>
                  {idea.author_name ? <p className="mt-1 text-sm font-medium text-muted-foreground">{idea.author_name}</p> : null}
                </li>
              ))}
            </ul>
          )}
        </section>

        {voting ? (
          <div className="flex flex-col gap-3 border-t border-border pt-4">
            <div className="flex items-center justify-between gap-3">
              <span className="text-base font-semibold">Your votes here</span>
              <VoteDots count={group.my_votes} size="lg" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Button
                size="lg"
                disabled={pending || voting.votesLeft === 0}
                onClick={() => void voting.cast(group.id)}
              >
                Vote
              </Button>
              <Button
                size="lg"
                variant="outline"
                disabled={pending || group.my_votes === 0}
                onClick={() => void voting.retract(group.id)}
              >
                Remove a vote
              </Button>
            </div>
            {voting.error ? (
              <p role="alert" className="text-base font-medium text-destructive">
                {voting.error}
              </p>
            ) : null}
          </div>
        ) : null}
      </motion.div>
    </motion.div>
  );
}
