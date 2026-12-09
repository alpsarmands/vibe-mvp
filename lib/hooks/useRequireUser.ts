"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/backend";
import { toApiError } from "@/lib/errors";
import type { ApiError } from "@/lib/errors";
import type { AuthUser } from "@/lib/types";

export interface RequireUser {
  user: AuthUser | null;
  /** loading: checking. ready: signed in. error: could not check. (Signed out sends the visitor to /login.) */
  status: "loading" | "ready" | "error";
  error: ApiError | null;
}

/** Client-side guard (D6): signed-out visitors go to /login and come back afterwards. */
export function useRequireUser(): RequireUser {
  const router = useRouter();
  const [result, setResult] = useState<RequireUser>({ user: null, status: "loading", error: null });

  useEffect(() => {
    let cancelled = false;
    api
      .getCurrentUser()
      .then((user) => {
        if (cancelled) return;
        if (!user) {
          const here = window.location.pathname + window.location.search;
          router.replace(`/login?next=${encodeURIComponent(here)}`);
          return;
        }
        setResult({ user, status: "ready", error: null });
      })
      .catch((error: unknown) => {
        if (!cancelled) setResult({ user: null, status: "error", error: toApiError(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  return result;
}
