"use client";

import { useCallback, useState } from "react";
import { friendlyError } from "@/lib/errors";
import type { Board } from "@/lib/hooks/useBoard";
import type { Voting } from "@/lib/hooks/useVoting";
import type { SessionState } from "@/lib/types";
import { Button } from "./ui/button";
import { Spinner } from "./ui/feedback";
import { GroupSheet } from "./GroupSheet";
import { TeamBoard } from "./TeamBoard";

/** Phone team phase: a grid of merged notes with a vote button each and the votes you have left. */
export function TeamParticipant({
  state,
  board,
  voting,
}: {
  state: SessionState;
  board: Board;
  voting: Voting;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const close = useCallback(() => setOpenId(null), []);
  const open = board.groups.find((g) => g.id === openId) ?? null;

  return (
    <div className="flex flex-col gap-4 px-4 pb-10">
      <section aria-label="Question" className="rounded-2xl bg-primary px-5 py-3 text-primary-foreground">
        <p className="text-lg font-semibold leading-snug">{state.prompt}</p>
      </section>
      {voting.error ? (
        <p role="alert" className="text-base font-medium text-destructive">
          {voting.error}
        </p>
      ) : null}

      {board.loading && board.groups.length === 0 ? (
        <div className="flex items-center justify-center gap-3 py-10 text-muted-foreground">
          <Spinner />
          <span>Loading the board...</span>
        </div>
      ) : board.error && board.groups.length === 0 ? (
        <div role="alert" className="flex flex-col items-start gap-2 py-6">
          <p className="text-base font-medium text-destructive">{friendlyError(board.error)}</p>
          <Button variant="outline" size="sm" onClick={board.reload}>
            Try again
          </Button>
        </div>
      ) : board.groups.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border px-4 py-10 text-center text-base text-muted-foreground">
          No ideas on the board. Nobody added one in the solo phase.
        </p>
      ) : (
        <TeamBoard groups={board.groups} variant="phone" voting={voting} onOpen={(g) => setOpenId(g.id)} />
      )}

      <GroupSheet group={open} ideas={board.ideas} loading={board.loading} variant="phone" voting={voting} onClose={close} />
    </div>
  );
}
