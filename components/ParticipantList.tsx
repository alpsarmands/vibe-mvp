"use client";

import { useCallback } from "react";
import { api } from "@/lib/backend";
import { useLiveQuery } from "@/lib/hooks/useLiveQuery";
import { friendlyError } from "@/lib/errors";
import { cn } from "@/lib/cn";
import { Button } from "./ui/button";
import { Spinner } from "./ui/feedback";

/** Who has joined, with a green dot when their phone is connected to the channel. */
export function ParticipantList({
  sessionId,
  tick,
  online,
  size,
}: {
  sessionId: string;
  tick: number;
  online: ReadonlySet<string>;
  size: "host" | "phone";
}) {
  const fetchList = useCallback(() => api.listParticipants(sessionId), [sessionId]);
  const { data, error, loading, reload } = useLiveQuery(fetchList, tick);
  const big = size === "host";

  if (loading && !data) {
    return (
      <div className="flex items-center gap-3 text-muted-foreground">
        <Spinner />
        <span className={big ? "text-2xl" : "text-base"}>Loading people...</span>
      </div>
    );
  }
  if (error && !data) {
    return (
      <div role="alert" className="flex flex-col items-start gap-2">
        <p className={cn("text-destructive", big ? "text-2xl" : "text-base")}>{friendlyError(error)}</p>
        <Button variant="outline" size="sm" onClick={reload}>
          Try again
        </Button>
      </div>
    );
  }
  if (!data || data.length === 0) {
    return (
      <p className={cn("text-muted-foreground", big ? "text-3xl" : "text-base")}>
        Nobody has joined yet. Share the code.
      </p>
    );
  }

  return (
    <ul className="flex flex-wrap gap-3" aria-label="People in this session">
      {data.map((person) => {
        const isOnline = online.has(person.user_id);
        return (
          <li
            key={person.user_id}
            className={cn(
              "flex items-center gap-2.5 rounded-full border border-border bg-card font-medium",
              big ? "px-5 py-2.5 text-3xl" : "px-3.5 py-1.5 text-base",
            )}
          >
            <span
              aria-hidden
              className={cn("rounded-full", big ? "size-4" : "size-2.5", isOnline ? "bg-green-600" : "bg-zinc-300")}
            />
            <span className="sr-only">{isOnline ? "Online: " : "Offline: "}</span>
            {person.username}
          </li>
        );
      })}
    </ul>
  );
}
