// Mock backend with the same exports as lib/api.ts, picked by NEXT_PUBLIC_API_MOCK=1
// (see lib/backend.ts). Everything lives in this browser tab:
// - an in-memory session on a fake server clock that runs 7 s ahead of the browser clock,
//   so the clock-offset code is exercised;
// - three bots (Ana, Bruno, Chen) that join the lobby and add ideas during solo;
// - 4 sample groups at merge (author_count 4, 2, 1, 1), vote limit enforced;
// - a local event emitter in place of the Realtime channel; embed-idea is a no-op;
// - sign-up and sign-in against users kept in sessionStorage (passwords only as a toy hash).
// Shortcuts: /host/demo is a ready-made hosted session, /s/demo-p (or code TEAM42 at /join)
// is a session run by a bot host, which starts about 9 s after the first visit.
import { ApiError } from "./errors";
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
  VisibleIdea,
  VoteResult,
} from "./types";

const SKEW_MS = 7000;
const MERGING_MS = 4000;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const USERNAME_RE = /^[A-Za-z0-9ĀČĒĢĪĶĻŅŠŪŽāčēģīķļņšūž _.-]{2,24}$/;
const BOT_NAMES = ["Ana", "Bruno", "Chen"] as const;
const OFFLINE_BOT = "Chen";

const serverNow = () => Date.now() + SKEW_MS;
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Runs `fn` between two short delays so server_now sits mid-round-trip, like a real call. */
async function call<T>(fn: () => T): Promise<T> {
  await sleep(40);
  const result = fn();
  await sleep(40);
  return result;
}

// ---------------------------------------------------------------- auth

interface MockUser {
  id: string;
  email: string;
  passwordHash: string;
}

const USERS_KEY = "mock.users";
const ME_KEY = "mock.me";

function toyHash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return String(h);
}

function readUsers(): MockUser[] {
  if (typeof window === "undefined") return [];
  try {
    return JSON.parse(window.sessionStorage.getItem(USERS_KEY) ?? "[]") as MockUser[];
  } catch {
    return [];
  }
}

function writeUsers(users: MockUser[]) {
  window.sessionStorage.setItem(USERS_KEY, JSON.stringify(users));
}

function setMe(id: string | null) {
  if (id) window.sessionStorage.setItem(ME_KEY, id);
  else window.sessionStorage.removeItem(ME_KEY);
}

function currentUserOrNull(): MockUser | null {
  if (typeof window === "undefined") return null;
  const id = window.sessionStorage.getItem(ME_KEY);
  return readUsers().find((u) => u.id === id) ?? null;
}

function requireUser(): MockUser {
  const user = currentUserOrNull();
  if (!user) throw new ApiError("not_member");
  return user;
}

const toAuthUser = (u: MockUser): AuthUser => ({ id: u.id, email: u.email });

export async function signUp(email: string, password: string): Promise<AuthUser> {
  return call(() => {
    const clean = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) throw new ApiError("invalid_email");
    if (password.length < 8) throw new ApiError("weak_password");
    const users = readUsers();
    if (users.some((u) => u.email === clean)) throw new ApiError("user_exists");
    const user: MockUser = { id: crypto.randomUUID(), email: clean, passwordHash: toyHash(password) };
    writeUsers([...users, user]);
    setMe(user.id);
    return toAuthUser(user);
  });
}

export async function signIn(email: string, password: string): Promise<AuthUser> {
  return call(() => {
    const clean = email.trim().toLowerCase();
    const user = readUsers().find((u) => u.email === clean);
    if (!user || user.passwordHash !== toyHash(password)) {
      throw new ApiError("invalid_credentials");
    }
    setMe(user.id);
    return toAuthUser(user);
  });
}

export async function signOut(): Promise<void> {
  await call(() => setMe(null));
}

export async function getCurrentUser(): Promise<AuthUser | null> {
  return call(() => {
    const user = currentUserOrNull();
    return user ? toAuthUser(user) : null;
  });
}

// ---------------------------------------------------------------- in-memory sessions

interface SampleGroup {
  rep_text: string;
  author_count: number;
  vote_total: number;
  members: { body: string; name: string }[];
}

