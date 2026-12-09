# 01 Spec: Brainstorm Live v1 (scope D3)

Researcher, 2026-12-09. Inputs: brief.md, constitution.md, decisions.md (D1 to D5), source_prompt.md. Supabase project ref `fjqhjjtkmkmklsknzfqi`. No keys in this file or in any file it asks for.

> **AMENDMENT D6 (2026-12-09, owner), overrides this spec wherever they differ:** everyone signs up and signs in with a typed email and password. No anonymous sign-in. So: section 1 row 1, 2.7 step 1, the `/join` and `/host/new` rows in section 5, `vote_race.mjs` in section 6, the "Boss" dashboard step "enable anonymous sign-ins" and questions Q1 and Q3 are replaced by `docs/decisions.md` D6 (new `/login` route, email sign-up, "Confirm email" off, min password 8). The session flag `anonymous` (authors hidden from other participants) is unchanged. The database side (RLS, RPCs, `auth.uid()`) is unaffected.

**Problem.** A facilitator wants a room of 8 to 15 phones to brainstorm privately, then see on one big screen which ideas many people had, and vote, with no accounts and no setup. Participants must trust that nobody sees their ideas early or learns who wrote what.

**Done when:** host + 2 participants (3 browsers) run lobby, solo, merging, team, vote, results end to end on the deployed app, and every test in section 6 passes.

## 1. Scope (D3)

