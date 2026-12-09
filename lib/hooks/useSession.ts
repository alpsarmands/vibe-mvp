"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/backend";
import { toApiError } from "@/lib/errors";
import type { ApiError } from "@/lib/errors";
import { betterSample, offsetSample, type OffsetSample } from "@/lib/time";
import type { AuthUser, ChannelStatus, SessionEvent, SessionState } from "@/lib/types";

const POLL_MS = 5000;
// Participants advance a finished phase themselves, but only after the host screen had its chance (spec section 3).
const FALLBACK_BASE_MS = 2000;
const FALLBACK_JITTER_MS = 2000;
const ADVANCE_RETRY_MS = 2000;
const ADVANCE_MAX_TRIES = 5;

export interface UseSession {
  state: SessionState | null;
  /** The last failed refetch, or null. With `state` set this is only a "reconnecting" hint. */
  error: ApiError | null;
  user: AuthUser | null;
  /** serverNow - clientNow in ms (lowest round trip sample). */
  offsetMs: number;
  /** User ids present on the channel. */
  online: ReadonlySet<string>;
  channelStatus: ChannelStatus;
  /** Latest `idea_count` broadcast, until the next refetch replaces it. */
  ideaCount: number;
  participantCount: number;
  /** Bumps on every hint, SUBSCRIBED, tab focus and poll: lists refetch when it changes. */
  tick: number;
  refetch: () => Promise<void>;
  /** Use the state returned by a host RPC (pause, adjust, advance, end). */
  applyState: (next: SessionState) => void;
  /** Listen to raw broadcasts, for example to patch vote totals. Returns an unsubscribe function. */
  subscribe: (listener: (event: SessionEvent) => void) => () => void;
}

/**
 * State, clock offset, private channel with presence, refetch on every hint / SUBSCRIBED /
 * tab focus, 5 s poll as a safety net, and auto-advance when the timer ends (spec 2.5 and 3).
 * Every broadcast is only a hint: the scene always comes from get_session_state.
 */