// Sample board (spec section 7, last paragraph): author_count 4, 2, 1, 1.
const SAMPLE_GROUPS: SampleGroup[] = [
  {
    rep_text: "A weekly demo day",
    author_count: 4,
    vote_total: 2,
    members: [
      { body: "A weekly demo day", name: "Ana" },
      { body: "Demo day every Friday afternoon", name: "Bruno" },
      { body: "Everyone shows what they built each week", name: "Chen" },
      { body: "Short weekly demos with the whole team", name: "Dasha" },
      { body: "Friday demos, no slides", name: "Bruno" },
    ],
  },
  {
    rep_text: "Shared support inbox",
    author_count: 2,
    vote_total: 1,
    members: [
      { body: "Shared support inbox", name: "Ana" },
      { body: "One inbox for all customer emails", name: "Chen" },
    ],
  },
  {
    rep_text: "Dark mode for the app",
    author_count: 1,
    vote_total: 0,
    members: [{ body: "Dark mode for the app", name: "Dasha" }],
  },
  {
    rep_text: "Onboarding checklist for new hires",
    author_count: 1,
    vote_total: 3,
    members: [{ body: "Onboarding checklist for new hires", name: "Bruno" }],
  },
];

interface MockGroup {
  id: string;
  rep_text: string;
  author_count: number;
  idea_count: number;
  vote_total: number;
  members: { body: string; author_name: string | null }[];
}

interface MockIdea {
  id: string;
  authorId: string;
  body: string;
  createdAt: number;
  updatedAt: number;
}

interface MockSession {
  id: string;
  hostId: string;
  /** True when a bot acts as the host (the participant demo). */
  botHost: boolean;
  title: string;
  prompt: string;
  joinCode: string;
  anonymous: boolean;
  votesPerUser: number;
  soloSeconds: number;
  teamSeconds: number;
  phase: Phase;
  phaseStartedAt: number | null;
  phaseEndsAt: number | null;
  pausedRemainingMs: number | null;
  endedAt: number | null;
  createdAt: number;
  participants: Participant[];
  ideas: MockIdea[];
  botIdeaCount: number;
  groups: MockGroup[];
  /** userId -> groupId -> dots */
  votes: Record<string, Record<string, number>>;
  ticks: number;
  ticker: ReturnType<typeof setInterval> | null;
}

const sessions = new Map<string, MockSession>();
/** Timestamps of wrong join codes, for the 10-in-10-minutes limit. */
let failedJoins: number[] = [];
const listeners = new Map<string, Set<(event: SessionEvent) => void>>();

function emit(sessionId: string, event: SessionEvent) {
  // Slightly delayed, like a broadcast arriving over the network.
  setTimeout(() => listeners.get(sessionId)?.forEach((fn) => fn(event)), 30);
}

function emitState(s: MockSession) {
  emit(s.id, {
    type: "state",
    payload: {
      phase: s.phase,
      phase_started_at: iso(s.phaseStartedAt),
      phase_ends_at: iso(s.phaseEndsAt),
      paused_remaining_ms: s.pausedRemainingMs,
      ended_at: iso(s.endedAt),
      server_now: iso(serverNow()) as string,
    },
  });
}

function randomCode(): string {
  let code = "";
  for (let i = 0; i < 6; i++) code += CODE_ALPHABET[Math.floor(Math.random() * 32)];
  return code;
}

function newSession(init: Partial<MockSession> & Pick<MockSession, "id" | "hostId" | "joinCode">): MockSession {
  const s: MockSession = {
    botHost: false,
    title: "Mock session",
    prompt: "What should we try next?",
    anonymous: true,
    votesPerUser: 3,
    soloSeconds: 60,
    teamSeconds: 90,
    phase: "lobby",
    phaseStartedAt: null,
    phaseEndsAt: null,
    pausedRemainingMs: null,
    endedAt: null,
    createdAt: serverNow(),
    participants: [],
    ideas: [],
    botIdeaCount: 0,
    groups: [],
    votes: {},
    ticks: 0,
    ticker: null,
    ...init,
  };
  sessions.set(s.id, s);
  startBots(s);
  return s;
}

function addParticipant(s: MockSession, userId: string, username: string) {
  s.participants.push({ user_id: userId, username, joined_at: iso(serverNow()) as string });
  emit(s.id, { type: "participants", count: s.participants.length });
}

function botId(name: string) {
  return `bot-${name.toLowerCase()}`;
}

