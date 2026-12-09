// The only file that talks to Supabase (spec sections 2.4, 2.5, 2.6, 5).
// One function per RPC, view, Edge Function call and auth action. The pages and
// hooks never import supabase-js directly. lib/api.mock.ts has identical exports.
import type { RealtimeChannel } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { ApiError, fromRpcMessage } from "./errors";
import type {
  AuthUser,
  ChannelHandlers,
  ChannelIdentity,
  CreatedSession,
  Group,
  JoinResult,
  MyIdea,
  NewSessionInput,
  Participant,
  Phase,
  SessionEvent,
  SessionState,
  StateEventPayload,
  VisibleIdea,
  VoteResult,
} from "./types";

type Client = ReturnType<typeof createClient>;

let cachedClient: Client | null = null;
function client(): Client {
  // createBrowserClient already returns a singleton in the browser; this keeps it that way on the server too.
  if (!cachedClient) cachedClient = createClient();
  return cachedClient;
}

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await client().rpc(fn, args);
  if (error) throw fromRpcMessage(error.message);
  return data as T;
}

// ---------------------------------------------------------------- auth (D6)

interface AuthErrorLike {
  message?: string;
  code?: string;
  status?: number;
  name?: string;
}

function fromAuthError(error: AuthErrorLike): ApiError {
  const code = error.code ?? "";
  const text = (error.message ?? "").toLowerCase();
  if (code === "invalid_credentials" || text.includes("invalid login")) {
    return new ApiError("invalid_credentials");
  }
  if (code === "user_already_exists" || text.includes("already registered")) {
    return new ApiError("user_exists");
  }
  if (code === "weak_password" || text.includes("password should be")) {
    return new ApiError("weak_password");
  }
  if (code === "email_address_invalid" || code === "validation_failed" || text.includes("invalid email")) {
    return new ApiError("invalid_email");
  }
  if (code === "email_not_confirmed") return new ApiError("email_not_confirmed");
  if (code.startsWith("over_") || error.status === 429) {
    return new ApiError("auth_rate_limited");
  }
  if (error.name === "AuthRetryableFetchError" || error.status === 0) {
    return new ApiError("network");
  }
  return fromRpcMessage(error.message);
}

function toAuthUser(user: { id: string; email?: string | null }): AuthUser {
  return { id: user.id, email: user.email ?? null };
}

export async function signUp(email: string, password: string): Promise<AuthUser> {
  const { data, error } = await client().auth.signUp({ email, password });
  if (error) throw fromAuthError(error);
  if (!data.user) throw new ApiError("unknown");
  // An empty identities list means the address is already registered.
  if (data.user.identities && data.user.identities.length === 0) {
    throw new ApiError("user_exists");
  }
  // No session means "Confirm email" is on in the Supabase dashboard (D6 asks for off).
  if (!data.session) throw new ApiError("confirm_email");
  return toAuthUser(data.user);
}

export async function signIn(email: string, password: string): Promise<AuthUser> {
  const { data, error } = await client().auth.signInWithPassword({ email, password });
  if (error) throw fromAuthError(error);
  return toAuthUser(data.user);
}

export async function signOut(): Promise<void> {
  const { error } = await client().auth.signOut();
  if (error) throw fromAuthError(error);
}

export async function getCurrentUser(): Promise<AuthUser | null> {
  const { data, error } = await client().auth.getUser();
  if (error) {
    // No session, or a token the server no longer accepts: signed out.
    if (error.name === "AuthSessionMissingError" || (error.status && error.status < 500 && error.status > 0)) {
      return null;
    }
    throw fromAuthError(error);
  }
  return data.user ? toAuthUser(data.user) : null;
}

// ---------------------------------------------------------------- RPCs (spec 2.4)

export function createSession(input: NewSessionInput): Promise<CreatedSession> {
  return rpc<CreatedSession>("create_session", {
    p_title: input.title,
    p_prompt: input.prompt,
    p_solo_seconds: input.solo_seconds,
    p_team_seconds: input.team_seconds,
    p_votes_per_user: input.votes_per_user,
    p_anonymous: input.anonymous,
  });
}

/** Returns, never throws, for the domain errors (invalid_code, username_taken, ...). */
export function joinSession(code: string, username: string): Promise<JoinResult> {
  return rpc<JoinResult>("join_session", { p_code: code, p_username: username });
}

export function getSessionState(sessionId: string): Promise<SessionState> {
  return rpc<SessionState>("get_session_state", { p_session_id: sessionId });
}

export function advancePhase(sessionId: string, from: Phase): Promise<SessionState> {
  return rpc<SessionState>("advance_phase", { p_session_id: sessionId, p_from: from });
}

export function pauseTimer(sessionId: string): Promise<SessionState> {
  return rpc<SessionState>("pause_timer", { p_session_id: sessionId });
}

export function resumeTimer(sessionId: string): Promise<SessionState> {
  return rpc<SessionState>("resume_timer", { p_session_id: sessionId });
}

export function adjustTimer(sessionId: string, deltaSeconds: number): Promise<SessionState> {
  return rpc<SessionState>("adjust_timer", {
    p_session_id: sessionId,
    p_delta_seconds: deltaSeconds,
  });
}

export function endSession(sessionId: string): Promise<SessionState> {
  return rpc<SessionState>("end_session", { p_session_id: sessionId });
}

