"use client";

import { useCallback, useRef, useState } from "react";
import { api } from "@/lib/backend";
import { friendlyError } from "@/lib/errors";
import type { SessionState } from "@/lib/types";
import type { Board } from "./useBoard";

export interface Voting {
  votesLeft: number;
  pending: ReadonlySet<string>;
  error: string | null;
  cast: (groupId: string) => Promise<void>;
  retract: (groupId: string) => Promise<void>;
}

/**
 * Dot voting for one participant. The count of votes left comes from the groups' `my_votes`
 * (what the server says) until the board has loaded, then from the session state.
 */
export function useVoting(state: SessionState, board: Board): Voting {
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(new Set<string>());

  const used = board.groups.reduce((sum, g) => sum + g.my_votes, 0);
  const votesLeft = board.groups.length > 0 ? Math.max(0, state.votes_per_user - used) : state.my_votes_left;

  const { patchGroup, reload } = board;

  const act = useCallback(
    async (groupId: string, kind: "cast" | "retract") => {
      // One call per note at a time, so a double tap cannot spend two votes by accident.
      if (inFlight.current.has(groupId)) return;
      inFlight.current.add(groupId);
      setPending(new Set(inFlight.current));
      setError(null);
      try {
        const result = kind === "cast" ? await api.castVote(groupId) : await api.retractVote(groupId);
        patchGroup(groupId, (g) => ({
          vote_total: result.vote_total,
          my_votes: Math.max(0, g.my_votes + (kind === "cast" ? 1 : -1)),
        }));
      } catch (e) {
        setError(friendlyError(e));
        reload();
      } finally {
        inFlight.current.delete(groupId);
        setPending(new Set(inFlight.current));
      }
    },
    [patchGroup, reload],
  );

  const cast = useCallback((groupId: string) => act(groupId, "cast"), [act]);
  const retract = useCallback((groupId: string) => act(groupId, "retract"), [act]);

  return { votesLeft, pending, error, cast, retract };
}