function startBots(s: MockSession) {
  if (typeof window === "undefined") return;
  BOT_NAMES.forEach((name, i) => {
    setTimeout(() => {
      if (!s.participants.some((p) => p.username === name)) addParticipant(s, botId(name), name);
    }, 1500 + i * 2000);
  });
  s.ticker = setInterval(() => {
    s.ticks += 1;
    if (s.phase === "results" || s.endedAt) {
      if (s.ticker) clearInterval(s.ticker);
      s.ticker = null;
      return;
    }
    if (s.botHost && s.phase === "lobby" && serverNow() - s.createdAt > 9000) {
      transition(s);
    }
    if (s.phase === "solo" && s.pausedRemainingMs === null && s.ticks % 3 === 0 && s.botIdeaCount < 12) {
      s.botIdeaCount += 1;
      emit(s.id, { type: "idea_count", count: s.ideas.length + s.botIdeaCount });
    }
  }, 1000);
}

/** Moves to the next phase. Callers check permission first. */
function transition(s: MockSession) {
  const now = serverNow();
  s.pausedRemainingMs = null;
  s.phaseStartedAt = now;
  if (s.phase === "lobby") {
    s.phase = "solo";
    s.phaseEndsAt = now + s.soloSeconds * 1000;
  } else if (s.phase === "solo") {
    s.phase = "merging";
    s.phaseEndsAt = now + MERGING_MS;
  } else if (s.phase === "merging") {
    s.phase = "team";
    s.phaseEndsAt = now + s.teamSeconds * 1000;
    s.groups = SAMPLE_GROUPS.map((g) => ({
      id: crypto.randomUUID(),
      rep_text: g.rep_text,
      author_count: g.author_count,
      idea_count: g.members.length,
      vote_total: g.vote_total,
      // Anonymous mode: every name is null. Otherwise the 2-author group stays anonymous
      // on purpose, so the UI shows both a named and an unnamed list.
      members: g.members.map((m) => ({
        body: m.body,
        author_name: s.anonymous || g.author_count === 2 ? null : m.name,
      })),
    }));
  } else if (s.phase === "team") {
    s.phase = "results";
    s.phaseEndsAt = null;
  } else {
    return;
  }
  emitState(s);
}

function seedDemo(id: string, user: MockUser): MockSession {
  if (id === "demo") {
    return newSession({
      id,
      hostId: user.id,
      joinCode: "HELP42",
      title: "Demo workshop",
      prompt: "How can we make our weekly team meeting better?",
      anonymous: false,
      soloSeconds: 45,
      teamSeconds: 90,
    });
  }
  return seedParticipantDemo(user, true);
}

function seedParticipantDemo(user: MockUser | null, autoJoin: boolean): MockSession {
  const s = newSession({
    id: "demo-p",
    hostId: "bot-host",
    botHost: true,
    joinCode: "TEAM42",
    title: "Weekly meeting ideas",
    prompt: "How can we make our weekly team meeting better?",
    anonymous: true,
    soloSeconds: 40,
    teamSeconds: 90,
  });
  if (autoJoin && user) addParticipant(s, user.id, "Tester");
  return s;
}

function getSession(id: string): MockSession {
  const existing = sessions.get(id);
  if (existing) return existing;
  if (id === "demo" || id === "demo-p") return seedDemo(id, requireUser());
  // The real database answers not_member for unknown ids too, so ids cannot be probed.
  throw new ApiError("not_member");
}

function isMember(s: MockSession, userId: string) {
  return s.hostId === userId || s.participants.some((p) => p.user_id === userId);
}

function requireMember(id: string): { s: MockSession; user: MockUser } {
  const user = requireUser();
  const s = getSession(id);
  if (!isMember(s, user.id)) throw new ApiError("not_member");
  return { s, user };
}

function requireHost(id: string): { s: MockSession; user: MockUser } {
  const found = requireMember(id);
  if (found.s.hostId !== found.user.id) throw new ApiError("not_host");
  return found;
}

function votesUsed(s: MockSession, userId: string): number {
  return Object.values(s.votes[userId] ?? {}).reduce((a, b) => a + b, 0);
}

