"use client";

import { useState } from "react";
import { api } from "@/lib/backend";
import { friendlyError } from "@/lib/errors";
import type { UseSession } from "@/lib/hooks/useSession";
import type { SessionState } from "@/lib/types";
import { JoinCodeBanner } from "./JoinCodeBanner";
import { ParticipantList } from "./ParticipantList";
import { Button } from "./ui/button";

/** Projector lobby: join code, who has arrived, Start. */
export function HostLobby({ state, session }: { state: SessionState; session: UseSession }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      session.applyState(await api.advancePhase(state.id, "lobby"));
    } catch (e) {
      setError(friendlyError(e));
      setBusy(false);
    }
  }

  const count = session.participantCount;

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-8 px-10 py-8">
      <JoinCodeBanner code={state.join_code} />
      <section aria-label="People who joined" className="flex flex-1 flex-col gap-4">
        <h2 className="text-4xl font-bold">
          {count === 0 ? "Waiting for people" : count === 1 ? "1 person joined" : `${count} people joined`}
        </h2>
        <ParticipantList sessionId={state.id} tick={session.tick} online={session.online} size="host" />
      </section>
      <div className="flex flex-col items-center gap-3">
        {error ? (
          <p role="alert" className="text-2xl font-medium text-destructive">
            {error}
          </p>
        ) : null}
        <Button size="xl" onClick={() => void start()} disabled={busy}>
          {busy ? "Starting..." : "Start brainstorm"}
        </Button>
        {count === 0 ? <p className="text-xl text-muted-foreground">You can start now, but nobody else is in yet.</p> : null}
      </div>
    </div>
  );
}
