"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/backend";
import type { AuthUser } from "@/lib/types";
import { Button } from "./ui/button";

/** "Signed in as ..." with a sign-out button, or nothing for a signed-out visitor. */
export function AuthStatus() {
  const [user, setUser] = useState<AuthUser | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getCurrentUser()
      .then((u) => {
        if (!cancelled) setUser(u);
      })
      .catch(() => {
        // Not being able to check just hides the line.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!user) return null;

  return (
    <p className="flex flex-wrap items-center justify-center gap-2 text-sm text-muted-foreground">
      <span>
        Signed in as <span className="font-medium text-foreground">{user.email}</span>
      </span>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          api
            .signOut()
            .then(() => setUser(null))
            .catch(() => {
              // A failed sign-out leaves the line in place, so the visitor can try again.
            });
        }}
      >
        Sign out
      </Button>
    </p>
  );
}