function stateOf(s: MockSession, userId: string): SessionState {
  return {
    id: s.id,
    title: s.title,
    prompt: s.prompt,
    join_code: s.joinCode,
    anonymous: s.anonymous,
    votes_per_user: s.votesPerUser,
    solo_seconds: s.soloSeconds,
    team_seconds: s.teamSeconds,
    phase: s.phase,
    phase_started_at: iso(s.phaseStartedAt),
    phase_ends_at: iso(s.phaseEndsAt),
    paused_remaining_ms: s.pausedRemainingMs,
    ended_at: iso(s.endedAt),
    is_host: s.hostId === userId,
    idea_count: s.ideas.length + s.botIdeaCount,
    participant_count: s.participants.length,
    my_votes_left: s.votesPerUser - votesUsed(s, userId),
    server_now: iso(serverNow()) as string,
  };
}

// ---------------------------------------------------------------- RPCs

export async function createSession(input: NewSessionInput): Promise<CreatedSession> {
  return call(() => {
    const user = requireUser();
    const title = input.title.trim();
    const prompt = input.prompt.trim();
    if (
      title.length < 1 || title.length > 80 ||
      prompt.length < 1 || prompt.length > 200 ||
      input.solo_seconds < 30 || input.solo_seconds > 1800 ||
      input.team_seconds < 30 || input.team_seconds > 1800 ||
      input.votes_per_user < 1 || input.votes_per_user > 10
    ) {
      throw new ApiError("invalid_input");
    }
    const s = newSession({
      id: crypto.randomUUID(),
      hostId: user.id,
      joinCode: randomCode(),
      title,
      prompt,
      anonymous: input.anonymous,
      soloSeconds: input.solo_seconds,
      teamSeconds: input.team_seconds,
      votesPerUser: input.votes_per_user,
    });
    return { session_id: s.id, join_code: s.joinCode };
  });
}

export async function joinSession(code: string, username: string): Promise<JoinResult> {
  return call((): JoinResult => {
    const user = requireUser();
    const clean = code.replace(/\s+/g, "").toUpperCase();
    const now = serverNow();
    failedJoins = failedJoins.filter((t) => now - t < 600_000);
    if (failedJoins.length >= 10) return { ok: false, error: "rate_limited" };
    const known = [...sessions.values()].find((x) => x.joinCode === clean);
    const target = known ?? (clean === "TEAM42" ? seedParticipantDemo(user, false) : undefined);
    if (!target || !/^[A-Z2-9]{6}$/.test(clean)) {
      failedJoins.push(now);
      return { ok: false, error: "invalid_code" };
    }
    if (target.endedAt || target.phase === "results") return { ok: false, error: "session_closed" };
    if (isMember(target, user.id)) return { ok: true, session_id: target.id };
    const name = username.trim();
    if (!USERNAME_RE.test(name)) return { ok: false, error: "invalid_username" };
    if (target.participants.some((p) => p.username.toLowerCase() === name.toLowerCase())) {
      return { ok: false, error: "username_taken" };
    }
    addParticipant(target, user.id, name);
    return { ok: true, session_id: target.id };
  });
}

export async function getSessionState(sessionId: string): Promise<SessionState> {
  return call(() => {
    const { s, user } = requireMember(sessionId);
    return stateOf(s, user.id);
  });
}

export async function advancePhase(sessionId: string, from: Phase): Promise<SessionState> {
  return call(() => {
    const { s, user } = requireMember(sessionId);
    if (s.endedAt || s.phase !== from) return stateOf(s, user.id);
    if (s.hostId !== user.id) {
      const expired = s.phaseEndsAt !== null && serverNow() >= s.phaseEndsAt;
      if (from === "lobby" || s.pausedRemainingMs !== null || !expired) {
        throw new ApiError("not_host");
      }
    }
    transition(s);
    return stateOf(s, user.id);
  });
}

export async function pauseTimer(sessionId: string): Promise<SessionState> {
  return call(() => {
    const { s, user } = requireHost(sessionId);
    if (s.endedAt) throw new ApiError("session_ended");
    if (s.phase !== "solo" && s.phase !== "team") throw new ApiError("wrong_phase");
    if (s.pausedRemainingMs === null && s.phaseEndsAt !== null) {
      s.pausedRemainingMs = Math.max(0, s.phaseEndsAt - serverNow());
      emitState(s);
    }
    return stateOf(s, user.id);
  });
}

