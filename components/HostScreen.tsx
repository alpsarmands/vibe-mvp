"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSession } from "@/lib/hooks/useSession";
import { useBoard } from "@/lib/hooks/useBoard";
import { useRequireUser } from "@/lib/hooks/useRequireUser";
import { errorCode, friendlyError } from "@/lib/errors";
import type { SessionState } from "@/lib/types";
import { Button, buttonClass } from "./ui/button";
import { Badge } from "./ui/card";
import { CenterMessage } from "./ui/feedback";
import { LoadingScreen } from "./LoadingScreen";
import { ConnectionBanner } from "./ConnectionBanner";
import { GroupSheet } from "./GroupSheet";
import { HostControls } from "./HostControls";
import { HostLobby } from "./HostLobby";
import { MergingTransition } from "./MergingTransition";
import { Results } from "./Results";
import { SceneSwitch } from "./SceneSwitch";
import { SoloHost } from "./SoloHost";
import { TeamHost } from "./TeamHost";
import { Timer } from "./Timer";

const PHASE_LABEL: Record<SessionState["phase"], string> = {
  lobby: "Lobby",
  solo: "Solo ideas",
  merging: "Merging",
  team: "Team board and voting",
  results: "Results",
};

/** /host/[id]: the projector screen. Needs a signed-in user, then loads the session. */
export function HostScreen({ sessionId }: { sessionId: string }) {
  const auth = useRequireUser();
  if (auth.status === "loading") return <LoadingScreen label="Opening your session..." />;
  if (auth.status === "error") {
    return (
      <CenterMessage title="Could not check your sign-in" action={<Button onClick={() => window.location.reload()}>Reload</Button>}>
        {friendlyError(auth.error)}
      </CenterMessage>
    );
  }
  return <HostSession sessionId={sessionId} />;
}

function HostSession({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const session = useSession(sessionId);
  const { state, error } = session;

  const notHost = state !== null && !state.is_host;
  useEffect(() => {
    if (notHost) router.replace(`/s/${sessionId}`);
  }, [notHost, router, sessionId]);

  if (!state) {
    if (!error) return <LoadingScreen label="Opening your session..." />;
    const code = errorCode(error);
    const gone = code === "not_member" || code === "not_found";
    return (
      <CenterMessage
        title={gone ? "Session not found" : "Could not open the session"}
        action={
          gone ? (
            <Link href="/host/new" className={buttonClass("default", "lg")}>
              Host a new session
            </Link>
          ) : (
            <Button size="lg" onClick={() => void session.refetch()}>
              Try again
            </Button>
          )
        }
      >
        {gone ? "It may have been deleted, or it belongs to another account." : friendlyError(error)}
      </CenterMessage>
    );
  }
  if (notHost) return <LoadingScreen label="Taking you to the session..." />;

  return <HostScene state={state} session={session} />;
}

function HostScene({ state, session }: { state: SessionState; session: ReturnType<typeof useSession> }) {
  const board = useBoard(state.id, session, state);
  const [openId, setOpenId] = useState<string | null>(null);
  const close = useCallback(() => setOpenId(null), []);
  const open = board.groups.find((g) => g.id === openId) ?? null;

  const ended = state.ended_at !== null;
  const timed = state.phase === "solo" || state.phase === "merging" || state.phase === "team";
  const sceneKey = ended && state.phase !== "results" ? "ended" : state.phase;

  return (
    <div className="flex h-dvh min-h-[40rem] flex-col overflow-hidden bg-background">
      <ConnectionBanner status={session.channelStatus} error={session.error} />
      <header className="flex items-center justify-between gap-6 border-b border-border px-10 py-4">
        <div className="min-w-0">
          <h1 className="truncate text-3xl font-bold">{state.title}</h1>
          <div className="mt-1 flex items-center gap-3">
            <Badge tone="dark" className="text-lg">
              {PHASE_LABEL[state.phase]}
            </Badge>
            {state.phase !== "lobby" ? (
              <span className="text-xl text-muted-foreground">
                Code <span className="font-mono font-bold text-foreground">{state.join_code}</span>
              </span>
            ) : null}
            {ended ? <Badge tone="neutral" className="text-lg">Ended</Badge> : null}
          </div>
        </div>
        {timed && !ended ? <Timer fields={state} offsetMs={session.offsetMs} size="host" /> : null}
      </header>

      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <SceneSwitch sceneKey={sceneKey}>
          {sceneKey === "ended" ? (
            <CenterMessage title="This session has ended" className="flex-1">
              Thanks for brainstorming. You can host a new one any time.
            </CenterMessage>
          ) : state.phase === "lobby" ? (
            <HostLobby state={state} session={session} />
          ) : state.phase === "solo" ? (
            <SoloHost state={state} session={session} />
          ) : state.phase === "merging" ? (
            <MergingTransition count={state.idea_count} size="host" />
          ) : state.phase === "team" ? (
            <TeamHost state={state} board={board} />
          ) : board.loading && board.groups.length === 0 ? (
            <LoadingScreen label="Counting the votes..." />
          ) : board.error && board.groups.length === 0 ? (
            <CenterMessage title="Could not load the results" action={<Button onClick={board.reload}>Try again</Button>}>
              {friendlyError(board.error)}
            </CenterMessage>
          ) : (
            <Results groups={board.groups} size="host" onOpen={(g) => setOpenId(g.id)} />
          )}
        </SceneSwitch>
      </main>

      <footer className="border-t border-border bg-muted/50 px-10 py-3">
        <HostControls state={state} onState={session.applyState} />
      </footer>

      <GroupSheet group={open} ideas={board.ideas} loading={board.loading} variant="host" onClose={close} />
    </div>
  );
}
