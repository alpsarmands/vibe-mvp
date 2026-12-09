"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toApiError } from "@/lib/errors";
import type { ApiError } from "@/lib/errors";

export interface LiveQuery<T> {
  data: T | null;
  error: ApiError | null;
  /** True until the first answer (or error) arrives. */
  loading: boolean;
  reload: () => void;
  /** Local change (for example after a vote), replaced by the next fetch. */
  mutate: (update: (previous: T | null) => T | null) => void;
}

/**
 * Loads `fetcher` on mount and again whenever `tick` changes (a Realtime hint or the 5 s poll).
 * Pass a `useCallback` fetcher. Refetches are debounced so a burst of hints makes one call.
 */
export function useLiveQuery<T>(
  fetcher: () => Promise<T>,
  tick: number,
  enabled = true,
): LiveQuery<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);
  const firstLoad = useRef(true);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    // The first load goes out at once; later hints wait 200 ms so a burst becomes one call.
    const delay = firstLoad.current ? 0 : 200;
    firstLoad.current = false;
    const timer = setTimeout(
      () => {
        fetcher()
          .then((result) => {
            if (cancelled) return;
            setData(result);
            setError(null);
          })
          .catch((e: unknown) => {
            if (!cancelled) setError(toApiError(e));
          })
          .finally(() => {
            if (!cancelled) setLoading(false);
          });
      },
      delay,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [fetcher, tick, enabled, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const mutate = useCallback(
    (update: (previous: T | null) => T | null) => setData((previous) => update(previous)),
    [],
  );

  return { data, error, loading, reload, mutate };
}