export async function resumeTimer(sessionId: string): Promise<SessionState> {
  return call(() => {
    const { s, user } = requireHost(sessionId);
    if (s.endedAt) throw new ApiError("session_ended");
    if (s.phase !== "solo" && s.phase !== "team") throw new ApiError("wrong_phase");
    if (s.pausedRemainingMs !== null) {
      s.phaseEndsAt = serverNow() + s.pausedRemainingMs;
      s.pausedRemainingMs = null;
      emitState(s);
    }
    return stateOf(s, user.id);
  });
}

export async function adjustTimer(sessionId: string, deltaSeconds: number): Promise<SessionState> {
  return call(() => {
    const { s, user } = requireHost(sessionId);
    if (!Number.isInteger(deltaSeconds) || deltaSeconds < -600 || deltaSeconds > 600) {
      throw new ApiError("invalid_input");
    }
    if (s.endedAt) throw new ApiError("session_ended");
    if (s.phase !== "solo" && s.phase !== "team") throw new ApiError("wrong_phase");
    if (s.pausedRemainingMs !== null) {
      s.pausedRemainingMs = Math.max(0, s.pausedRemainingMs + deltaSeconds * 1000);
    } else if (s.phaseEndsAt !== null) {
      s.phaseEndsAt = Math.max(serverNow(), s.phaseEndsAt + deltaSeconds * 1000);
    }
    emitState(s);
    return stateOf(s, user.id);
  });
}

export async function endSession(sessionId: string): Promise<SessionState> {
  return call(() => {
    const { s, user } = requireHost(sessionId);
    if (!s.endedAt) {
      s.endedAt = serverNow();
      if (s.phase === "team") {
        s.phase = "results";
        s.phaseEndsAt = null;
        s.pausedRemainingMs = null;
      }
      emitState(s);
    }
    return stateOf(s, user.id);
  });
}

export async function addIdea(sessionId: string, body: string): Promise<string> {
  return call(() => {
    const { s, user } = requireMember(sessionId);
    if (s.endedAt) throw new ApiError("session_ended");
    if (s.phase !== "solo") throw new ApiError("wrong_phase");
    const text = body.trim();
    if (text.length < 1 || text.length > 280) throw new ApiError("invalid_input");
    if (s.ideas.filter((i) => i.authorId === user.id).length >= 50) throw new ApiError("rate_limited");
    const now = serverNow();
    const idea: MockIdea = { id: crypto.randomUUID(), authorId: user.id, body: text, createdAt: now, updatedAt: now };
    s.ideas.push(idea);
    emit(s.id, { type: "idea_count", count: s.ideas.length + s.botIdeaCount });
    return idea.id;
  });
}

function findIdea(ideaId: string, userId: string): { s: MockSession; idea: MockIdea } {
  for (const s of sessions.values()) {
    const idea = s.ideas.find((i) => i.id === ideaId && i.authorId === userId);
    if (idea) return { s, idea };
  }
  throw new ApiError("not_found");
}

export async function updateIdea(ideaId: string, body: string): Promise<void> {
  await call(() => {
    const user = requireUser();
    const { s, idea } = findIdea(ideaId, user.id);
    if (s.endedAt) throw new ApiError("session_ended");
    if (s.phase !== "solo") throw new ApiError("wrong_phase");
    const text = body.trim();
    if (text.length < 1 || text.length > 280) throw new ApiError("invalid_input");
    idea.body = text;
    idea.updatedAt = serverNow();
  });
}

export async function deleteIdea(ideaId: string): Promise<void> {
  await call(() => {
    const user = requireUser();
    const { s, idea } = findIdea(ideaId, user.id);
    if (s.endedAt) throw new ApiError("session_ended");
    if (s.phase !== "solo") throw new ApiError("wrong_phase");
    s.ideas = s.ideas.filter((i) => i !== idea);
    emit(s.id, { type: "idea_count", count: s.ideas.length + s.botIdeaCount });
  });
}

function findGroup(groupId: string): { s: MockSession; group: MockGroup } {
  for (const s of sessions.values()) {
    const group = s.groups.find((g) => g.id === groupId);
    if (group) return { s, group };
  }
  throw new ApiError("not_found");
}

