"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { api } from "@/lib/backend";
import { friendlyError } from "@/lib/errors";
import { EMAIL_RE, MIN_PASSWORD, safeNext } from "@/lib/validate";
import { cn } from "@/lib/cn";
import { Button } from "./ui/button";
import { Input, Label, Hint } from "./ui/field";
import { Alert } from "./ui/feedback";
import { PageShell } from "./PageShell";

type Mode = "signin" | "signup";

/** Sign up and sign in with a typed email and password (decision D6). Returns to where the visitor came from. */
export function LoginForm() {
  const router = useRouter();
  const next = safeNext(useSearchParams().get("next"));
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Already signed in: nothing to do here.
  useEffect(() => {
    let cancelled = false;
    api
      .getCurrentUser()
      .then((user) => {
        if (user && !cancelled) router.replace(next);
      })
      .catch(() => {
        // The form still works if the check fails.
      });
    return () => {
      cancelled = true;
    };
  }, [router, next]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const cleanEmail = email.trim();
    if (!EMAIL_RE.test(cleanEmail)) {
      setError("That email address does not look right.");
      return;
    }
    if (password.length < MIN_PASSWORD) {
      setError(`Use a password with at least ${MIN_PASSWORD} characters.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (mode === "signup") await api.signUp(cleanEmail, password);
      else await api.signIn(cleanEmail, password);
      router.replace(next);
    } catch (e) {
      setError(friendlyError(e));
      setBusy(false);
    }
  }

  return (
    <PageShell>
      <div className="flex flex-col gap-6">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{mode === "signin" ? "Sign in" : "Create your account"}</h1>
          <p className="mt-2 text-muted-foreground">One account for hosting and joining sessions.</p>
        </div>

        <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1" role="group" aria-label="Sign in or sign up">
          {(["signin", "signup"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => {
                setMode(m);
                setError(null);
              }}
              className={cn(
                "h-10 rounded-lg text-sm font-semibold transition-colors",
                mode === m ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {m === "signin" ? "Sign in" : "Sign up"}
            </button>
          ))}
        </div>

        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          <div>
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              inputMode="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={busy}
              required
            />
          </div>
          <div>
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              autoComplete={mode === "signin" ? "current-password" : "new-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={busy}
              minLength={MIN_PASSWORD}
              required
            />
            {mode === "signup" ? <Hint>At least {MIN_PASSWORD} characters.</Hint> : null}
          </div>
          {error ? <Alert>{error}</Alert> : null}
          <Button type="submit" size="lg" disabled={busy}>
            {busy ? "One moment..." : mode === "signin" ? "Sign in" : "Create account"}
          </Button>
        </form>
      </div>
    </PageShell>
  );
}
