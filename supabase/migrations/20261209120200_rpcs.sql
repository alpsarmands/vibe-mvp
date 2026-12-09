-- A3 rpcs: every write path of the app, the clustering, the broadcast triggers and the function privileges.
-- Spec: docs/handoffs/01_spec.md section 2.4, 2.5, 3, 4. Needs A1 and A2 applied first.
-- Re-runnable: create or replace, drop trigger if exists.
--
-- Rules every function here follows:
--   * SECURITY DEFINER with search_path = '' and fully qualified names (public., private., extensions., auth.).
--   * Input is validated first, so a CHECK-constraint message never reaches the client.
--   * Only these error codes are ever raised: not_member, not_host, wrong_phase, session_ended,
--     invalid_input, rate_limited, vote_limit, not_found.
--   * Rows are locked where the spec says so: the session row (FOR NO KEY UPDATE) for host and phase
--     changes, the caller's own session_participants row (FOR UPDATE) for idea and vote writes.
--
-- The file has two parts. PART 1 is enough for the lobby (create, join, read state) and can be applied
-- on its own: copy everything above the line "PART 2". PART 2 needs PART 1.

-- =============================================================================
-- PART 1: helpers for the lobby, create_session, join_session, get_session_state
-- =============================================================================

-- Hash of the first x-forwarded-for entry, or null. Best effort only: the header can be spoofed.
-- The hash (not the address) is what gets stored in private.rate_events.
create or replace function private.client_ip()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_raw text := nullif(current_setting('request.headers', true), '');
  v_first text;
begin
  if v_raw is null then
    return null;
  end if;
  v_first := nullif(btrim(split_part(coalesce(v_raw::json ->> 'x-forwarded-for', ''), ',', 1)), '');
  if v_first is null then
    return null;
  end if;
  return md5(v_first);
exception when others then
  return null;
end;
$$;

-- Counts the caller's events of this kind in the window; if under the limit, logs one and returns true.
-- The advisory lock serialises the caller's parallel requests, so 100 parallel calls cannot all pass the count.
create or replace function private.rate_ok(p_kind text, p_max int, p_window interval, p_ip text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_n int;
begin
  if v_uid is null then
    return false;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('rate:' || p_kind || ':' || v_uid::text, 0));
  delete from private.rate_events
   where kind = p_kind and user_id = v_uid and created_at < now() - interval '1 day';
  select count(*) into v_n from private.rate_events
   where kind = p_kind and user_id = v_uid and created_at > now() - p_window;
  if v_n >= p_max then
    return false;
  end if;
  insert into private.rate_events (kind, user_id, ip) values (p_kind, v_uid, p_ip);
  return true;
end;
$$;

-- SessionState (spec 2.4). Internal: callers have already checked membership. Contains no author or user ids.
create or replace function private.session_state(p_session_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', s.id,
    'title', s.title,
    'prompt', s.prompt,
    'join_code', s.join_code,
    'anonymous', s.anonymous,
    'votes_per_user', s.votes_per_user,
    'solo_seconds', s.solo_seconds,
    'team_seconds', s.team_seconds,
    'phase', s.phase,
    'phase_started_at', s.phase_started_at,
    'phase_ends_at', s.phase_ends_at,
    'paused_remaining_ms', s.paused_remaining_ms,
    'ended_at', s.ended_at,
    'is_host', (s.host_id = (select auth.uid())),
    'idea_count', (select count(*) from public.ideas i where i.session_id = s.id),
    'participant_count', (select count(*) from public.session_participants p where p.session_id = s.id),
    'my_votes_left', greatest(
      s.votes_per_user - (select count(*) from public.votes v
                          where v.session_id = s.id and v.user_id = (select auth.uid())),
      0),
    'server_now', clock_timestamp()
  )
  from public.sessions s
  where s.id = p_session_id;
$$;

