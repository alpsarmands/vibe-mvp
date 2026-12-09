"use client";

import { useCallback, useEffect } from "react";
import { api } from "@/lib/backend";
import type { ApiError } from "@/lib/errors";
import type { Group, SessionState, VisibleIdea } from "@/lib/types";
import type { UseSession } from "./useSession";
import { useLiveQuery } from "./useLiveQuery";

export interface Board {
  groups: Group[];
  ideas: VisibleIdea[];
  loading: boolean;
  error: ApiError | null;
  reload: () => void;
  /** Local change for one group, replaced by the next fetch. */
  patchGroup: (id: string, patch: GroupPatch | ((group: Group) => GroupPatch)) => void;
}

export type GroupPatch = Partial<Pick<Group, "vote_total" | "my_votes">>;

interface BoardData {
  groups: Group[];
  ideas: VisibleIdea[];
}

/**
 * The team board: board_groups plus ideas_visible, loaded in the team and results phases and refetched
 * on every hint. `votes` broadcasts patch the totals at once.
 */
export function useBoard(sessionId: string, session: UseSession, state: SessionState): Board {
  const enabled = state.phase === "team" || state.phase === "results";

  const fetchBoard = useCallback(async (): Promise<BoardData> => {
    const [groups, ideas] = await Promise.all([api.listGroups(sessionId), api.listGroupIdeas(sessionId)]);
    return { groups, ideas };
  }, [sessionId]);

  const query = useLiveQuery(fetchBoard, session.tick, enabled);
  const { mutate } = query;

  const patchGroup = useCallback(
    (id: string, patch: GroupPatch | ((group: Group) => GroupPatch)) => {
      mutate((previous) =>
        previous
          ? {
              ...previous,
              groups: previous.groups.map((g) =>
                g.id === id ? { ...g, ...(typeof patch === "function" ? patch(g) : patch) } : g,
              ),
            }
          : previous,
      );
    },
    [mutate],
  );

  const { subscribe } = session;
  useEffect(
    () =>
      subscribe((event) => {
        if (event.type === "votes") patchGroup(event.group_id, { vote_total: event.vote_total });
      }),
    [subscribe, patchGroup],
  );

  return {
    groups: query.data?.groups ?? [],
    ideas: query.data?.ideas ?? [],
    loading: enabled && query.loading,
    error: query.error,
    reload: query.reload,
    patchGroup,
  };
}
