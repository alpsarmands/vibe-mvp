// Shared types. Names follow docs/handoffs/01_spec.md sections 2.3 to 2.5 exactly.

export const PHASES = ["lobby", "solo", "merging", "team", "results"] as const;
export type Phase = (typeof PHASES)[number];

/** Codes raised by the database RPCs (spec 2.4). */
export const RPC_ERROR_CODES = [
  "not_member",
  "not_host",
  "wrong_phase",
  "session_ended",
  "invalid_input",
  "rate_limited",
  "vote_limit",
  "not_found",
] as const;
export type RpcErrorCode = (typeof RPC_ERROR_CODES)[number];

/** Codes returned (not raised) by join_session. */
export type JoinErrorCode =
  | "invalid_code"
  | "session_closed"
  | "username_taken"
  | "invalid_username"
  | "rate_limited";

/** Sign-up and sign-in failures, normalised from Supabase Auth (D6). */
export type AuthErrorCode =
  | "invalid_credentials"
  | "user_exists"
  | "weak_password"
  | "invalid_email"
  | "email_not_confirmed"
  | "confirm_email"
  | "auth_rate_limited";

export type ApiErrorCode = RpcErrorCode | AuthErrorCode | "network" | "unknown";

export interface AuthUser {
  id: string;
  email: string | null;
}

/** jsonb from private.session_state (spec 2.4). */
export interface SessionState {
  id: string;
  title: string;
  prompt: string;
  join_code: string;
  anonymous: boolean;
  votes_per_user: number;
  solo_seconds: number;
  team_seconds: number;
  phase: Phase;
  phase_started_at: string | null;
  phase_ends_at: string | null;
  paused_remaining_ms: number | null;
  ended_at: string | null;
  is_host: boolean;
  idea_count: number;
  participant_count: number;
  my_votes_left: number;
  server_now: string;
}

export interface NewSessionInput {
  title: string;
  prompt: string;
  solo_seconds: number;
  team_seconds: number;
  votes_per_user: number;
  anonymous: boolean;
}

export interface CreatedSession {
  session_id: string;
  join_code: string;
}

export type JoinResult =
  | { ok: true; session_id: string }
  | { ok: false; error: JoinErrorCode };

/** A row of session_participants. */
export interface Participant {
  user_id: string;
  username: string;
  joined_at: string;
}

/** A row of `ideas`: RLS lets a user read only their own. */
export interface MyIdea {
  id: string;
  body: string;
  created_at: string;
  updated_at: string;
}

/** A row of the board_groups view. */
export interface Group {
  id: string;
  session_id: string;
  rep_text: string;
  author_count: number;
  idea_count: number;
  vote_total: number;
  my_votes: number;
}

/** A row of the ideas_visible view. author_name is null in anonymous mode. */
export interface VisibleIdea {
  group_id: string;
  session_id: string;
  body: string;
  author_name: string | null;
}

/** Return value of cast_vote and retract_vote. */
export interface VoteResult {
  group_id: string;
  vote_total: number;
  my_votes_left: number;
}

/** Payload of the `state` broadcast. Treated as a hint only. */
export interface StateEventPayload {
  phase: Phase;
  phase_started_at: string | null;
  phase_ends_at: string | null;
  paused_remaining_ms: number | null;
  ended_at: string | null;
  server_now: string;
}

/** Server broadcasts on the private channel `session:<id>` (spec 2.5). */
export type SessionEvent =
  | { type: "state"; payload: StateEventPayload }
  | { type: "idea_count"; count: number }
  | { type: "participants"; count: number }
  | { type: "votes"; group_id: string; vote_total: number };

export type ChannelStatus = "connecting" | "live" | "offline";

export interface ChannelHandlers {
  onEvent: (event: SessionEvent) => void;
  /** User ids currently present on the channel. */
  onPresence: (userIds: string[]) => void;
  onStatus: (status: ChannelStatus) => void;
}

export interface ChannelIdentity {
  userId: string;
  username: string;
}