-- create_session: host_id = caller. Code from 6 random bytes, byte % 32 into the 32-char alphabet
-- (256 is a multiple of 32, so no bias). Retries on a unique clash. 5 per hour per user.
create or replace function public.create_session(
  p_title text,
  p_prompt text,
  p_solo_seconds int,
  p_team_seconds int,
  p_votes_per_user int,
  p_anonymous boolean,
  p_merge_threshold real default 0.90
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_title text := btrim(coalesce(p_title, ''), E' \t\r\n');
  v_prompt text := btrim(coalesce(p_prompt, ''), E' \t\r\n');
  v_threshold real := coalesce(p_merge_threshold, 0.90);
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  v_code text;
  v_id uuid;
  v_tries int := 0;
  i int;
begin
  if v_uid is null then
    raise exception 'not_member';
  end if;
  if char_length(v_title) not between 1 and 80
     or char_length(v_prompt) not between 1 and 200
     or p_solo_seconds is null or p_solo_seconds not between 30 and 1800
     or p_team_seconds is null or p_team_seconds not between 30 and 1800
     or p_votes_per_user is null or p_votes_per_user not between 1 and 10
     or p_anonymous is null
     or v_threshold::numeric not between 0.5 and 0.99 then
    raise exception 'invalid_input';
  end if;
  if not private.rate_ok('create_session', 5, interval '1 hour', private.client_ip()) then
    raise exception 'rate_limited';
  end if;

  loop
    v_tries := v_tries + 1;
    v_bytes := extensions.gen_random_bytes(6);
    v_code := '';
    for i in 0..5 loop
      v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
    end loop;
    begin
      insert into public.sessions
        (host_id, title, prompt, join_code, anonymous, solo_seconds, team_seconds, votes_per_user, merge_threshold)
      values
        (v_uid, v_title, v_prompt, v_code, p_anonymous, p_solo_seconds, p_team_seconds, p_votes_per_user, v_threshold)
      returning id into v_id;
      exit;
    exception when unique_violation then
      -- a clash on join_code: draw again. 10 clashes in a row cannot happen in practice (32^6 codes).
      if v_tries >= 10 then
        raise exception 'invalid_input';
      end if;
    end;
  end loop;

  return jsonb_build_object('session_id', v_id, 'join_code', v_code);
end;
$$;

-- join_session: returns, never raises, for the expected failures, so the failed-attempt row is kept.
-- Order (spec 2.7): rate limit, code, closed, host or already in, name checks, insert.
create or replace function public.join_session(p_code text, p_username text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_ip text := private.client_ip();
  v_code text;
  v_name text;
  v_s public.sessions;
  v_fail_user int;
  v_fail_ip int := 0;
begin
  if v_uid is null then
    raise exception 'not_member';
  end if;

  -- one join attempt at a time per user: parallel guesses cannot slip past the failure count
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('join:' || v_uid::text, 0));

  select count(*) into v_fail_user from private.rate_events
   where kind = 'join_fail' and user_id = v_uid and created_at > now() - interval '10 minutes';
  if v_ip is not null then
    select count(*) into v_fail_ip from private.rate_events
     where kind = 'join_fail' and ip = v_ip and created_at > now() - interval '10 minutes';
  end if;
  -- Per user: 10 failures in 10 minutes. Per IP: 1000 (was 100, review C3: one attendee with 10 accounts could
  -- lock a whole venue Wi-Fi out). The per-user cap is the real guard against code guessing; the IP cap is a backstop.
  if v_fail_user >= 10 or v_fail_ip >= 1000 then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;

  v_code := upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g'));
  if v_code !~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$' then
    insert into private.rate_events (kind, user_id, ip) values ('join_fail', v_uid, v_ip);
    return jsonb_build_object('ok', false, 'error', 'invalid_code');
  end if;

  select * into v_s from public.sessions where join_code = v_code;
  if not found then
    insert into private.rate_events (kind, user_id, ip) values ('join_fail', v_uid, v_ip);
    return jsonb_build_object('ok', false, 'error', 'invalid_code');
  end if;

  if v_s.ended_at is not null or v_s.phase = 'results' then
    return jsonb_build_object('ok', false, 'error', 'session_closed');
  end if;

  -- the host, or someone already in: ok, name unchanged
  if v_s.host_id = v_uid
     or exists (select 1 from public.session_participants sp
                where sp.session_id = v_s.id and sp.user_id = v_uid) then
    return jsonb_build_object('ok', true, 'session_id', v_s.id);
  end if;

  v_name := btrim(coalesce(p_username, ''));   -- same character set and length as the table CHECK
  if v_name !~ '^[A-Za-z0-9ĀČĒĢĪĶĻŅŠŪŽāčēģīķļņšūž _.-]{2,24}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid_username');
  end if;
  if exists (select 1 from public.session_participants sp
             where sp.session_id = v_s.id and lower(sp.username) = lower(v_name)) then
    return jsonb_build_object('ok', false, 'error', 'username_taken');
  end if;

  begin
    insert into public.session_participants (session_id, user_id, username)
    values (v_s.id, v_uid, v_name)
    on conflict (session_id, user_id) do nothing;
  exception when unique_violation then
    -- two people picked the same name at the same moment
    return jsonb_build_object('ok', false, 'error', 'username_taken');
  end;

  return jsonb_build_object('ok', true, 'session_id', v_s.id);
