"use client";

import type { UseSession } from "@/lib/hooks/useSession";
import type { SessionState } from "@/lib/types";
import { IdeaCounter } from "./IdeaCounter";

/** Projector view of the solo phase: the question and a big counter, never the ideas themselves. */
export function SoloHost({ state, session }: { state: SessionState; session: UseSession }) {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col items-center justify-center gap-10 px-10 py-8 text-center">
      <h2 className="text-6xl leading-tight font-bold text-balance">{state.prompt}</h2>
      <IdeaCounter count={session.ideaCount} size="host" className="justify-center" />
      <p className="text-3xl text-muted-foreground">
        Everyone is writing privately.
        {session.participantCount > 0 ? ` ${session.participantCount} ${session.participantCount === 1 ? "person" : "people"} in.` : null}
      </p>
    </div>
  );
}