export function useSession(sessionId: string): UseSession {
  const [state, setState] = useState<SessionState | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [offsetMs, setOffsetMs] = useState(0);
  const [online, setOnline] = useState<ReadonlySet<string>>(() => new Set());
  const [channelStatus, setChannelStatus] = useState<ChannelStatus>("connecting");
  const [liveIdeaCount, setLiveIdeaCount] = useState<number | null>(null);
  const [liveParticipantCount, setLiveParticipantCount] = useState<number | null>(null);
  const [tick, setTick] = useState(0);

  const sampleRef = useRef<OffsetSample | null>(null);
  const requestSeq = useRef(0);
  const appliedSeq = useRef(0);
  const listeners = useRef(new Set<(event: SessionEvent) => void>());

  const bump = useCallback(() => setTick((n) => n + 1), []);

  const refetch = useCallback(async () => {
    const seq = ++requestSeq.current;
    const t0 = Date.now();
    try {
      const next = await api.getSessionState(sessionId);
      const t1 = Date.now();
      // An older answer that arrives late must not overwrite a newer one.
      if (seq < appliedSeq.current) return;
      appliedSeq.current = seq;
      sampleRef.current = betterSample(sampleRef.current, offsetSample(next.server_now, t0, t1));
      setOffsetMs(sampleRef.current.offsetMs);
      setState(next);
      setLiveIdeaCount(null);
      setLiveParticipantCount(null);
      setError(null);
    } catch (e) {
      if (seq >= appliedSeq.current) setError(toApiError(e));
    }
  }, [sessionId]);

  const applyState = useCallback(
    (next: SessionState) => {
      appliedSeq.current = ++requestSeq.current;
      setState(next);
      setLiveIdeaCount(null);
      setError(null);
      bump();
    },
    [bump],
  );

  const subscribe = useCallback((listener: (event: SessionEvent) => void) => {
    listeners.current.add(listener);
    return () => {
      listeners.current.delete(listener);
    };
  }, []);

  // First load, plus the signed-in user (the presence key).
  useEffect(() => {
    let cancelled = false;
    void refetch();
    api
      .getCurrentUser()
      .then((u) => {
        if (!cancelled) setUser(u);
      })
      .catch(() => {
        // The state call reports auth problems; presence just stays off.
      });
    return () => {
      cancelled = true;
    };
  }, [refetch]);

  // Poll every 5 s, and refetch when the tab comes back.
  useEffect(() => {
    const poll = () => {
      void refetch();
      bump();
    };
    const interval = setInterval(poll, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") poll();
    };
    window.addEventListener("focus", poll);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", poll);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refetch, bump]);

  // Private channel with presence. Opens once we know we are a member.
  const isMember = state !== null;
  const userId = user?.id ?? null;
  useEffect(() => {
    if (!isMember || !userId) return;
    let cancelled = false;
    let close: (() => void) | null = null;

    void (async () => {
      let username = "Host";
      try {
        const rows = await api.listParticipants(sessionId);
        username = rows.find((p) => p.user_id === userId)?.username ?? "Host";
      } catch {
        // The name is only informational; the lobby list comes from the table.
      }
      if (cancelled) return;
      close = api.openSessionChannel(
        sessionId,
        { userId, username },
        {
          onEvent: (event) => {
            listeners.current.forEach((fn) => fn(event));
            if (event.type === "state") {
              void refetch();
              bump();
            } else if (event.type === "idea_count") {
              setLiveIdeaCount(event.count);
            } else if (event.type === "participants") {
              setLiveParticipantCount(event.count);
              bump();
            }
          },
          onPresence: (ids) => setOnline(new Set(ids)),
          onStatus: (status) => {
            setChannelStatus(status);
            if (status === "live") {
              void refetch();
              bump();
            }
          },
        },
      );
    })();

    return () => {
      cancelled = true;
      close?.();
    };
  }, [isMember, userId, sessionId, refetch, bump]);

  // Auto-advance: the host screen at 0, participants 2 s plus 0 to 2 s later as a fallback.
  const phase = state?.phase ?? null;
  const endsAt = state?.phase_ends_at ?? null;
  const paused = state?.paused_remaining_ms ?? null;
  const ended = state?.ended_at ?? null;
  const isHost = state?.is_host ?? false;
  useEffect(() => {
    if (!phase || !endsAt || paused !== null || ended || phase === "lobby" || phase === "results") return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let tries = 0;

    const attempt = async () => {
      if (cancelled) return;
      tries += 1;
      try {
        const next = await api.advancePhase(sessionId, phase);
        if (!cancelled) applyState(next);
      } catch {
        // Not allowed yet, or another client already moved on: the refetch shows which.
        if (!cancelled) void refetch();
      }
      // If the phase did not change this effect is still alive: try again shortly.
      if (!cancelled && tries < ADVANCE_MAX_TRIES) timer = setTimeout(attempt, ADVANCE_RETRY_MS);
    };

    const offset = sampleRef.current?.offsetMs ?? 0;
    const untilEnd = Math.max(0, Date.parse(endsAt) - (Date.now() + offset));
    const fallback = isHost ? 0 : FALLBACK_BASE_MS + Math.random() * FALLBACK_JITTER_MS;
    timer = setTimeout(attempt, untilEnd + fallback);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [phase, endsAt, paused, ended, isHost, sessionId, refetch, applyState]);

  return useMemo(
    () => ({
      state,
      error,
      user,
      offsetMs,
      online,
      channelStatus,
      ideaCount: liveIdeaCount ?? state?.idea_count ?? 0,
      participantCount: liveParticipantCount ?? state?.participant_count ?? 0,
      tick,
      refetch,
      applyState,
      subscribe,
    }),
    [state, error, user, offsetMs, online, channelStatus, liveIdeaCount, liveParticipantCount, tick, refetch, applyState, subscribe],
  );
}