end;
$$;

-- get_session_state: any member. An unknown session gives the same answer as "not a member".
create or replace function public.get_session_state(p_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or p_session_id is null or not private.is_member(p_session_id) then
    raise exception 'not_member';
  end if;
  return private.session_state(p_session_id);
end;
$$;

-- Function privileges for PART 1 on its own (the same pass runs again at the very end of PART 2, which
-- covers everything): a new function is executable by PUBLIC and anon until it is revoked.
do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as sig, n.nspname as schema_name, p.proname as fn_name,
           (p.prorettype = 'event_trigger'::regtype) as is_event_trigger
      from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'private')
       and p.prokind = 'f'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
    -- Event trigger functions (Supabase's public.rls_auto_enable) cannot be called through the API: no grant (review N2).
    if (r.schema_name = 'public' and not r.is_event_trigger)
       or r.fn_name in ('is_member', 'can_see_board', 'can_use_topic') then
      execute format('grant execute on function %s to authenticated', r.sig);
    end if;
  end loop;
end;
$$;

-- =============================================================================
-- PART 2: phases, timers, ideas, embeddings, clustering, votes, broadcasts, privileges
-- =============================================================================

-- Locks the caller's own participant row (serialises that user's writes) or raises not_member.
create or replace function private.lock_participant(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.session_participants sp
   where sp.session_id = p_session_id and sp.user_id = (select auth.uid())
   for update;
  if not found then
    raise exception 'not_member';
  end if;
end;
$$;

-- Loads the session row locked FOR NO KEY UPDATE for a host action: not_member, then not_host.
-- (NO KEY UPDATE, not UPDATE: foreign-key checks of joins and votes are not blocked while it is held.)
create or replace function private.lock_session_for_host(p_session_id uuid)
returns public.sessions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_s public.sessions;
begin
  if v_uid is null or p_session_id is null or not private.is_member(p_session_id) then
    raise exception 'not_member';
  end if;
  select * into v_s from public.sessions where id = p_session_id for no key update;
  if not found then
    raise exception 'not_member';
  end if;
  if v_s.host_id <> v_uid then
    raise exception 'not_host';
  end if;
  return v_s;
end;
$$;

-- ---------------------------------------------------------------------------
-- Clustering (spec 4). Greedy and deterministic: ideas in (created_at, id) order; each embedded idea
-- joins the group of its nearest already-placed idea when cosine similarity >= merge_threshold,
-- otherwise opens a new group. Unembedded ideas always open their own group.
-- Re-runnable for one session: it starts by deleting that session's groups.
-- ---------------------------------------------------------------------------
create or replace function private.cluster_session(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_threshold numeric;
  v_anonymous boolean;
  r record;
  v_group uuid;
  v_dist double precision;
begin
  select s.merge_threshold::numeric, s.anonymous into v_threshold, v_anonymous
    from public.sessions s where s.id = p_session_id;
  if not found then
    return;
  end if;

  delete from public.idea_groups where session_id = p_session_id;   -- members and votes cascade

  for r in
    select i.id as idea_id, i.body, p.username, e.embedding
    from public.ideas i
    left join public.idea_embeddings e on e.idea_id = i.id
    left join public.session_participants p on p.session_id = i.session_id and p.user_id = i.author_id
    where i.session_id = p_session_id
    order by i.created_at, i.id
  loop
    v_group := null;
    v_dist := null;
    if r.embedding is not null then
      -- Exact nearest neighbour among the ideas placed so far. The "+ 0" is deliberate: it stops the
      -- planner from using the HNSW index here, which is approximate and would drop rows of this
      -- session behind other sessions' rows. Order by id as a tie-break keeps the result deterministic.
      select m.group_id, (e2.embedding operator(extensions.<=>) r.embedding)
        into v_group, v_dist
      from public.idea_group_members m
      join public.idea_embeddings e2 on e2.idea_id = m.idea_id
      where m.session_id = p_session_id
      order by ((e2.embedding operator(extensions.<=>) r.embedding) + 0), m.idea_id
      limit 1;
      -- NaN (a zero vector) is "bigger" than every number in Postgres: never let it merge.
      if v_group is not null
         and (v_dist = 'NaN'::double precision or round((1 - v_dist)::numeric, 6) < v_threshold) then
        v_group := null;
      end if;
    end if;

    if v_group is null then
      insert into public.idea_groups (session_id, rep_text, author_count, idea_count)
      values (p_session_id, r.body, 1, 1)       -- placeholder counts, fixed in the update below
      returning id into v_group;
    end if;

    insert into public.idea_group_members (group_id, idea_id, session_id, body, author_name)
    values (v_group, r.idea_id, p_session_id, r.body, case when v_anonymous then null else r.username end);
  end loop;

  -- per group: rep_text = shortest body among those with at least 3 letters or digits (review C2, D11),
  -- or the shortest body if none has that many; tie: earliest. author_count = distinct authors.
  -- The first sort key is false for a body with 3 or more [[:alnum:]] characters, so those sort first.
  update public.idea_groups g
     set rep_text = x.rep_text, author_count = x.author_count, idea_count = x.idea_count
    from (
      select m.group_id,
             count(*)::int as idea_count,
             count(distinct i.author_id)::int as author_count,
             (array_agg(m.body order by
                          (char_length(regexp_replace(m.body, '[^[:alnum:]]', '', 'g')) < 3),
                          char_length(m.body), i.created_at, i.id))[1] as rep_text
        from public.idea_group_members m
        join public.ideas i on i.id = m.idea_id
       where m.session_id = p_session_id
       group by m.group_id
    ) x
   where g.id = x.group_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Phases (spec 3). The only way a phase moves. There is no target argument, so nothing can skip
-- a step or go backwards, and the second of two parallel callers finds phase <> p_from and does nothing.
-- ---------------------------------------------------------------------------
create or replace function public.advance_phase(p_session_id uuid, p_from text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_s public.sessions;
  v_is_host boolean;
begin
  if v_uid is null or p_session_id is null then
    raise exception 'not_member';
  end if;
  if p_from is null or p_from not in ('lobby', 'solo', 'merging', 'team', 'results') then
    raise exception 'invalid_input';
  end if;
  if not private.is_member(p_session_id) then
    raise exception 'not_member';
  end if;

  select * into v_s from public.sessions where id = p_session_id for no key update;
  if not found then
    raise exception 'not_member';
  end if;
  v_is_host := (v_s.host_id = v_uid);

  -- leaving the lobby is the host's call, whatever phase the session is in now
  if p_from = 'lobby' and not v_is_host then
    raise exception 'not_host';
  end if;

  -- ended, stale caller (phase already moved) or nothing after results: no-op, return the real state
  if v_s.ended_at is not null or v_s.phase <> p_from or p_from = 'results' then
    return private.session_state(v_s.id);
  end if;

  -- a participant may only move a phase whose running timer has expired (fallback if the host screen sleeps)
  if not v_is_host
     and (v_s.paused_remaining_ms is not null or v_s.phase_ends_at is null or now() < v_s.phase_ends_at) then
    raise exception 'not_host';
  end if;

  if v_s.phase = 'lobby' then
    update public.sessions
       set phase = 'solo', phase_started_at = now(),
           phase_ends_at = now() + v_s.solo_seconds * interval '1 second',
           paused_remaining_ms = null
     where id = v_s.id;
  elsif v_s.phase = 'solo' then
    update public.sessions
       set phase = 'merging', phase_started_at = now(),
           phase_ends_at = now() + interval '4 seconds',
           paused_remaining_ms = null
     where id = v_s.id;
  elsif v_s.phase = 'merging' then
    perform private.cluster_session(v_s.id);      -- same transaction as the phase change
    update public.sessions
       set phase = 'team', phase_started_at = now(),
           phase_ends_at = now() + v_s.team_seconds * interval '1 second',
           paused_remaining_ms = null
     where id = v_s.id;
  elsif v_s.phase = 'team' then
    update public.sessions
       set phase = 'results', phase_started_at = now(), phase_ends_at = null,
           paused_remaining_ms = null
     where id = v_s.id;
  end if;

  return private.session_state(v_s.id);
end;
$$;

create or replace function public.pause_timer(p_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_s public.sessions;
begin
  v_s := private.lock_session_for_host(p_session_id);
  if v_s.ended_at is not null then
    raise exception 'session_ended';
  end if;
  if v_s.phase not in ('solo', 'team') then
    raise exception 'wrong_phase';
  end if;
  if v_s.paused_remaining_ms is null then
    update public.sessions
       set paused_remaining_ms = least(greatest(
             (extract(epoch from (phase_ends_at - now())) * 1000)::bigint, 0), 3600000)::int
     where id = v_s.id;
  end if;
  return private.session_state(v_s.id);
end;
$$;

create or replace function public.resume_timer(p_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_s public.sessions;
begin
  v_s := private.lock_session_for_host(p_session_id);
  if v_s.ended_at is not null then
    raise exception 'session_ended';
  end if;
  if v_s.phase not in ('solo', 'team') then
    raise exception 'wrong_phase';
  end if;
  if v_s.paused_remaining_ms is not null then
    update public.sessions
       set phase_ends_at = now() + v_s.paused_remaining_ms * interval '1 millisecond',
           paused_remaining_ms = null
     where id = v_s.id;
  end if;
  return private.session_state(v_s.id);
end;
$$;

-- delta in -600..600 seconds. The remaining time is capped at 1 hour (my default, keeps the int column safe).
create or replace function public.adjust_timer(p_session_id uuid, p_delta_seconds int)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_s public.sessions;
begin
  if p_delta_seconds is null or p_delta_seconds not between -600 and 600 then
    raise exception 'invalid_input';
  end if;
  v_s := private.lock_session_for_host(p_session_id);
  if v_s.ended_at is not null then
    raise exception 'session_ended';
  end if;
  if v_s.phase not in ('solo', 'team') then
    raise exception 'wrong_phase';
  end if;
  if v_s.paused_remaining_ms is not null then
    update public.sessions
       set paused_remaining_ms = least(greatest(v_s.paused_remaining_ms + p_delta_seconds * 1000, 0), 3600000)
     where id = v_s.id;
  else
    update public.sessions
       set phase_ends_at = least(
             greatest(now(), v_s.phase_ends_at + p_delta_seconds * interval '1 second'),
             now() + interval '1 hour')
     where id = v_s.id;
  end if;
  return private.session_state(v_s.id);
end;
$$;

-- Kills the join code and all writes. In the team phase the results open (spec 2.4).
create or replace function public.end_session(p_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_s public.sessions;
begin
  v_s := private.lock_session_for_host(p_session_id);
  if v_s.ended_at is null then
    update public.sessions
       set ended_at = now(),
           phase = case when v_s.phase = 'team' then 'results' else v_s.phase end,
           phase_started_at = case when v_s.phase = 'team' then now() else v_s.phase_started_at end,
           phase_ends_at = case when v_s.phase = 'team' then null else v_s.phase_ends_at end,
           paused_remaining_ms = case when v_s.phase = 'team' then null else v_s.paused_remaining_ms end
     where id = v_s.id;
  end if;
  return private.session_state(v_s.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Ideas (solo phase). Participants only (the host is not a participant, see questions.md QA1).
-- ---------------------------------------------------------------------------
create or replace function public.add_idea(p_session_id uuid, p_body text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_body text := btrim(coalesce(p_body, ''), E' \t\r\n');
  v_s public.sessions;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not_member';
  end if;
  if p_session_id is null or char_length(v_body) not between 1 and 280 then
    raise exception 'invalid_input';
  end if;
  -- Review N3: no zero-width, bidi-control or other invisible control characters (U+200B-200F, U+202A-202E,
  -- U+2060-2069, U+FEFF, C0 and C1 controls). Tab, CR and LF stay allowed, as before. E'' turns \u escapes into characters.
  if v_body ~ E'[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]' then
    raise exception 'invalid_input';
  end if;
  perform private.lock_participant(p_session_id);
  -- FOR SHARE: a phase change waits for writes already in flight and the other way round
  select * into v_s from public.sessions where id = p_session_id for share;
  if v_s.ended_at is not null then
    raise exception 'session_ended';
  end if;
  if v_s.phase <> 'solo' then
    raise exception 'wrong_phase';
  end if;
  -- 30 idea writes per minute per user (the advisory lock inside rate_ok also serialises this user)
  if not private.rate_ok('idea_write', 30, interval '1 minute', private.client_ip()) then
    raise exception 'rate_limited';
  end if;
  -- 50 ideas per user per session
  if (select count(*) from public.ideas i
       where i.session_id = p_session_id and i.author_id = v_uid) >= 50 then
    raise exception 'rate_limited';
  end if;
  -- My default, not in the spec: at most 1000 ideas per session, so the greedy clustering stays far
  -- inside the 8 s statement timeout of the authenticated role.
  if (select count(*) from public.ideas i where i.session_id = p_session_id) >= 1000 then
    raise exception 'rate_limited';
  end if;

  insert into public.ideas (session_id, author_id, body)
  values (p_session_id, v_uid, v_body)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.update_idea(p_idea_id uuid, p_body text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_body text := btrim(coalesce(p_body, ''), E' \t\r\n');
  v_sid uuid;
  v_s public.sessions;
begin
  if v_uid is null then
    raise exception 'not_member';
  end if;
  if p_idea_id is null or char_length(v_body) not between 1 and 280 then
    raise exception 'invalid_input';
  end if;
  -- Review N3: same invisible-character rule as add_idea.
  if v_body ~ E'[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]' then
    raise exception 'invalid_input';
  end if;
  select i.session_id into v_sid from public.ideas i where i.id = p_idea_id and i.author_id = v_uid;
  if not found then
    raise exception 'not_found';              -- also for someone else's idea: no difference is visible
  end if;
  perform private.lock_participant(v_sid);
  select * into v_s from public.sessions where id = v_sid for share;
  if v_s.ended_at is not null then
    raise exception 'session_ended';
  end if;
  if v_s.phase <> 'solo' then
    raise exception 'wrong_phase';
  end if;
  if not private.rate_ok('idea_write', 30, interval '1 minute', private.client_ip()) then
    raise exception 'rate_limited';
  end if;
  -- the BEFORE UPDATE trigger deletes the embedding, clears embed_claimed_at and sets updated_at
  update public.ideas set body = v_body where id = p_idea_id and author_id = v_uid;
  if not found then
    raise exception 'not_found';
  end if;
end;
$$;

create or replace function public.delete_idea(p_idea_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_sid uuid;
  v_s public.sessions;
begin
  if v_uid is null then
    raise exception 'not_member';
  end if;
  if p_idea_id is null then
    raise exception 'invalid_input';
  end if;
  select i.session_id into v_sid from public.ideas i where i.id = p_idea_id and i.author_id = v_uid;
  if not found then
    raise exception 'not_found';
  end if;
  perform private.lock_participant(v_sid);
  select * into v_s from public.sessions where id = v_sid for share;
  if v_s.ended_at is not null then
    raise exception 'session_ended';
  end if;
  if v_s.phase <> 'solo' then
    raise exception 'wrong_phase';
  end if;
  delete from public.ideas where id = p_idea_id and author_id = v_uid;
end;
$$;

-- ---------------------------------------------------------------------------
-- Embeddings (called by the Edge Function with the user's own JWT, never with a secret key).
-- ---------------------------------------------------------------------------
-- Atomic claim: author, phase solo or merging, no embedding yet, no claim in the last 30 s.
-- Returns the body to embed, or null (also when the idea is someone else's: no error, no hint).
create or replace function public.claim_idea_embedding(p_idea_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_body text;
begin
  if v_uid is null then
    raise exception 'not_member';
  end if;
  if p_idea_id is null then
    return null;
  end if;
  update public.ideas i
     set embed_claimed_at = now()
   where i.id = p_idea_id
     and i.author_id = v_uid
     and (i.embed_claimed_at is null or i.embed_claimed_at < now() - interval '30 seconds')
     and not exists (select 1 from public.idea_embeddings e where e.idea_id = i.id)
     and exists (select 1 from public.sessions s
                  where s.id = i.session_id and s.ended_at is null and s.phase in ('solo', 'merging'))
     and exists (select 1 from public.session_participants sp
                  where sp.session_id = i.session_id and sp.user_id = v_uid)
  returning i.body into v_body;
  return v_body;
end;
$$;

-- Stale guard: p_body must still be the idea's current body, else nothing is stored (returns false).
create or replace function public.save_idea_embedding(p_idea_id uuid, p_body text, p_embedding text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_vec extensions.vector(384);
  v_self double precision;
  v_sid uuid;
  v_body text;
begin
  if v_uid is null then
    raise exception 'not_member';
  end if;
  if p_idea_id is null or p_body is null or p_embedding is null or char_length(p_embedding) > 20000 then
    raise exception 'invalid_input';
  end if;
  begin
    v_vec := p_embedding::extensions.vector(384);          -- wrong dimension or garbage: error caught below
  exception when others then
    raise exception 'invalid_input';
  end;
  -- a zero vector has no direction: its cosine distance (even to itself) is NaN
  v_self := v_vec operator(extensions.<=>) v_vec;
  if v_self = 'NaN'::double precision then
    raise exception 'invalid_input';
  end if;

  select i.session_id, i.body into v_sid, v_body
    from public.ideas i
   where i.id = p_idea_id and i.author_id = v_uid
   for update;
  if not found or v_body <> p_body then
    return false;
  end if;
  if not exists (select 1 from public.sessions s
                  where s.id = v_sid and s.ended_at is null and s.phase in ('solo', 'merging'))
     or not exists (select 1 from public.session_participants sp
                     where sp.session_id = v_sid and sp.user_id = v_uid) then
    return false;
  end if;

  insert into public.idea_embeddings (idea_id, session_id, embedding)
  values (p_idea_id, v_sid, v_vec)
  on conflict (idea_id) do update set embedding = excluded.embedding;
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- Votes (team phase). The caller's participant row is locked FOR UPDATE, which serialises one user's
-- parallel requests: count and insert cannot interleave, so the limit holds under 20 parallel calls.
-- vote_total is changed with "+ 1" / "- 1" on the group row (a recount would read a stale snapshot).
-- ---------------------------------------------------------------------------
create or replace function public.cast_vote(p_group_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_sid uuid;
  v_s public.sessions;
  v_used int;
  v_total int;
begin
  if v_uid is null then
    raise exception 'not_member';
  end if;
  if p_group_id is null then
    raise exception 'invalid_input';
  end if;
  select g.session_id into v_sid from public.idea_groups g where g.id = p_group_id;
  if not found then
    raise exception 'not_found';
  end if;
  perform private.lock_participant(v_sid);
  select * into v_s from public.sessions where id = v_sid for share;
  if v_s.ended_at is not null then
    raise exception 'session_ended';
  end if;
  if v_s.phase <> 'team' then
    raise exception 'wrong_phase';
  end if;
  if not private.rate_ok('vote', 60, interval '1 minute', private.client_ip()) then
    raise exception 'rate_limited';
  end if;
  select count(*) into v_used from public.votes v where v.session_id = v_sid and v.user_id = v_uid;
  if v_used >= v_s.votes_per_user then
    raise exception 'vote_limit';
  end if;

  insert into public.votes (session_id, group_id, user_id) values (v_sid, p_group_id, v_uid);
  update public.idea_groups set vote_total = vote_total + 1 where id = p_group_id
  returning vote_total into v_total;

  return jsonb_build_object('group_id', p_group_id, 'vote_total', v_total,
                            'my_votes_left', v_s.votes_per_user - v_used - 1);
end;
$$;

create or replace function public.retract_vote(p_group_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_sid uuid;
  v_s public.sessions;
  v_vote uuid;
  v_used int;
  v_total int;
begin
  if v_uid is null then
    raise exception 'not_member';
  end if;
  if p_group_id is null then
    raise exception 'invalid_input';
  end if;
  select g.session_id into v_sid from public.idea_groups g where g.id = p_group_id;
  if not found then
    raise exception 'not_found';
  end if;
  perform private.lock_participant(v_sid);
  select * into v_s from public.sessions where id = v_sid for share;
  if v_s.ended_at is not null then
    raise exception 'session_ended';
  end if;
  if v_s.phase <> 'team' then
    raise exception 'wrong_phase';
  end if;
  if not private.rate_ok('vote', 60, interval '1 minute', private.client_ip()) then
    raise exception 'rate_limited';
  end if;

  -- take back the newest dot the caller put on this group
  delete from public.votes
   where id = (select v.id from public.votes v
                where v.group_id = p_group_id and v.user_id = v_uid
                order by v.created_at desc, v.id desc
                limit 1)
  returning id into v_vote;
  if v_vote is null then
    raise exception 'not_found';
  end if;
  update public.idea_groups set vote_total = greatest(vote_total - 1, 0) where id = p_group_id
  returning vote_total into v_total;

  select count(*) into v_used from public.votes v where v.session_id = v_sid and v.user_id = v_uid;
  return jsonb_build_object('group_id', p_group_id, 'vote_total', v_total,
                            'my_votes_left', v_s.votes_per_user - v_used);
end;
$$;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------
-- Editing an idea's text invalidates its embedding.
create or replace function private.ideas_before_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.body is distinct from old.body then
    delete from public.idea_embeddings where idea_id = old.id;
    new.embed_claimed_at := null;
    new.updated_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists ideas_body_changed on public.ideas;
create trigger ideas_body_changed
  before update of body on public.ideas
  for each row execute function private.ideas_before_update();

-- Broadcast hints (spec 2.5). They carry no author and no user id. A failed broadcast never fails the
-- write: clients also refetch on focus and poll every 5 s, so the warning is only for the Postgres log.
create or replace function private.broadcast_state()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (old.phase, old.phase_started_at, old.phase_ends_at, old.paused_remaining_ms, old.ended_at)
     is distinct from
     (new.phase, new.phase_started_at, new.phase_ends_at, new.paused_remaining_ms, new.ended_at) then
    perform realtime.send(
      jsonb_build_object(
        'phase', new.phase,
        'phase_started_at', new.phase_started_at,
        'phase_ends_at', new.phase_ends_at,
        'paused_remaining_ms', new.paused_remaining_ms,
        'ended_at', new.ended_at,
        'server_now', clock_timestamp()),
      'state',
      'session:' || new.id::text,
      true);
  end if;
  return null;
exception when others then
  raise warning 'broadcast_state failed (sqlstate %)', sqlstate;
  return null;
end;
$$;

drop trigger if exists sessions_broadcast_state on public.sessions;
create trigger sessions_broadcast_state
  after update on public.sessions
  for each row execute function private.broadcast_state();

create or replace function private.broadcast_idea_count()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sid uuid := case when tg_op = 'DELETE' then old.session_id else new.session_id end;
begin
  perform realtime.send(
    jsonb_build_object('count', (select count(*) from public.ideas i where i.session_id = v_sid)),
    'idea_count',
    'session:' || v_sid::text,
    true);
  return null;
exception when others then
  raise warning 'broadcast_idea_count failed (sqlstate %)', sqlstate;
  return null;
end;
$$;

drop trigger if exists ideas_broadcast_count on public.ideas;
create trigger ideas_broadcast_count
  after insert or delete on public.ideas
  for each row execute function private.broadcast_idea_count();

create or replace function private.broadcast_participants()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sid uuid := case when tg_op = 'DELETE' then old.session_id else new.session_id end;
begin
  perform realtime.send(
    jsonb_build_object('count', (select count(*) from public.session_participants p where p.session_id = v_sid)),
    'participants',
    'session:' || v_sid::text,
    true);
  return null;
exception when others then
  raise warning 'broadcast_participants failed (sqlstate %)', sqlstate;
  return null;
end;
$$;

drop trigger if exists session_participants_broadcast on public.session_participants;
create trigger session_participants_broadcast
  after insert or delete on public.session_participants
  for each row execute function private.broadcast_participants();

create or replace function private.broadcast_votes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform realtime.send(
    jsonb_build_object('group_id', new.id, 'vote_total', new.vote_total),
    'votes',
    'session:' || new.session_id::text,
    true);
  return null;
exception when others then
  raise warning 'broadcast_votes failed (sqlstate %)', sqlstate;
  return null;
end;
$$;

drop trigger if exists idea_groups_broadcast_votes on public.idea_groups;
create trigger idea_groups_broadcast_votes
  after update of vote_total on public.idea_groups
  for each row
  when (old.vote_total is distinct from new.vote_total)
  execute function private.broadcast_votes();

-- ---------------------------------------------------------------------------
-- Function privileges, one pass over both schemas (so no function can be forgotten):
--   public.*  = the API: authenticated yes, anon and public no.
--   private.is_member / can_see_board / can_use_topic: authenticated yes (RLS and Realtime policies run
--     as the caller), anon and public no.
--   every other private.* function (rate_ok, session_state, cluster_session, lock_*, triggers):
--     nobody but the owner; they are only called from inside the SECURITY DEFINER functions above.
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as sig, n.nspname as schema_name, p.proname as fn_name,
           (p.prorettype = 'event_trigger'::regtype) as is_event_trigger
      from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'private')
       and p.prokind = 'f'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
    -- Event trigger functions (Supabase's public.rls_auto_enable) cannot be called through the API: no grant (review N2).
    if (r.schema_name = 'public' and not r.is_event_trigger)
       or r.fn_name in ('is_member', 'can_see_board', 'can_use_topic') then
      execute format('grant execute on function %s to authenticated', r.sig);
    end if;
  end loop;
end;
$$;