| In | Cut (add back only with owner's yes) |
|---|---|
| Join by 6-char code + username, anonymous sign-in for everyone (host too, see Q1) | Magic link, CAPTCHA, `/dashboard` history, read-only reopen |
| Lobby: participant list + online dots (Presence) | QR code (show the `/join` URL as text) |
| Host RPCs: start, pause, resume, add/remove time, skip, end | Remove/kick participant (RLS already reads membership live) |
| Server timers, phase order lobby > solo > merging > team > results | Comments, reactions |
| Solo board with RLS privacy + live "X ideas" counter | CSV / Markdown / PDF export |
| Merge: gte-small embeddings + greedy clustering in SQL | Strict CSP (basic headers stay), Zod, Playwright, unit-test runner |
| Team board, note size by count, dot voting with DB limit, results top 3 | SECURITY.md (section 6 serves until then), gitleaks CI |
| Anonymous mode in the DB, rate limits in Postgres, RLS tests | Session history / export rate limits |

## 2. Interface contract (Track A owns the DB side, Track B codes against it)

### 2.1 Tables (migration sketch; all in `public` unless noted)
```sql
create extension if not exists vector with schema extensions;
create schema if not exists private;                       -- not exposed by the Data API
-- code alphabet (32 chars, no 0 O 1 I): ABCDEFGHJKLMNPQRSTUVWXYZ23456789
create table sessions (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references auth.users on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  prompt text not null check (char_length(prompt) between 1 and 200),
  join_code text not null unique check (join_code ~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$'),
  anonymous boolean not null default true,                 -- fixed at creation, no RPC changes it
  solo_seconds int not null check (solo_seconds between 30 and 1800),
  team_seconds int not null check (team_seconds between 30 and 1800),
  votes_per_user int not null check (votes_per_user between 1 and 10),
  merge_threshold real not null default 0.85 check (merge_threshold between 0.5 and 0.99),
  phase text not null default 'lobby' check (phase in ('lobby','solo','merging','team','results')),
  phase_started_at timestamptz, phase_ends_at timestamptz,
  paused_remaining_ms int check (paused_remaining_ms >= 0),   -- null = running
  ended_at timestamptz, created_at timestamptz not null default now());
create table session_participants (
  session_id uuid references sessions on delete cascade,
  user_id uuid references auth.users on delete cascade,
  username text not null check (username = btrim(username)
    and username ~ '^[A-Za-z0-9ĀČĒĢĪĶĻŅŠŪŽāčēģīķļņšūž _.-]{2,24}$'),
  joined_at timestamptz not null default now(), primary key (session_id, user_id));
create unique index on session_participants (session_id, lower(username));
create table ideas (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references sessions on delete cascade,
  author_id uuid not null references auth.users on delete cascade,
  body text not null check (body = btrim(body) and char_length(body) between 1 and 280),
  embed_claimed_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table idea_embeddings (                              -- clients: no privilege at all
  idea_id uuid primary key references ideas on delete cascade,
  session_id uuid not null references sessions on delete cascade,
  embedding extensions.vector(384) not null);
create index on idea_embeddings using hnsw (embedding extensions.vector_cosine_ops);
create table idea_groups (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references sessions on delete cascade,
  rep_text text not null check (char_length(rep_text) between 1 and 280),
  author_count int not null check (author_count >= 1),    -- the "count": distinct authors
  idea_count int not null check (idea_count >= 1),
  vote_total int not null default 0 check (vote_total >= 0),
  created_at timestamptz not null default now());
create table idea_group_members (                           -- published copy, NO author_id column
  group_id uuid references idea_groups on delete cascade,
  idea_id uuid references ideas on delete cascade,
  session_id uuid not null references sessions on delete cascade,
  body text not null check (char_length(body) between 1 and 280),
  author_name text,                                         -- null when sessions.anonymous
  primary key (group_id, idea_id));
create table votes (                                        -- one row per dot
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references sessions on delete cascade,
  group_id uuid not null references idea_groups on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  created_at timestamptz not null default now());
create table private.rate_events (id bigint generated always as identity primary key,
  kind text not null, user_id uuid, ip text, created_at timestamptz not null default now());
```
Plus indexes on every FK column used in a filter (`ideas(session_id, author_id)`, `votes(session_id, user_id)`, `votes(group_id)`, `idea_groups(session_id)`, `idea_group_members(session_id)`, `session_participants(user_id)`, `rate_events(kind, user_id, created_at)`).

### 2.2 Privileges and RLS (the rule: reads via RLS, writes only via RPCs)
- RLS enabled on all 8 tables (including `private.rate_events`). No INSERT/UPDATE/DELETE policies exist anywhere (deny by default) and those privileges are revoked: `revoke all on all tables in schema public from anon; revoke insert, update, delete, truncate on all tables in schema public from authenticated; revoke all on idea_embeddings from authenticated;`
- SELECT policies, `to authenticated` only:

| Table | Visible rows |
|---|---|
| sessions | `private.is_member(id)` (host or participant) |
| session_participants | `private.is_member(session_id)` |
| ideas | `author_id = (select auth.uid())` only, in every phase (stronger than "solo only", and keeps author_id away from everyone else) |
| idea_embeddings, private.rate_events | none |
| idea_groups, idea_group_members | `private.can_see_board(session_id)` = member and phase in ('team','results') |
| votes | `user_id = (select auth.uid())` |

- Helpers in schema `private`, all `security definer set search_path = ''`, fully qualified names, `revoke execute ... from public, anon; grant execute ... to authenticated` (RLS needs them); `grant usage on schema private to authenticated`: `is_member(uuid) boolean`, `can_see_board(uuid) boolean`, `can_use_topic(text) boolean` (true only if topic matches `^session:<uuid>$` via CASE, then `is_member`). Internal-only (revoked from public, anon, authenticated; called only inside definer RPCs): `rate_ok(kind, max, window, ip default null) boolean` (counts then logs), `session_state(uuid) jsonb`, `cluster_session(uuid)`, trigger functions.
- pgvector operators inside `search_path = ''` functions must be qualified: `a operator(extensions.<=>) b`.
- Do NOT add any table to the `supabase_realtime` publication (no postgres_changes at all).

### 2.3 Views (both `with (security_invoker = true)`, `grant select to authenticated`, revoked from anon)
```sql
create view board_groups with (security_invoker = true) as
  select g.id, g.session_id, g.rep_text, g.author_count, g.idea_count, g.vote_total,
    (select count(*) from votes v where v.group_id = g.id and v.user_id = (select auth.uid()))::int as my_votes
  from idea_groups g;
create view ideas_visible with (security_invoker = true) as   -- anonymous-safe by construction
  select m.group_id, m.session_id, m.body, m.author_name from idea_group_members m;
```
Anonymous mode holds by construction: the only tables others can read (`idea_groups`, `idea_group_members`) have no author column; `author_name` is copied as null at merge when `anonymous`. Vote totals live on `idea_groups.vote_total` (updated in the vote RPC), so nobody needs to read others' votes.

### 2.4 RPCs (all `public`, `security definer set search_path = ''`, `revoke execute from public, anon`, `grant execute to authenticated`)
Errors: `raise exception '<code>'` with only these codes: `not_member, not_host, wrong_phase, session_ended, invalid_input, rate_limited, vote_limit, not_found`. Validate input first so CHECK messages never reach the client. `SessionState` below = jsonb from `private.session_state`.

| RPC (args) | Returns | Caller | Does |
|---|---|---|---|
| `create_session(p_title text, p_prompt text, p_solo_seconds int, p_team_seconds int, p_votes_per_user int, p_anonymous boolean, p_merge_threshold real default 0.85)` | `{session_id, join_code}` | any signed-in | host_id = auth.uid(); code from `extensions.gen_random_bytes(6)`, byte % 32 into the alphabet (no bias), retry on unique clash; limit 5/hour/user |
| `join_session(p_code text, p_username text)` | `{ok:true, session_id}` or `{ok:false, error: 'invalid_code' \| 'session_closed' \| 'username_taken' \| 'invalid_username' \| 'rate_limited'}` | any signed-in | see 2.7. Returns, never raises, so the failed-attempt row is kept |
| `get_session_state(p_session_id uuid)` | SessionState | member | read state + `server_now` |
| `advance_phase(p_session_id uuid, p_from text)` | SessionState | host any time; member only if timer expired | section 3; the only way a phase moves; `lobby` from host only |
| `pause_timer(p_session_id uuid)` / `resume_timer(p_session_id uuid)` | SessionState | host | phase solo or team |
| `adjust_timer(p_session_id uuid, p_delta_seconds int)` | SessionState | host | delta in -600..600; running: `phase_ends_at = greatest(now(), phase_ends_at + delta)`; paused: same on `paused_remaining_ms` |
| `end_session(p_session_id uuid)` | SessionState | host | `ended_at = now()`; if phase = team also phase = results. Kills the join code and all writes |
| `add_idea(p_session_id uuid, p_body text)` | `uuid` | participant | phase solo, not ended; body trimmed, 1..280; limit 30 idea writes/min/user and 50 ideas/user/session |
| `update_idea(p_idea_id uuid, p_body text)` / `delete_idea(p_idea_id uuid)` | void | author | phase solo; body edit: trigger deletes the embedding row, nulls `embed_claimed_at`, sets `updated_at` |
| `claim_idea_embedding(p_idea_id uuid)` | `text` body or null | author (Edge Function) | atomic UPDATE: author, phase solo/merging, no embedding yet, claim null or older than 30 s; sets `embed_claimed_at` |
| `save_idea_embedding(p_idea_id uuid, p_body text, p_embedding text)` | boolean | author (Edge Function) | author, phase solo/merging, `p_body` = current body (stale guard), cast `p_embedding::extensions.vector(384)`, upsert |
| `cast_vote(p_group_id uuid)` / `retract_vote(p_group_id uuid)` | `{group_id, vote_total, my_votes_left}` | participant | `select ... from session_participants where session_id = ? and user_id = auth.uid() for update` (row lock serialises this user), then phase = team, count own votes < votes_per_user (else `vote_limit`), insert/delete one dot, update `vote_total`; limit 60/min |

SessionState keys: `id, title, prompt, join_code, anonymous, votes_per_user, solo_seconds, team_seconds, phase, phase_started_at, phase_ends_at, paused_remaining_ms, ended_at, is_host, idea_count, participant_count, my_votes_left, server_now`.

### 2.5 Realtime
- One private channel per session: `supabase.channel('session:' + id, { config: { private: true, presence: { key: userId } } })`; call `await supabase.realtime.setAuth()` before `subscribe()`.
- Policies on `realtime.messages` (to authenticated): SELECT `extension in ('broadcast','presence') and private.can_use_topic(realtime.topic())`; INSERT `extension = 'presence' and private.can_use_topic(realtime.topic())`. No client may insert a broadcast, so phase/timer events can only come from the DB. Boss turns off "Allow public access" in Realtime settings.
- Server broadcasts, from `private` trigger functions with `realtime.send(payload => ..., event => ..., topic => 'session:' || id, private => true)`:


| Event | Fired by | Payload |
|---|---|---|
| `state` | sessions AFTER UPDATE when phase/ends_at/paused/ended changed | `{phase, phase_started_at, phase_ends_at, paused_remaining_ms, ended_at, server_now}` |
| `idea_count` | ideas AFTER INSERT/DELETE | `{count}` |
| `participants` | session_participants AFTER INSERT/DELETE | `{count}` |
| `votes` | idea_groups AFTER UPDATE OF vote_total | `{group_id, vote_total}` |

- Clients treat every broadcast as a hint: on `state` they refetch `get_session_state` and switch scene from the DB answer. Also refetch on every `SUBSCRIBED` (reconnects), on tab focus, and poll every 5 s as a safety net.
- Presence: participants `track({ username })`; the lobby list comes from `session_participants` (constraint-checked names), presence only marks who is online.
- Known limit: Realtime caches channel access per connection, so a deleted member keeps receiving hints until reconnect; DB reads stop at once.

### 2.6 Edge Function `embed-idea` (`supabase/functions/embed-idea/index.ts`, deployed in the dashboard with "Verify JWT" OFF on purpose: the function checks the user token itself with `withSupabase({auth:'user'})`)
- In: `POST {"idea_id": "<uuid>"}` with the user's JWT (supabase-js `functions.invoke` adds it). Out: `200 {ok:true, status:"embedded"|"skipped"}`, `400 {ok:false, error:"bad_request"}`, `500 {ok:false, error:"server_error"}`. Never echo text, SQL or stack; `console.error` details without user text or tokens.
- Code: `withSupabase({ auth: 'user' })` from `npm:@supabase/server@1`; use only `ctx.supabase` (RLS-scoped), never `supabaseAdmin`: no secret key is needed anywhere. Module scope `const model = new Supabase.ai.Session('gte-small')`; `claim_idea_embedding` (null: skipped) then `model.run(body, { mean_pool: true, normalize: true })` then `save_idea_embedding(..., JSON.stringify(Array.from(output)))`.
- CORS: handle `OPTIONS` yourself before the wrapper (allow headers `authorization, apikey, x-client-info, content-type`, method POST) and send `Access-Control-Allow-Origin` only when the request origin is in secret `ALLOWED_ORIGINS` (comma list: Vercel URL, `http://localhost:3000`); the wrapper's own default is `*`.
- Compute bound: only an idea's author can trigger it, at most once per idea version per 30 s, and idea writes are rate-limited in Postgres.

### 2.7 Join flow
1. `/join`: if `supabase.auth.getUser()` has no user, `signInAnonymously()` (anonymous users get the `authenticated` role).
2. `rpc('join_session', {p_code: upper, spaces stripped, p_username})`. In the RPC, in order: per-user failed attempts in 10 min >= 10 or per-IP >= 1000 (was 100, raised by D11 / review C3) gives `rate_limited` (IP = first `x-forwarded-for` entry from `current_setting('request.headers', true)`, best effort because it can be spoofed; Supabase Auth also caps anonymous sign-ins per IP); unknown code gives `invalid_code` and logs a failed event; `ended_at` set or phase results gives `session_closed`; caller is host or already a participant: ok (name unchanged); bad name: `invalid_username`; unique clash on `lower(username)`: `username_taken`; else insert participant.
3. Redirect to `/s/<session_id>` (host goes to `/host/<id>`).

## 3. Server-authoritative timers
- Columns: `phase, phase_started_at, phase_ends_at, paused_remaining_ms` (null = running). Merging lasts a fixed 4 s (`phase_ends_at = now() + 4 s`).
- Client clock: offset = `server_now - (t0 + t1) / 2` around each `get_session_state` call (keep the sample with the lowest round trip). Remaining ms = `paused_remaining_ms ?? max(0, Date.parse(phase_ends_at) - (Date.now() + offset))`. Pure function in `lib/time.ts`. Clients only display it.
- `advance_phase(p_session_id, p_from)`: `select ... for update` on the session row; not member: `not_member`; ended: return state; `phase <> p_from`: return state unchanged (idempotent no-op, so the second of two parallel callers does nothing). Non-host allowed only when `p_from <> 'lobby'`, not paused and `now() >= phase_ends_at`, else `not_host`. Transitions: lobby to solo (ends = now() + solo_seconds), solo to merging (4 s), merging to team (runs `private.cluster_session` in the same transaction, ends = now() + team_seconds), team to results (ends null). Every transition clears `paused_remaining_ms`. There is no target-phase argument, so nothing can move backward or skip a step.
- Who calls it: the host screen when remaining hits 0 (and the Skip button any time); each participant client 2 s plus 0 to 2 s random jitter after 0, as fallback if the host screen sleeps.

## 4. Merge
- Embed on insert, not at merge time: about 150 small calls spread over the solo minutes stay far inside the Edge Function limits (2 s CPU, 150 s wall per worker) and keep any network call off the merge path. Client calls `embed-idea` fire-and-forget after `add_idea` and after `update_idea`. Ideas still unembedded when merging ends become their own group, so a slow or failed function degrades quality, never the demo. The 4 s merging phase lets late calls land (claim and save accept phase merging).
- `private.cluster_session(s)` (greedy, deterministic): for each idea ordered by `created_at, id`, find the nearest already-placed idea in this session by cosine distance (`operator(extensions.<=>)`); if `1 - distance >= merge_threshold`, add to its group, else open a new group. Unembedded ideas always open a group. Then per group: `rep_text` = shortest body (tie: earliest), `author_count` = count(distinct author_id), `idea_count`; `idea_group_members.author_name` = participant username, or null when anonymous.
- Note size (Track B): `size = BASE * min(1 + 0.35 * (author_count - 1), 2.4)`, BASE 140 px on the host screen, 96 px on phones (cap 1.8). Placement: sort by author_count desc, then vote_total desc; golden-angle spiral from the centre (r = k * sqrt(i), angle = i * 137.5 deg).
- Risk: gte-small is English-only and 0.85 is untested on it. Before the demo, the boss tries 6 sample ideas; the threshold is a session column, tunable in SQL without a redeploy.

## 5. Track B: routes and components (mobile-first participant, big-screen host)

| Route | Who | Calls |
|---|---|---|
| `/` | anyone | links: Host a session, Join |
| `/join` (`?code=` prefill) | participant | `signInAnonymously`, `join_session` |
| `/host/new` | host | `signInAnonymously`, `create_session` |
| `/host/[id]` | host, projector (>= 1280 px, readable at 5 m) | `get_session_state`, `session_participants`, `board_groups`, `ideas_visible`, `advance_phase`, `pause_timer`, `resume_timer`, `adjust_timer` (+/-60), `end_session`, channel |
| `/s/[id]` | participant, phone (360 px first) | `get_session_state`, `ideas` (own), `add_idea`, `update_idea`, `delete_idea`, `functions.invoke('embed-idea')`, `board_groups`, `ideas_visible`, `cast_vote`, `retract_vote`, `advance_phase` (fallback), channel |

Non-member on `/s/[id]` goes to `/join`; host on `/s/[id]` goes to `/host/[id]`. Route params are async in Next 16; read `AGENTS.md` and `node_modules/next/dist/docs/` before writing routes.

Components: `useSession(id)` hook (state, offset, channel, presence, refetch, poll, auto-advance) · `Timer` · `HostControls` · `JoinCodeBanner` · `ParticipantList` · `IdeaInput` (Enter adds, 280 counter) · `SoloBoard` (own notes, edit, delete) · `IdeaCounter` · `MergingTransition` ("Merging ideas...", notes converge) · `TeamBoard` (spiral on host, scaled grid on phone, Framer Motion `layout` + spring) · `StickyNote` · `GroupSheet` ("see all N versions", names only if not anonymous) · `VoteDots` + votes remaining · `Results` (sort vote_total desc, author_count desc, top 3 highlighted). Scenes switch with `AnimatePresence` keyed by phase (solo notes scatter/zoom out, team notes pop in staggered). Every scene has empty, loading and error states. All user text as plain React text, never `dangerouslySetInnerHTML`; error codes mapped to friendly text in `lib/errors.ts`; no `console.log`.

## 6. Security requirements in scope, each with the test that proves it
SQL tests in `supabase/tests/`, each file `begin; ... rollback;` run in the SQL editor (D4). Seed users with `insert into auth.users (id, aud, role) values (...)`; act as a user with `set local role authenticated` plus `select set_config('request.jwt.claims', json_build_object('sub', <uuid>, 'role', 'authenticated')::text, true)`; `reset role` for setup steps; assert with `DO` blocks (`assert`, or `exception when others` checking `sqlerrm` for the expected code). `now()` is fixed inside the transaction, so set timestamps relative to it.

| Requirement | Test (file: what must hold) |
|---|---|
| RLS on every table, no `using (true)` | `01_catalog`: no table in public/private with `relrowsecurity = false`; no row in `pg_policies` (public) with qual `true`; no public table in publication `supabase_realtime` |
| Views are security_invoker | `01_catalog`: every view in public has `security_invoker=true` in `reloptions` |
| SECURITY DEFINER hygiene | `01_catalog`: every `prosecdef` function in public/private has `search_path=""` in `proconfig`; `has_function_privilege('anon', ...)` false for all of them; internal helpers not executable by authenticated |
| Role x table matrix (D1) | `02_rls_matrix`: host H, participants A and B, outsider X, role anon. In solo and in team: sessions H1 A1 X0; participants H2 A2 X0; ideas H0, A own only, X0; groups/members/views solo 0, team n for H and A, X0; votes own only; idea_embeddings permission denied for all; anon permission denied on every table; after deleting A's participant row A sees 0 sessions |
| Solo-phase privacy | `03_attacks`: in solo, A reads ideas where author_id <> A: 0 rows; A reads idea_groups and board_groups: 0; A reads idea_embeddings: permission denied; `claim_idea_embedding(B's idea)` as A: null |
| Anonymous mode | `03_attacks`: anonymous session after merge: all `ideas_visible.author_name` null; no column named author_id or user_id in `ideas_visible`, `board_groups`, `idea_group_members`; `get_session_state` has no author keys. Non-anonymous session: names present |
| Host-only RPCs | `03_attacks`: as A, `pause_timer`, `resume_timer`, `adjust_timer`, `end_session`, `advance_phase(S,'lobby')` raise `not_host`; `update sessions set phase='team'` raises permission denied |
| Phase order, exactly once | `03_attacks`: in solo, `advance_phase(S,'team')` leaves phase solo; A calling `advance_phase(S,'solo')` before ends_at: `not_host`, after (ends_at set to past): moves; calling `advance_phase(S,'merging')` twice creates groups once (count unchanged) |
| Vote limit + team only | `03_attacks`: votes_per_user 3: 3 casts ok, 4th `vote_limit`; cast in solo `wrong_phase`; retract then cast again ok. Parallel: `vote_race.mjs` (Node, publishable key from `.env.local`, `node --env-file=.env.local supabase/tests/vote_race.mjs`): 3 anonymous users; host creates, voter joins and adds ideas, host skips to team, voter fires 20 `cast_vote` with `Promise.all`: exactly 3 succeed and `vote_total` = 3 |
| Private Realtime channels | `01_catalog`: SELECT and INSERT policies exist on `realtime.messages`, INSERT allows only `presence`; `03_attacks`: `private.can_use_topic('session:'||S)` true for A, false for X and for `'session:garbage'`. Live: in `vote_race.mjs` the outsider's subscribe to `session:<id>` never reaches SUBSCRIBED, and its `get_session_state` raises `not_member` |
| Input CHECKs | `03_attacks`: `add_idea` with 281 chars `invalid_input`; direct insert of a 281-char body as postgres fails the CHECK; usernames `a`, 25 chars, `<b>x</b>` give `invalid_username`; `adjust_timer(S, 9999)` `invalid_input` |
| Own data, right phase | `03_attacks`: A `update_idea`/`delete_idea` on B's idea: `not_found`; A edits own idea in team: `wrong_phase` |
| Join safety | `03_attacks`: code matches the alphabet regex; 10 wrong codes then the right one: `rate_limited`; same username in other case: `username_taken`; join after `end_session`: `session_closed` |
| Merge correctness | `04_merge`: two authors with identical vectors + one orthogonal + one unembedded give 3 groups, merged one author_count 2, rep_text = shorter body |

## 7. Task split (both tracks start now, in this order)
**Track A (database).** A1 `supabase/migrations/20261209120000_schema.sql`: extensions, schema private, tables, checks, indexes, RLS on, revokes. A2 `..._policies.sql`: private helpers, SELECT policies, views, realtime.messages policies. A3 `..._rpcs.sql`: `create_session`, `join_session`, `get_session_state` first (hand to boss to apply: unblocks Track B's lobby), then `advance_phase` + timer RPCs + `end_session`, idea RPCs, embedding RPCs, `cluster_session`, votes, broadcast triggers. Use `create or replace` and `drop policy if exists` so files can be re-applied. A4 `supabase/functions/embed-idea/index.ts`. A5 tests `01_catalog.sql`, `02_rls_matrix.sql`, `03_attacks.sql`, `04_merge.sql`, `vote_race.mjs`.

**Track B (app).** B1 TypeScript conversion (D2): `tsconfig.json`, `.js` to `.tsx`/`.ts` (incl. `proxy.ts`, `lib/supabase/*`), remove `jsconfig.json`, `npm run build` passes; add `motion` (MIT, pinned exact, import `motion/react`) and a LICENSES.md row. B2 `lib/types.ts` (SessionState, Group, VisibleIdea, error codes from 2.4) and `lib/api.ts` (one function per RPC/view/invoke above) plus `lib/api.mock.ts` with the same exports, picked by `NEXT_PUBLIC_API_MOCK=1`. B3 `lib/time.ts` + `useSession`. B4 `/`, `/join`, `/host/new`. B5 lobby (host + participant). B6 solo. B7 merging + team board + voting. B8 results. B9 basic headers in `next.config.ts` (`X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, HSTS). B10 mock off, 3-browser run on the real backend.
Mock until Track A lands: everything behind `lib/api.ts`. The mock keeps an in-memory session on a fake server clock that walks lobby to results, returns 4 sample groups with author_count 1, 1, 2, 4 (one anonymous, one with names), enforces the vote limit, and emits `state`/`votes` events from a local emitter. `embed-idea` is a no-op in the mock.

**Boss (dashboard, D4).** Enable anonymous sign-ins; set the anonymous sign-in rate limit (Q3); Realtime settings: turn off "Allow public access"; apply A1 to A3 in the SQL editor; deploy `embed-idea` with secret `ALLOWED_ORIGINS`; run the tests; run Security Advisor (expected and accepted: lint 0029 "authenticated can execute SECURITY DEFINER" on the public RPCs, since they are the API and check `auth.uid()` themselves).

## 8. Open questions for the owner, and the D1 reading
- **Q1** Host signs in anonymously too (no magic link): closing that browser loses host control. OK for v1? (Assumed yes.)
- **Q2** gte-small handles English only. Will the audience write in Latvian? If yes, merging will be weak; assumed: the demo prompt is in English.
- **Q3** Supabase caps anonymous sign-ins at 30 per hour per IP by default, and a venue Wi-Fi is often one IP. Raise it (e.g. 300/hour) for the session day, with CAPTCHA cut? (Assumed yes.)
- **Q4** Vercel production URL for `ALLOWED_ORIGINS` (TBD, colleague).
- **Q5** Confirm the D1 reading below, or paste the missing text.

**D1 reading used.** Lines 62 to 64: the data-model sentence ends after "add an HNSW index on `embedding`", and a UX section starts "participants are on a phone and hosts will project the board on a big screen": so mobile-first participant view, projector-sized host view. Lines 127 to 128: "for each table and phase, test as host, as participant, as a non-member and as an anonymous (signed-out) client, plus attack tests where a participant tries to vote over the limit, change the phase as a non-host, read another user's solo ideas, de-anonymise authors, and subscribe to another session's channel": implemented as `02_rls_matrix` + `03_attacks`.

## Sources
- Private channels, `realtime.messages` policies, `realtime.topic()`, "Allow public access", per-connection cache: https://supabase.com/docs/guides/realtime/authorization
- `realtime.send(payload, event, topic, private)`, `setAuth()` before private channels: https://supabase.com/docs/guides/realtime/broadcast and https://supabase.com/docs/guides/realtime/subscribing-to-database-changes
- `Supabase.ai.Session('gte-small')`, `run(..., {mean_pool, normalize})`: https://supabase.com/docs/guides/functions/ai-models ; gte-small MIT, 384 dims, English only: https://huggingface.co/thenlper/gte-small
- Edge Function limits (2 s CPU, 150 s wall, 256 MB): https://supabase.com/docs/guides/functions/limits ; `withSupabase` from `npm:@supabase/server@1`: https://supabase.com/docs/guides/functions/auth ; CORS preflight: https://supabase.com/docs/guides/functions/cors
- Anonymous sign-ins (authenticated role, 30/hour/IP default, CAPTCHA advice): https://supabase.com/docs/guides/auth/auth-anonymous
- security_invoker views, `search_path = ''`, `(select auth.uid())`: https://supabase.com/docs/guides/database/postgres/row-level-security ; `request.headers` / x-forwarded-for: https://supabase.com/docs/guides/api/securing-your-api (spoofable: https://github.com/orgs/supabase/discussions/34647)
- Lint 0028/0029 scope (exposed schemas only; private schema for RLS helpers): https://www.guardlayer.io/blog/supabase-public-can-execute-security-definer-function (third party)