export async function castVote(groupId: string): Promise<VoteResult> {
  return call(() => {
    const user = requireUser();
    const { s, group } = findGroup(groupId);
    if (!isMember(s, user.id) || s.hostId === user.id) throw new ApiError("not_member");
    if (s.endedAt) throw new ApiError("session_ended");
    if (s.phase !== "team") throw new ApiError("wrong_phase");
    if (votesUsed(s, user.id) >= s.votesPerUser) throw new ApiError("vote_limit");
    const mine = (s.votes[user.id] ??= {});
    mine[groupId] = (mine[groupId] ?? 0) + 1;
    group.vote_total += 1;
    emit(s.id, { type: "votes", group_id: groupId, vote_total: group.vote_total });
    return { group_id: groupId, vote_total: group.vote_total, my_votes_left: s.votesPerUser - votesUsed(s, user.id) };
  });
}

export async function retractVote(groupId: string): Promise<VoteResult> {
  return call(() => {
    const user = requireUser();
    const { s, group } = findGroup(groupId);
    if (!isMember(s, user.id) || s.hostId === user.id) throw new ApiError("not_member");
    if (s.endedAt) throw new ApiError("session_ended");
    if (s.phase !== "team") throw new ApiError("wrong_phase");
    const mine = (s.votes[user.id] ??= {});
    if (!mine[groupId]) throw new ApiError("not_found");
    mine[groupId] -= 1;
    group.vote_total -= 1;
    emit(s.id, { type: "votes", group_id: groupId, vote_total: group.vote_total });
    return { group_id: groupId, vote_total: group.vote_total, my_votes_left: s.votesPerUser - votesUsed(s, user.id) };
  });
}

// ---------------------------------------------------------------- reads

export async function listParticipants(sessionId: string): Promise<Participant[]> {
  return call(() => [...requireMember(sessionId).s.participants]);
}

export async function listMyIdeas(sessionId: string): Promise<MyIdea[]> {
  return call(() => {
    const { s, user } = requireMember(sessionId);
    return s.ideas
      .filter((i) => i.authorId === user.id)
      .map((i) => ({ id: i.id, body: i.body, created_at: iso(i.createdAt) as string, updated_at: iso(i.updatedAt) as string }))
      .reverse();
  });
}

export async function listGroups(sessionId: string): Promise<Group[]> {
  return call(() => {
    const { s, user } = requireMember(sessionId);
    if (s.phase !== "team" && s.phase !== "results") return [];
    return s.groups.map((g) => ({
      id: g.id,
      session_id: s.id,
      rep_text: g.rep_text,
      author_count: g.author_count,
      idea_count: g.idea_count,
      vote_total: g.vote_total,
      my_votes: s.votes[user.id]?.[g.id] ?? 0,
    }));
  });
}

export async function listGroupIdeas(sessionId: string): Promise<VisibleIdea[]> {
  return call(() => {
    const { s } = requireMember(sessionId);
    if (s.phase !== "team" && s.phase !== "results") return [];
    return s.groups.flatMap((g) =>
      g.members.map((m) => ({ group_id: g.id, session_id: s.id, body: m.body, author_name: m.author_name })),
    );
  });
}

// ---------------------------------------------------------------- Edge Function (no-op)

export async function embedIdea(ideaId: string): Promise<void> {
  void ideaId;
  await sleep(50);
}

// ---------------------------------------------------------------- Realtime (local emitter)

export function openSessionChannel(
  sessionId: string,
  me: ChannelIdentity,
  handlers: ChannelHandlers,
): () => void {
  let closed = false;
  handlers.onStatus("connecting");

  const sendPresence = () => {
    const s = sessions.get(sessionId);
    const online = (s?.participants ?? [])
      .filter((p) => p.username !== OFFLINE_BOT)
      .map((p) => p.user_id);
    if (!online.includes(me.userId)) online.push(me.userId);
    handlers.onPresence(online);
  };

  const listener = (event: SessionEvent) => {
    if (closed) return;
    handlers.onEvent(event);
    if (event.type === "participants") sendPresence();
  };

  const timer = setTimeout(() => {
    if (closed) return;
    let set = listeners.get(sessionId);
    if (!set) listeners.set(sessionId, (set = new Set()));
    set.add(listener);
    handlers.onStatus("live");
    sendPresence();
  }, 200);

  return () => {
    closed = true;
    clearTimeout(timer);
    listeners.get(sessionId)?.delete(listener);
  };
}
