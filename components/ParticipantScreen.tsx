"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/backend";
import { useSession, type UseSession } from "@/lib/hooks/useSession";
import { useBoard } from "@/lib/hooks/useBoard";
import { useVoting } from "@/lib/hooks/useVoting";
import { useLiveQuery } from "@/lib/hooks/useLiveQuery";
import { useRequireUser } from "@/lib/hooks/useRequireUser";
import { errorCode, friendlyError } from "@/lib/errors";
import type { SessionState } from "@/lib/types";
import { Button, buttonClass } from "./ui/button";
import { CenterMessage } from "./ui/feedback";
import { LoadingScreen } from "./LoadingScreen";
import { ConnectionBanner } from "./ConnectionBanner";
import { GroupSheet } from "./GroupSheet";
import { MergingTransition } from "./MergingTransition";
import { Results } from "./Results";
import { SceneSwitch } from "./SceneSwitch";
import { SoloParticipant } from "./SoloParticipant";
import { TeamParticipant } from "./TeamParticipant";
import { Timer } from "./Timer";
import { VotesLeft } from "./VoteDots";
import { WaitingRoom } from "./WaitingRoom";

const PHASE_LABEL: Record<SessionState["phase"], string> = {
  lobby: "Waiting to start",
  solo: "Write your ideas",
  merging: "Merging",
  team: "Vote",
  results: "Results",
};

/** /s/[id]: the phone screen. Needs a signed-in user, then loads the session. */
export function ParticipantScreen({ sessionId }: { sessionId: string }) {
  const auth = useRequireUser();
  if (auth.status === "loading") return <LoadingScreen />;
  if (auth.status === "error") {
    return (
      <CenterMessage title="Could not check your sign-in" action={<Button onClick={() => window.location.reload()}>Reload</Button>}>
        {friendlyError(auth.error)}
      </CenterMessage>
    );
  }
  return <ParticipantSession sessionId={sessionId} />;
}

function ParticipantSession({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const session = useSession(sessionId);
  const { state, error } = session;

  // Not a member: go and join. The host belongs on the projector page.
  const code = error ? errorCode(error) : null;
  const notMember = !state && (code === "not_member" || code === "not_found");
  const isHost = state?.is_host ?? false;
  useEffect(() => {
    if (notMember) router.replace("/join");
    else if (isHost) router.replace(`/host/${sessionId}`);
  }, [notMember, isHost, router, sessionId]);

  if (!state) {
    if (!error || notMember) return <LoadingScreen label={notMember ? "Taking you to the join page..." : "Loading..."} />;
    return (
      <CenterMessage title="Could not open the session" action={<Button size="lg" onClick={() => void session.refetch()}>Try again</Button>}>
        {friendlyError(error)}
      </CenterMessage>
    );
  }
  if (isHost) return <LoadingScreen label="Taking you to the host screen..." />;

  return <ParticipantScene state={state} session={session} />;
}

function ParticipantScene({ state, session }: { state: SessionState; session: UseSession }) {
  const board = useBoard(state.id, session, state);
  const voting = useVoting(state, board);
  const [openId, setOpenId] = useState<string | null>(null);
  const close = useCallback(() => setOpenId(null), []);
  const open = board.groups.find((g) => g.id === openId) ?? null;

  const ended = state.ended_at !== null;
  const timed = state.phase === "solo" || state.phase === "merging" || state.phase === "team";
  const sceneKey = ended && state.phase !== "results" ? "ended" : state.phase;

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col">
      <header className="sticky top-0 z-20 border-b border-border bg-background/95 px-4 py-3 backdrop-blur">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="truncate text-lg font-bold">{state.title}</h1>
            <p className="text-sm text-muted-foreground">{ended ? "Session ended" : PHASE_LABEL[state.phase]}</p>
          </div>
          {timed && !ended ? <Timer fields={state} offsetMs={session.offsetMs} size="phone" /> : null}
        </div>
        {state.phase === "team" && !ended ? <VotesLeft left={voting.votesLeft} total={state.votes_per_user} className="mt-2" /> : null}
      </header>
      <ConnectionBanner status={session.channelStatus} error={session.error} />

      <main className="flex flex-1 flex-col px-0 py-4">
        <SceneSwitch sceneKey={sceneKey}>
          {sceneKey === "ended" ? (
            <CenterMessage title="This session has ended">
              Thanks for taking part.
            </CenterMessage>
          ) : state.phase === "lobby" ? (
            <div className="px-4">
              <WaitingRoom state={state} session={session} />
            </div>
          ) : state.phase === "solo" ? (
            <div className="px-4">
              <SoloParticipant state={state} session={session} />
            </div>
          ) : state.phase === "merging" ? (
            <MergingOwn state={state} tick={session.tick} />
          ) : state.phase === "team" ? (
            <TeamParticipant state={state} board={board} voting={voting} />
          ) : board.loading && board.groups.length === 0 ? (
            <LoadingScreen label="Counting the votes..." />
          ) : board.error && board.groups.length === 0 ? (
            <CenterMessage title="Could not load the results" action={<Button onClick={board.reload}>Try again</Button>}>
              {friendlyError(board.error)}
            </CenterMessage>
          ) : (
            <Results groups={board.groups} size="phone" onOpen={(g) => setOpenId(g.id)} />
          )}
        </SceneSwitch>
      </main>

      {ended || state.phase === "results" ? (
        <footer className="px-4 pb-8">
          <Link href="/" className={buttonClass("outline", "lg", "w-full")}>
            Back to start
          </Link>
        </footer>
      ) : null}

      <GroupSheet group={open} ideas={board.ideas} loading={board.loading} variant="phone" onClose={close} />
    </div>
  );
}

/** Merging on a phone: your own notes fly into the middle. */
function MergingOwn({ state, tick }: { state: SessionState; tick: number }) {
  const fetchMine = useCallback(() => api.listMyIdeas(state.id), [state.id]);
  const { data } = useLiveQuery(fetchMine, tick);
  return <MergingTransition texts={(data ?? []).map((i) => i.body)} count={state.idea_count} size="phone" />;
}
