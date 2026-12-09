"use client";

import type { UseSession } from "@/lib/hooks/useSession";
import type { SessionState } from "@/lib/types";
import { Card } from "./ui/card";
import { Spinner } from "./ui/feedback";
import { ParticipantList } from "./ParticipantList";

/** Participant lobby on the phone: you are in, waiting for the host to press Start. */
export function WaitingRoom({ state, session }: { state: SessionState; session: UseSession }) {
  return (
    <div className="flex flex-col gap-5">
      <Card className="flex flex-col items-center gap-3 text-center">
        <Spinner className="size-8" />
        <h2 className="text-2xl font-semibold">You are in</h2>
        <p className="text-base text-muted-foreground">Waiting for the host to start. Keep this page open.</p>
      </Card>
      <section aria-label="Question" className="rounded-2xl bg-primary px-5 py-4 text-primary-foreground">
        <p className="text-sm font-medium opacity-80">Question</p>
        <p className="text-xl font-semibold leading-snug">{state.prompt}</p>
      </section>
      <section aria-label="People who joined" className="flex flex-col gap-3">
        <h3 className="text-lg font-semibold">
          {session.participantCount === 1 ? "1 person here" : `${session.participantCount} people here`}
        </h3>
        <ParticipantList sessionId={state.id} tick={session.tick} online={session.online} size="phone" />
      </section>
    </div>
  );
}
