"use client";

import { useCallback, useState } from "react";
import type { Board } from "@/lib/hooks/useBoard";
import type { SessionState } from "@/lib/types";
import { Button } from "./ui/button";
import { Spinner } from "./ui/feedback";
import { friendlyError } from "@/lib/errors";
import { GroupSheet } from "./GroupSheet";
import { TeamBoard } from "./TeamBoard";

/** Projector view of the team phase: the question on top, the spiral board below. */
export function TeamHost({ state, board }: { state: SessionState; board: Board }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const close = useCallback(() => setOpenId(null), []);
  const open = board.groups.find((g) => g.id === openId) ?? null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <p className="px-10 pt-4 text-center text-3xl font-semibold text-balance">{state.prompt}</p>
      {board.loading && board.groups.length === 0 ? (
        <div className="flex flex-1 items-center justify-center gap-4 text-3xl text-muted-foreground">
          <Spinner className="size-10" />
          Loading the board...
        </div>
      ) : board.error && board.groups.length === 0 ? (
        <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-4">
          <p className="text-3xl font-medium text-destructive">{friendlyError(board.error)}</p>
          <Button size="lg" variant="outline" onClick={board.reload}>
            Try again
          </Button>
        </div>
      ) : board.groups.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
          <h2 className="text-5xl font-bold">No ideas on the board</h2>
          <p className="text-3xl text-muted-foreground">Nobody added an idea in the solo phase.</p>
        </div>
      ) : (
        <TeamBoard groups={board.groups} variant="host" onOpen={(g) => setOpenId(g.id)} />
      )}
      <GroupSheet group={open} ideas={board.ideas} loading={board.loading} variant="host" onClose={close} />
    </div>
  );
}
