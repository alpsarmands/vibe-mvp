"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api } from "@/lib/backend";
import { friendlyError } from "@/lib/errors";
import { LIMITS } from "@/lib/validate";
import { useRequireUser } from "@/lib/hooks/useRequireUser";
import { Button } from "./ui/button";
import { Hint, Input, Label, Textarea, Toggle } from "./ui/field";
import { Alert } from "./ui/feedback";
import { PageShell } from "./PageShell";
import { LoadingScreen } from "./LoadingScreen";

function toInt(raw: string): number {
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : Number.NaN;
}

/** /host/new: title, prompt, solo and team seconds, votes per user, anonymous toggle. */
export function NewSessionForm() {
  const router = useRouter();
  const auth = useRequireUser();
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [soloSeconds, setSoloSeconds] = useState("180");
  const [teamSeconds, setTeamSeconds] = useState("300");
  const [votes, setVotes] = useState("3");
  const [anonymous, setAnonymous] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (auth.status === "loading") return <LoadingScreen />;
  if (auth.status === "error") {
    return (
      <PageShell>
        <Alert>{friendlyError(auth.error)}</Alert>
      </PageShell>
    );
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const solo = toInt(soloSeconds);
    const team = toInt(teamSeconds);
    const votesPerUser = toInt(votes);
    if (title.trim().length === 0 || title.trim().length > LIMITS.title) {
      setError(`Give the session a title of up to ${LIMITS.title} characters.`);
      return;
    }
    if (prompt.trim().length === 0 || prompt.trim().length > LIMITS.prompt) {
      setError(`Write the question for the team, up to ${LIMITS.prompt} characters.`);
      return;
    }
    for (const [label, value] of [
      ["Solo time", solo],
      ["Team time", team],
    ] as const) {
      if (!(value >= LIMITS.secondsMin && value <= LIMITS.secondsMax)) {
        setError(`${label} must be between ${LIMITS.secondsMin} and ${LIMITS.secondsMax} seconds.`);
        return;
      }
    }
    if (!(votesPerUser >= LIMITS.votesMin && votesPerUser <= LIMITS.votesMax)) {
      setError(`Votes per person must be between ${LIMITS.votesMin} and ${LIMITS.votesMax}.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await api.createSession({
        title: title.trim(),
        prompt: prompt.trim(),
        solo_seconds: solo,
        team_seconds: team,
        votes_per_user: votesPerUser,
        anonymous,
      });
      router.push(`/host/${created.session_id}`);
    } catch (e) {
      setError(friendlyError(e));
      setBusy(false);
    }
  }

  return (
    <PageShell width="max-w-xl">
      <div className="flex flex-col gap-6">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Host a session</h1>
          <p className="mt-2 text-muted-foreground">You get a code to put on the big screen. Others join with it.</p>
        </div>
        <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
          <div>
            <Label htmlFor="title">Title</Label>
            <Input
              id="title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={LIMITS.title}
              disabled={busy}
              placeholder="Team offsite ideas"
              required
            />
          </div>
          <div>
            <Label htmlFor="prompt">Question for the team</Label>
            <Textarea
              id="prompt"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              maxLength={LIMITS.prompt}
              disabled={busy}
              placeholder="How could we make our Monday meeting better?"
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="solo">Solo time (seconds)</Label>
              <Input
                id="solo"
                type="number"
                inputMode="numeric"
                min={LIMITS.secondsMin}
                max={LIMITS.secondsMax}
                value={soloSeconds}
                onChange={(e) => setSoloSeconds(e.target.value)}
                disabled={busy}
              />
            </div>
            <div>
              <Label htmlFor="team">Team time (seconds)</Label>
              <Input
                id="team"
                type="number"
                inputMode="numeric"
                min={LIMITS.secondsMin}
                max={LIMITS.secondsMax}
                value={teamSeconds}
                onChange={(e) => setTeamSeconds(e.target.value)}
                disabled={busy}
              />
            </div>
          </div>
          <div>
            <Label htmlFor="votes">Votes per person</Label>
            <Input
              id="votes"
              type="number"
              inputMode="numeric"
              min={LIMITS.votesMin}
              max={LIMITS.votesMax}
              value={votes}
              onChange={(e) => setVotes(e.target.value)}
              disabled={busy}
              className="max-w-32"
            />
            <Hint>Each person can put these dots on the ideas they like.</Hint>
          </div>
          <Toggle
            id="anonymous"
            checked={anonymous}
            onChange={setAnonymous}
            label="Anonymous ideas"
            description="Hide who wrote each idea on the team board."
          />
          {error ? <Alert>{error}</Alert> : null}
          <Button type="submit" size="lg" disabled={busy}>
            {busy ? "Creating..." : "Create session"}
          </Button>
        </form>
      </div>
    </PageShell>
  );
}
