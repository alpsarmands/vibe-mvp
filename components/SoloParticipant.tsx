"use client";

import { useCallback } from "react";
import { api } from "@/lib/backend";
import { friendlyError } from "@/lib/errors";
import type { UseSession } from "@/lib/hooks/useSession";
import { useLiveQuery } from "@/lib/hooks/useLiveQuery";
import type { MyIdea, SessionState } from "@/lib/types";
import { IdeaCounter } from "./IdeaCounter";
import { IdeaInput } from "./IdeaInput";
import { SoloBoard } from "./SoloBoard";
import { Button } from "./ui/button";
import { Spinner } from "./ui/feedback";

/** Participant solo phase: type ideas, see your own notes, watch the team count go up. */
export function SoloParticipant({ state, session }: { state: SessionState; session: UseSession }) {
  const fetchMine = useCallback(() => api.listMyIdeas(state.id), [state.id]);
  const { data, error, loading, reload, mutate } = useLiveQuery(fetchMine, session.tick);
  const ideas = data ?? [];

  const paused = state.paused_remaining_ms !== null;

  return (
    <div className="flex flex-col gap-5">
      <section aria-label="Question" className="rounded-2xl bg-primary px-5 py-4 text-primary-foreground">
        <p className="text-sm font-medium opacity-80">Question</p>
        <p className="text-xl font-semibold leading-snug">{state.prompt}</p>
      </section>

      <IdeaInput
        sessionId={state.id}
        disabled={paused}
        onAdded={(idea: MyIdea) => mutate((previous) => [idea, ...(previous ?? [])])}
      />
      {paused ? <p className="text-center text-sm font-medium text-muted-foreground">The host paused the timer.</p> : null}

      <div className="flex items-center justify-between gap-3">
        <IdeaCounter count={ideas.length} size="phone" label="your ideas" singular="your idea" />
        <p className="text-right text-base text-muted-foreground">
          Team: <span className="font-semibold text-foreground tabular-nums">{session.ideaCount}</span>
        </p>
      </div>

      {loading && !data ? (
        <div className="flex items-center justify-center gap-3 py-6 text-muted-foreground">
          <Spinner />
          <span>Loading your ideas...</span>
        </div>
      ) : error && !data ? (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-base font-medium text-destructive">{friendlyError(error)}</p>
          <Button variant="outline" size="sm" onClick={reload}>
            Try again
          </Button>
        </div>
      ) : (
        <SoloBoard
          ideas={ideas}
          disabled={paused}
          onChange={(idea) => mutate((previous) => (previous ?? []).map((i) => (i.id === idea.id ? idea : i)))}
          onRemove={(id) => mutate((previous) => (previous ?? []).filter((i) => i.id !== id))}
        />
      )}
    </div>
  );
}
