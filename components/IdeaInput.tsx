"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { api } from "@/lib/backend";
import { friendlyError } from "@/lib/errors";
import type { MyIdea } from "@/lib/types";
import { cn } from "@/lib/cn";
import { Button } from "./ui/button";
import { Textarea } from "./ui/field";

export const IDEA_MAX = 280;

/** One box, Enter adds the idea (Shift+Enter makes a new line), with a 280 character counter. */
export function IdeaInput({
  sessionId,
  disabled,
  onAdded,
}: {
  sessionId: string;
  disabled?: boolean;
  onAdded: (idea: MyIdea) => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  const body = text.trim();
  const left = IDEA_MAX - text.length;

  async function submit() {
    if (busy || disabled || body.length === 0 || body.length > IDEA_MAX) return;
    setBusy(true);
    setError(null);
    try {
      const id = await api.addIdea(sessionId, body);
      const now = new Date().toISOString();
      onAdded({ id, body, created_at: now, updated_at: now });
      setText("");
      // Fire and forget (spec 4): an idea without an embedding just becomes its own group.
      api.embedIdea(id).catch(() => {});
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
      box.current?.focus();
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor="idea" className="sr-only">
        Your idea
      </label>
      <Textarea
        id="idea"
        ref={box}
        value={text}
        onChange={(e) => setText(e.target.value.slice(0, IDEA_MAX))}
        onKeyDown={onKeyDown}
        placeholder="Type an idea and press Enter"
        rows={3}
        maxLength={IDEA_MAX}
        disabled={disabled}
      />
      <div className="flex items-center justify-between gap-3">
        <span className={cn("text-sm tabular-nums", left <= 20 ? "font-semibold text-destructive" : "text-muted-foreground")}>
          {text.length}/{IDEA_MAX}
        </span>
        <Button onClick={() => void submit()} disabled={disabled || busy || body.length === 0}>
          {busy ? "Adding..." : "Add idea"}
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-base font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
