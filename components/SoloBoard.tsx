"use client";

import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { api } from "@/lib/backend";
import { friendlyError } from "@/lib/errors";
import type { MyIdea } from "@/lib/types";
import { Button } from "./ui/button";
import { Textarea } from "./ui/field";
import { IDEA_MAX } from "./IdeaInput";

/** Your own notes (nobody else sees them in the solo phase): edit in place, delete with one tap. */
export function SoloBoard({
  ideas,
  disabled,
  onChange,
  onRemove,
}: {
  ideas: MyIdea[];
  disabled?: boolean;
  onChange: (idea: MyIdea) => void;
  onRemove: (id: string) => void;
}) {
  if (ideas.length === 0) {
    return (
      <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-base text-muted-foreground">
        Your ideas show up here. Only you can see them until the merge.
      </p>
    );
  }
  return (
    <ul className="flex flex-col gap-3" aria-label="Your ideas">
      <AnimatePresence initial={false}>
        {ideas.map((idea) => (
          <motion.li
            key={idea.id}
            layout
            initial={{ opacity: 0, scale: 0.9, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.85 }}
            transition={{ type: "spring", stiffness: 400, damping: 32 }}
          >
            <SoloNote idea={idea} disabled={disabled} onChange={onChange} onRemove={onRemove} />
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  );
}

function SoloNote({
  idea,
  disabled,
  onChange,
  onRemove,
}: {
  idea: MyIdea;
  disabled?: boolean;
  onChange: (idea: MyIdea) => void;
  onRemove: (id: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(idea.body);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const body = draft.trim();
    if (body.length === 0 || body.length > IDEA_MAX) return;
    if (body === idea.body) {
      setEditing(false);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.updateIdea(idea.id, body);
      onChange({ ...idea, body, updated_at: new Date().toISOString() });
      api.embedIdea(idea.id).catch(() => {});
      setEditing(false);
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await api.deleteIdea(idea.id);
      onRemove(idea.id);
    } catch (e) {
      setError(friendlyError(e));
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl border border-amber-300 bg-amber-200 p-4 text-zinc-950 shadow-sm">
      {editing ? (
        <div className="flex flex-col gap-2">
          <label htmlFor={`edit-${idea.id}`} className="sr-only">
            Edit idea
          </label>
          <Textarea
            id={`edit-${idea.id}`}
            value={draft}
            onChange={(e) => setDraft(e.target.value.slice(0, IDEA_MAX))}
            rows={3}
            maxLength={IDEA_MAX}
            disabled={busy}
            autoFocus
            className="bg-white"
          />
          <div className="flex gap-2">
            <Button size="sm" onClick={() => void save()} disabled={busy || draft.trim().length === 0}>
              Save
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setDraft(idea.body);
                setEditing(false);
                setError(null);
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <>
          <p className="whitespace-pre-wrap break-words text-lg leading-snug">{idea.body}</p>
          {!disabled ? (
            <div className="mt-3 flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setDraft(idea.body);
                  setEditing(true);
                }}
              >
                Edit
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void remove()}>
                Delete
              </Button>
            </div>
          ) : null}
        </>
      )}
      {error ? (
        <p role="alert" className="mt-2 text-sm font-medium text-red-800">
          {error}
        </p>
      ) : null}
    </div>
  );
}
