"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api } from "@/lib/backend";
import { friendlyError, joinErrorMessage } from "@/lib/errors";
import { CODE_RE, USERNAME_RE, normalizeCode } from "@/lib/validate";
import { useRequireUser } from "@/lib/hooks/useRequireUser";
import { Button } from "./ui/button";
import { Hint, Input, Label } from "./ui/field";
import { Alert } from "./ui/feedback";
import { PageShell } from "./PageShell";
import { LoadingScreen } from "./LoadingScreen";

/** /join: code (prefilled from ?code=) and a username. Signed-out visitors are sent to /login first. */
export function JoinForm() {
  const router = useRouter();
  const params = useSearchParams();
  const auth = useRequireUser();
  const [code, setCode] = useState(() => normalizeCode(params.get("code") ?? "").slice(0, 6));
  const [username, setUsername] = useState("");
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
    const cleanCode = normalizeCode(code);
    const cleanName = username.trim();
    if (!CODE_RE.test(cleanCode)) {
      setError("The code has 6 letters and numbers.");
      return;
    }
    if (!USERNAME_RE.test(cleanName)) {
      setError("Pick a name with 2 to 24 letters, numbers or spaces.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await api.joinSession(cleanCode, cleanName);
      if (result.ok) {
        router.push(`/s/${result.session_id}`);
        return;
      }
      setError(joinErrorMessage(result.error));
    } catch (e) {
      setError(friendlyError(e));
    }
    setBusy(false);
  }

  return (
    <PageShell>
      <div className="flex flex-col gap-6">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Join a session</h1>
          <p className="mt-2 text-muted-foreground">Type the code from the big screen.</p>
        </div>
        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          <div>
            <Label htmlFor="code">Session code</Label>
            <Input
              id="code"
              value={code}
              onChange={(e) => setCode(normalizeCode(e.target.value).slice(0, 6))}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              inputMode="text"
              maxLength={6}
              disabled={busy}
              className="h-16 text-center font-mono text-3xl font-bold tracking-[0.3em] uppercase"
             
              required
            />
          </div>
          <div>
            <Label htmlFor="username">Your name</Label>
            <Input
              id="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="nickname"
              maxLength={24}
              disabled={busy}
              required
            />
            <Hint>Everyone in the session sees this name.</Hint>
          </div>
          {error ? <Alert>{error}</Alert> : null}
          <Button type="submit" size="lg" disabled={busy}>
            {busy ? "Joining..." : "Join"}
          </Button>
        </form>
      </div>
    </PageShell>
  );
}