/** Returns the new idea id. */
export function addIdea(sessionId: string, body: string): Promise<string> {
  return rpc<string>("add_idea", { p_session_id: sessionId, p_body: body });
}

export async function updateIdea(ideaId: string, body: string): Promise<void> {
  await rpc<null>("update_idea", { p_idea_id: ideaId, p_body: body });
}

export async function deleteIdea(ideaId: string): Promise<void> {
  await rpc<null>("delete_idea", { p_idea_id: ideaId });
}

export function castVote(groupId: string): Promise<VoteResult> {
  return rpc<VoteResult>("cast_vote", { p_group_id: groupId });
}

export function retractVote(groupId: string): Promise<VoteResult> {
  return rpc<VoteResult>("retract_vote", { p_group_id: groupId });
}

// ---------------------------------------------------------------- reads through RLS

export async function listParticipants(sessionId: string): Promise<Participant[]> {
  const { data, error } = await client()
    .from("session_participants")
    .select("user_id, username, joined_at")
    .eq("session_id", sessionId)
    .order("joined_at", { ascending: true });
  if (error) throw fromRpcMessage(error.message);
  return (data ?? []) as Participant[];
}

/** RLS returns only the caller's own ideas, in every phase. */
export async function listMyIdeas(sessionId: string): Promise<MyIdea[]> {
  const { data, error } = await client()
    .from("ideas")
    .select("id, body, created_at, updated_at")
    .eq("session_id", sessionId)
    .order("created_at", { ascending: false });
  if (error) throw fromRpcMessage(error.message);
  return (data ?? []) as MyIdea[];
}

/** View board_groups: empty until the session reaches team. */
export async function listGroups(sessionId: string): Promise<Group[]> {
  const { data, error } = await client()
    .from("board_groups")
    .select("id, session_id, rep_text, author_count, idea_count, vote_total, my_votes")
    .eq("session_id", sessionId);
  if (error) throw fromRpcMessage(error.message);
  return (data ?? []) as Group[];
}

/** View ideas_visible: the versions inside each group. author_name is null in anonymous mode. */
export async function listGroupIdeas(sessionId: string): Promise<VisibleIdea[]> {
  const { data, error } = await client()
    .from("ideas_visible")
    .select("group_id, session_id, body, author_name")
    .eq("session_id", sessionId);
  if (error) throw fromRpcMessage(error.message);
  return (data ?? []) as VisibleIdea[];
}

// ---------------------------------------------------------------- Edge Function (spec 2.6)

/** Fire and forget after add_idea and update_idea. Callers ignore failures: unembedded ideas just become their own group. */
export async function embedIdea(ideaId: string): Promise<void> {
  const { error } = await client().functions.invoke("embed-idea", {
    body: { idea_id: ideaId },
  });
  if (error) throw new ApiError("unknown");
}

// ---------------------------------------------------------------- Realtime (spec 2.5)

function parseEvent(event: string, payload: unknown): SessionEvent | null {
  if (typeof payload !== "object" || payload === null) return null;
  const p = payload as Record<string, unknown>;
  switch (event) {
    case "state":
      // Only used as a hint to refetch, so a light shape check is enough.
      return typeof p.phase === "string" && typeof p.server_now === "string"
        ? { type: "state", payload: p as unknown as StateEventPayload }
        : null;
    case "idea_count":
      return typeof p.count === "number" ? { type: "idea_count", count: p.count } : null;
    case "participants":
      return typeof p.count === "number" ? { type: "participants", count: p.count } : null;
    case "votes":
      return typeof p.group_id === "string" && typeof p.vote_total === "number"
        ? { type: "votes", group_id: p.group_id, vote_total: p.vote_total }
        : null;
    default:
      return null;
  }
}

/**
 * Opens the private channel `session:<id>` with presence. Every broadcast is only a hint:
 * the caller refetches from the database. Returns a function that closes the channel.
 */
export function openSessionChannel(
  sessionId: string,
  me: ChannelIdentity,
  handlers: ChannelHandlers,
): () => void {
  const supabase = client();
  let closed = false;
  let channel: RealtimeChannel | null = null;

  handlers.onStatus("connecting");

  void (async () => {
    try {
      // Private channels need the user's JWT on the socket before subscribing.
      await supabase.realtime.setAuth();
    } catch {
      if (!closed) handlers.onStatus("offline");
      return;
    }
    if (closed) return;

    const ch = supabase.channel(`session:${sessionId}`, {
      config: { private: true, presence: { key: me.userId } },
    });
    channel = ch;

    for (const name of ["state", "idea_count", "participants", "votes"]) {
      ch.on("broadcast", { event: name }, (message) => {
        const parsed = parseEvent(name, message.payload);
        if (parsed && !closed) handlers.onEvent(parsed);
      });
    }
    ch.on("presence", { event: "sync" }, () => {
      if (!closed) handlers.onPresence(Object.keys(ch.presenceState()));
    });

    ch.subscribe((status) => {
      if (closed) return;
      if (status === "SUBSCRIBED") {
        handlers.onStatus("live");
        void ch.track({ username: me.username });
      } else if (status === "CLOSED" || status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        handlers.onStatus("offline");
      }
    });
  })();

  return () => {
    closed = true;
    if (channel) void supabase.removeChannel(channel);
  };
}
