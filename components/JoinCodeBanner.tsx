"use client";

import { useSyncExternalStore } from "react";

const noopSubscribe = () => () => {};
const clientOrigin = () => window.location.origin;
const serverOrigin = () => "";

/** The big join code with the /join URL written out as plain text, for people who type it. */
export function JoinCodeBanner({ code }: { code: string }) {
  const origin = useSyncExternalStore(noopSubscribe, clientOrigin, serverOrigin);
  const host = origin.replace(/^https?:\/\//, "");

  return (
    <div className="flex flex-col items-center gap-3 rounded-3xl border-2 border-primary bg-card px-8 py-8 text-center">
      <p className="text-3xl font-medium text-muted-foreground">
        Go to <span className="font-bold text-foreground">{host ? `${host}/join` : "/join"}</span> and enter
      </p>
      <p
        aria-label={`Join code ${code.split("").join(" ")}`}
        className="font-mono text-9xl font-black tracking-[0.25em] pl-[0.25em] text-foreground"
      >
        {code}
      </p>
    </div>
  );
}
