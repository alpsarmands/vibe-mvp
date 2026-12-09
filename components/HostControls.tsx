"use client";

import { useState } from "react";
import { api } from "@/lib/backend";
import { friendlyError } from "@/lib/errors";
import type { SessionState } from "@/lib/types";
import { Button } from "./ui/button";

const SKIP_LABEL: Record<string, string> = {
  solo: "Skip to merge",
  merging: "Skip merge",
  team: "Show results",
};

/** Pause or resume, plus or minus 60 s, skip, end. Every call returns the new state, which we hand back up. */
export function HostControls({
  state,
  onState,
}: {
  state: SessionState;
  onState: (next: SessionState) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);

  const run = async (action: () => Promise<SessionState>) => {
    setBusy(true);
    setError(null);
    try {
      onState(await action());
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  const id = state.id;
  const timed = state.phase === "solo" || state.phase === "team";
  const paused = state.paused_remaining_ms !== null;
  const skip = SKIP_LABEL[state.phase];
  const ended = state.ended_at !== null;

  return (
    <div className="flex flex-col gap-2" role="group" aria-label="Host controls">
      <div className="flex flex-wrap items-center gap-2">
        {timed ? (
          <>
            <Button
              variant="outline"
              disabled={busy || ended}
              onClick={() => run(() => (paused ? api.resumeTimer(id) : api.pauseTimer(id)))}
            >
              {paused ? "Resume" : "Pause"}
            </Button>
            <Button variant="outline" disabled={busy || ended} onClick={() => run(() => api.adjustTimer(id, -60))}>
              -60 s
            </Button>
            <Button variant="outline" disabled={busy || ended} onClick={() => run(() => api.adjustTimer(id, 60))}>
              +60 s
            </Button>
          </>
        ) : null}
        {skip ? (
          <Button variant="secondary" disabled={busy || ended} onClick={() => run(() => api.advancePhase(id, state.phase))}>
            {skip}
          </Button>
        ) : null}
        {confirmEnd ? (
          <>
            <Button
              variant="destructive"
              disabled={busy || ended}
              onClick={() => {
                setConfirmEnd(false);
                void run(() => api.endSession(id));
              }}
            >
              Yes, end it
            </Button>
            <Button variant="ghost" onClick={() => setConfirmEnd(false)}>
              Keep going
            </Button>
          </>
        ) : (
          <Button variant="ghost" disabled={busy || ended} onClick={() => setConfirmEnd(true)}>
            End session
          </Button>
        )}
      </div>
      {error ? (
        <p role="alert" className="text-base font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
