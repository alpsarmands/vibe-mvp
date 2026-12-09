-- 03_attacks.sql: the security rules of spec section 6, one by one, driven through the real RPCs.
-- Run: paste the whole file into the Supabase SQL editor (role postgres) and press Run, after the three
-- migrations are applied. Everything sits between begin and rollback, so no data is left behind.
-- PASS = no error, and the last result shows the single row "PASS 03_attacks".
-- FAIL = the editor shows an error that starts with "FAIL" and names the broken rule.
--
-- Cast: H host, A B Y participants of session S1 (anonymous), X outsider, R creates sessions until the
-- limit (and later joins S2), Z fails join codes until the limit. S2 is a second session with names shown.
-- Sections 12 and 13 (review fixes, decision D11) use a third session S3: V hosts it, M is a member (invisible
-- characters in ideas), N1 and N2 are newcomers behind one venue IP (the per-IP join limit).
-- The clock of a transaction is fixed, so every rate limit window below is "now" for the whole file.
-- The test calls the functions exactly like the app does (role authenticated, JWT claims with the user id).

begin;

create schema t;
grant usage on schema t to public;

create function t.ok(p_cond boolean, p_label text) returns void language plpgsql as $$
begin
  if p_cond is distinct from true then
    raise exception 'FAIL: %', p_label;
  end if;
end;
$$;

create function t.as_postgres() returns void language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', '', true);
end;
$$;

create function t.as_user(p_uid uuid) returns void language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
end;
$$;

create function t.as_anon() returns void language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  set local role anon;
end;
$$;

-- Runs p_sql as the current role and expects the error MESSAGE to equal p_expect
-- (an RPC error code), or to start with "permission denied" when p_expect is 'permission denied'.
create function t.err(p_sql text, p_expect text, p_label text) returns void language plpgsql as $$
declare
  v_msg text;
begin
  begin
    execute p_sql;
  exception when others then
    v_msg := sqlerrm;
    if v_msg = p_expect or (p_expect = 'permission denied' and v_msg like 'permission denied%') then
      return;
    end if;
    raise exception 'FAIL %: expected error "%", got "%"', p_label, p_expect, v_msg;
  end;
  raise exception 'FAIL %: expected error "%", got none', p_label, p_expect;
end;
$$;

-- Same, but compares the SQLSTATE (for CHECK violations: 23514).
create function t.err_state(p_sql text, p_state text, p_label text) returns void language plpgsql as $$
declare
  v_state text;
begin
  begin
    execute p_sql;
  exception when others then
    v_state := sqlstate;
    if v_state = p_state then
      return;
    end if;
    raise exception 'FAIL %: expected SQLSTATE %, got % (%)', p_label, p_state, v_state, sqlerrm;
  end;
  raise exception 'FAIL %: expected SQLSTATE %, got none', p_label, p_state;
end;
$$;

-- Test-only helpers that run as the table owner, to set up or inspect state without role switching.
create function t.owner_exec(p_sql text) returns void language plpgsql security definer set search_path = '' as $$
begin
  execute p_sql;
end;
$$;
create function t.owner_int(p_sql text) returns bigint language plpgsql security definer set search_path = '' as $$
declare
  n bigint;
begin
  execute p_sql into n;
  return n;
end;
$$;
create function t.owner_text(p_sql text) returns text language plpgsql security definer set search_path = '' as $$
declare
  s text;
begin
  execute p_sql into s;
  return s;
end;
$$;
create function t.phase(p_sid uuid) returns text language sql security definer set search_path = '' as $$
  select phase from public.sessions where id = p_sid;
$$;

-- Values that must survive from one DO block to the next live in transaction-local settings.
create function t.put(p_key text, p_val text) returns void language plpgsql as $$
begin
  perform set_config('t.' || p_key, p_val, true);
end;
$$;
create function t.get(p_key text) returns text language sql as $$
  select current_setting('t.' || p_key);
$$;
create function t.getu(p_key text) returns uuid language sql as $$
  select current_setting('t.' || p_key)::uuid;
$$;

create function t.uh() returns uuid language sql immutable as $$ select '00000000-0000-4000-8000-0000000000b1'::uuid $$;
create function t.ua() returns uuid language sql immutable as $$ select '00000000-0000-4000-8000-0000000000b2'::uuid $$;
create function t.ub() returns uuid language sql immutable as $$ select '00000000-0000-4000-8000-0000000000b3'::uuid $$;
create function t.ux() returns uuid language sql immutable as $$ select '00000000-0000-4000-8000-0000000000b4'::uuid $$;
create function t.uy() returns uuid language sql immutable as $$ select '00000000-0000-4000-8000-0000000000b5'::uuid $$;
create function t.ur() returns uuid language sql immutable as $$ select '00000000-0000-4000-8000-0000000000b6'::uuid $$;
create function t.uz() returns uuid language sql immutable as $$ select '00000000-0000-4000-8000-0000000000b7'::uuid $$;
create function t.uv() returns uuid language sql immutable as $$ select '00000000-0000-4000-8000-0000000000b8'::uuid $$;
create function t.um() returns uuid language sql immutable as $$ select '00000000-0000-4000-8000-0000000000b9'::uuid $$;
create function t.un1() returns uuid language sql immutable as $$ select '00000000-0000-4000-8000-0000000000ba'::uuid $$;
create function t.un2() returns uuid language sql immutable as $$ select '00000000-0000-4000-8000-0000000000bb'::uuid $$;

insert into auth.users (id, aud, role) values
  (t.uh(), 'authenticated', 'authenticated'),
  (t.ua(), 'authenticated', 'authenticated'),
  (t.ub(), 'authenticated', 'authenticated'),
  (t.ux(), 'authenticated', 'authenticated'),
  (t.uy(), 'authenticated', 'authenticated'),
  (t.ur(), 'authenticated', 'authenticated'),
  (t.uz(), 'authenticated', 'authenticated'),
  (t.uv(), 'authenticated', 'authenticated'),
  (t.um(), 'authenticated', 'authenticated'),
  (t.un1(), 'authenticated', 'authenticated'),
  (t.un2(), 'authenticated', 'authenticated');

-- ===========================================================================
-- 1. Doors: anon, a user without a sub claim, internal functions
-- ===========================================================================
do $$
declare
  v_calls text[] := array[
    $q$select public.create_session('T', 'P', 60, 60, 3, true)$q$,
    $q$select public.join_session('AAAAAA', 'Zed')$q$,
    $q$select public.get_session_state('00000000-0000-4000-8000-000000000001')$q$,
    $q$select public.advance_phase('00000000-0000-4000-8000-000000000001', 'lobby')$q$,
    $q$select public.pause_timer('00000000-0000-4000-8000-000000000001')$q$,
    $q$select public.resume_timer('00000000-0000-4000-8000-000000000001')$q$,
    $q$select public.adjust_timer('00000000-0000-4000-8000-000000000001', 10)$q$,
    $q$select public.end_session('00000000-0000-4000-8000-000000000001')$q$,
    $q$select public.add_idea('00000000-0000-4000-8000-000000000001', 'x')$q$,
    $q$select public.update_idea('00000000-0000-4000-8000-000000000001', 'x')$q$,
    $q$select public.delete_idea('00000000-0000-4000-8000-000000000001')$q$,
    $q$select public.claim_idea_embedding('00000000-0000-4000-8000-000000000001')$q$,
    $q$select public.save_idea_embedding('00000000-0000-4000-8000-000000000001', 'x', '[1]')$q$,
    $q$select public.cast_vote('00000000-0000-4000-8000-000000000001')$q$,
    $q$select public.retract_vote('00000000-0000-4000-8000-000000000001')$q$];
  v_call text;
begin
  perform t.as_anon();
  foreach v_call in array v_calls loop
    perform t.err(v_call, 'permission denied', 'anon may not call: ' || v_call);
  end loop;

  -- signed in but no user id in the token
  perform t.as_user(null);
  perform t.err($q$select public.create_session('T', 'P', 60, 60, 3, true)$q$, 'not_member', 'no sub: create_session');
  perform t.err($q$select public.join_session('AAAAAA', 'Zed')$q$, 'not_member', 'no sub: join_session');
  perform t.err($q$select public.get_session_state('00000000-0000-4000-8000-000000000001')$q$, 'not_member', 'no sub: get_session_state');
  perform t.err($q$select public.add_idea('00000000-0000-4000-8000-000000000001', 'x')$q$, 'not_member', 'no sub: add_idea');
  perform t.err($q$select public.cast_vote('00000000-0000-4000-8000-000000000001')$q$, 'not_member', 'no sub: cast_vote');

  -- internal functions are not reachable by clients, not even through the API role
  perform t.as_user(t.ua());
  perform t.err($q$select private.rate_ok('x', 1, interval '1 minute')$q$, 'permission denied', 'private.rate_ok');
  perform t.err($q$select private.session_state('00000000-0000-4000-8000-000000000001')$q$, 'permission denied', 'private.session_state');
  perform t.err($q$select private.cluster_session('00000000-0000-4000-8000-000000000001')$q$, 'permission denied', 'private.cluster_session');
  perform t.err($q$select private.client_ip()$q$, 'permission denied', 'private.client_ip');
  perform t.err($q$select private.lock_participant('00000000-0000-4000-8000-000000000001')$q$, 'permission denied', 'private.lock_participant');
  perform t.err($q$select private.lock_session_for_host('00000000-0000-4000-8000-000000000001')$q$, 'permission denied', 'private.lock_session_for_host');
  perform t.err($q$select count(*) from private.rate_events$q$, 'permission denied', 'private.rate_events table');
  perform t.err($q$select count(*) from public.idea_embeddings$q$, 'permission denied', 'idea_embeddings table');
  perform t.as_postgres();
end;
$$;

-- ===========================================================================
-- 2. create_session: input checks, code alphabet, state keys, rate limit
-- ===========================================================================
do $$
declare
  v_r jsonb;
  v_sid uuid;
  v_code text;
  v_st jsonb;
  i int;
begin
  perform t.as_user(t.uh());

  perform t.err($q$select public.create_session('', 'P', 60, 60, 3, true)$q$, 'invalid_input', 'empty title');
  perform t.err($q$select public.create_session('   ', 'P', 60, 60, 3, true)$q$, 'invalid_input', 'blank title');
  perform t.err(format('select public.create_session(%L, ''P'', 60, 60, 3, true)', repeat('x', 81)), 'invalid_input', '81 char title');
  perform t.err($q$select public.create_session('T', '', 60, 60, 3, true)$q$, 'invalid_input', 'empty prompt');
  perform t.err(format('select public.create_session(''T'', %L, 60, 60, 3, true)', repeat('x', 201)), 'invalid_input', '201 char prompt');
  perform t.err($q$select public.create_session('T', 'P', 29, 60, 3, true)$q$, 'invalid_input', 'solo 29 s');
  perform t.err($q$select public.create_session('T', 'P', 1801, 60, 3, true)$q$, 'invalid_input', 'solo 1801 s');
  perform t.err($q$select public.create_session('T', 'P', 60, 29, 3, true)$q$, 'invalid_input', 'team 29 s');
  perform t.err($q$select public.create_session('T', 'P', 60, 60, 0, true)$q$, 'invalid_input', '0 votes');
  perform t.err($q$select public.create_session('T', 'P', 60, 60, 11, true)$q$, 'invalid_input', '11 votes');
  perform t.err($q$select public.create_session('T', 'P', 60, 60, 3, null)$q$, 'invalid_input', 'anonymous null');
  perform t.err($q$select public.create_session('T', 'P', 60, 60, 3, true, 0.4)$q$, 'invalid_input', 'threshold 0.4');
  perform t.err($q$select public.create_session('T', 'P', 60, 60, 3, true, 1.0)$q$, 'invalid_input', 'threshold 1.0');
  perform t.err($q$select public.create_session(null, 'P', 60, 60, 3, true)$q$, 'invalid_input', 'null title');

  v_r := public.create_session('Test brainstorm', 'What should we build?', 60, 60, 3, true);
  v_sid := (v_r ->> 'session_id')::uuid;
  v_code := v_r ->> 'join_code';
  perform t.ok(v_code ~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$', 'join code uses the 32 character alphabet and has 6 characters');
  perform t.ok(t.owner_text(format('select host_id::text from public.sessions where id = %L', v_sid)) = t.uh()::text,
               'host_id is the caller');
  perform t.put('sid', v_sid::text);
  perform t.put('code', v_code);

  v_st := public.get_session_state(v_sid);
  perform t.ok((select count(*) from jsonb_object_keys(v_st)) = 18, 'SessionState has exactly 18 keys');
  perform t.ok(v_st ?& array['id', 'title', 'prompt', 'join_code', 'anonymous', 'votes_per_user', 'solo_seconds',
                             'team_seconds', 'phase', 'phase_started_at', 'phase_ends_at', 'paused_remaining_ms',
                             'ended_at', 'is_host', 'idea_count', 'participant_count', 'my_votes_left', 'server_now'],
               'SessionState has the keys of the spec');
  perform t.ok(not exists (select 1 from jsonb_object_keys(v_st) k where k like '%author%' or k = 'user_id' or k = 'host_id'),
               'SessionState has no author or user id key');
  perform t.ok(v_st ->> 'phase' = 'lobby' and (v_st ->> 'is_host')::boolean and (v_st ->> 'my_votes_left')::int = 3
               and (v_st ->> 'participant_count')::int = 0 and (v_st ->> 'idea_count')::int = 0
               and v_st ->> 'join_code' = v_code and (v_st ->> 'anonymous')::boolean,
               'new session: lobby, host flag, 3 votes left, empty');

  -- 5 sessions per hour per user
  perform t.as_user(t.ur());
  for i in 1..5 loop
    perform public.create_session('Rate ' || i, 'P', 60, 60, 3, true);
  end loop;
  perform t.err($q$select public.create_session('Rate 6', 'P', 60, 60, 3, true)$q$, 'rate_limited', 'sixth session in an hour');
  perform t.as_postgres();
end;
$$;

-- ===========================================================================
-- 3. join_session
-- ===========================================================================
do $$
declare
  v_sid uuid := t.getu('sid');
  v_code text := t.get('code');
  v_r jsonb;
  v_wrong text[] := array['QQQQQ2', 'QQQQQ3', 'QQQQQ4', 'QQQQQ5', 'QQQQQ6', 'QQQQQ7', 'QQQQQ8', 'QQQQQ9', 'QQQQQA', 'QQQQQB'];
  v_c text;
  i int;
begin
  -- Y: bad names (valid code), then bad codes
  perform t.as_user(t.uy());
  foreach v_c in array array['a', repeat('a', 25), '<b>x</b>', 'bad;name', '   ', 'x'] loop
    v_r := public.join_session(v_code, v_c);
    perform t.ok(v_r = jsonb_build_object('ok', false, 'error', 'invalid_username'), 'invalid_username for "' || v_c || '"');
  end loop;
  v_r := public.join_session(v_code, null);
  perform t.ok(v_r = jsonb_build_object('ok', false, 'error', 'invalid_username'), 'null username');
  v_r := public.join_session('ABC', 'Yara');
  perform t.ok(v_r = jsonb_build_object('ok', false, 'error', 'invalid_code'), 'short code');
  v_r := public.join_session('''; drop table public.sessions; --', 'Yara');
  perform t.ok(v_r = jsonb_build_object('ok', false, 'error', 'invalid_code'), 'code with SQL characters');
  v_r := public.join_session(null, 'Yara');
  perform t.ok(v_r = jsonb_build_object('ok', false, 'error', 'invalid_code'), 'null code');
  v_r := public.join_session('0O1I23', 'Yara');
  perform t.ok(v_r = jsonb_build_object('ok', false, 'error', 'invalid_code'), 'code with characters outside the alphabet');

  -- A joins with the exact code, B with lower case and a space in the middle
  perform t.as_user(t.ua());
  v_r := public.join_session(v_code, 'Alice');
  perform t.ok(v_r = jsonb_build_object('ok', true, 'session_id', v_sid), 'A joins');
  perform t.as_user(t.ub());
  v_r := public.join_session(' ' || lower(substr(v_code, 1, 3)) || ' ' || lower(substr(v_code, 4)) || ' ', 'Bob');
  perform t.ok(v_r = jsonb_build_object('ok', true, 'session_id', v_sid), 'B joins with lower case code and spaces');

  -- same name in another case
  perform t.as_user(t.uy());
  v_r := public.join_session(v_code, 'ALICE');
  perform t.ok(v_r = jsonb_build_object('ok', false, 'error', 'username_taken'), 'username_taken for ALICE');
  v_r := public.join_session(v_code, 'alice');
  perform t.ok(v_r = jsonb_build_object('ok', false, 'error', 'username_taken'), 'username_taken for alice');
  v_r := public.join_session(v_code, 'Yara');
  perform t.ok(v_r = jsonb_build_object('ok', true, 'session_id', v_sid), 'Y joins as Yara');

  -- already in: ok, name unchanged
  perform t.as_user(t.ua());
  v_r := public.join_session(v_code, 'Other');
  perform t.ok(v_r = jsonb_build_object('ok', true, 'session_id', v_sid), 'A joins again: ok');
  perform t.ok(t.owner_text(format('select username from public.session_participants where session_id = %L and user_id = %L', v_sid, t.ua())) = 'Alice',
               'A joins again: the name stays Alice');

  -- the host: ok, and no participant row is created
  perform t.as_user(t.uh());
  v_r := public.join_session(v_code, 'Hosty');
  perform t.ok(v_r = jsonb_build_object('ok', true, 'session_id', v_sid), 'host joins own session: ok');
  perform t.ok(t.owner_int(format('select count(*) from public.session_participants where session_id = %L', v_sid)) = 3,
               'the host did not become a participant');
  perform t.ok((public.get_session_state(v_sid) ->> 'participant_count')::int = 3, 'participant_count = 3');

  -- 10 wrong codes, then the right one: rate_limited
  perform t.as_user(t.uz());
  foreach v_c in array v_wrong loop
    v_r := public.join_session(v_c, 'Zed');
    perform t.ok(v_r = jsonb_build_object('ok', false, 'error', 'invalid_code'), 'wrong code ' || v_c);
  end loop;
  perform t.ok(t.owner_int(format('select count(*) from private.rate_events where kind = ''join_fail'' and user_id = %L', t.uz())) = 10,
               'the 10 failed attempts were kept in the log (join_session returns instead of raising)');
  v_r := public.join_session(v_code, 'Zed');
  perform t.ok(v_r = jsonb_build_object('ok', false, 'error', 'rate_limited'), 'right code after 10 wrong ones: rate_limited');
  v_r := public.join_session(v_wrong[1], 'Zed');
  perform t.ok(v_r = jsonb_build_object('ok', false, 'error', 'rate_limited'), 'another wrong code: still rate_limited');
  perform t.ok(t.owner_int(format('select count(*) from public.session_participants where user_id = %L', t.uz())) = 0,
               'Z did not get in');
  perform t.as_postgres();
end;
$$;

-- ===========================================================================
-- 4. Host-only RPCs, outsider, direct table writes
-- ===========================================================================
do $$
declare
  v_sid uuid := t.getu('sid');
begin
  perform t.as_user(t.ua());
  perform t.err(format('select public.pause_timer(%L)', v_sid), 'not_host', 'A pause_timer');
  perform t.err(format('select public.resume_timer(%L)', v_sid), 'not_host', 'A resume_timer');
  perform t.err(format('select public.adjust_timer(%L, 10)', v_sid), 'not_host', 'A adjust_timer');
  perform t.err(format('select public.end_session(%L)', v_sid), 'not_host', 'A end_session');
  perform t.err(format('select public.advance_phase(%L, ''lobby'')', v_sid), 'not_host', 'A advance_phase lobby');
  perform t.err(format('update public.sessions set phase = ''team'' where id = %L', v_sid), 'permission denied', 'A updates sessions.phase directly');
  perform t.err(format('delete from public.sessions where id = %L', v_sid), 'permission denied', 'A deletes the session');
  perform t.ok(t.phase(v_sid) = 'lobby', 'the phase is still lobby after the attacks');

  perform t.as_user(t.ux());
  perform t.err(format('select public.get_session_state(%L)', v_sid), 'not_member', 'X get_session_state');
  perform t.err(format('select public.pause_timer(%L)', v_sid), 'not_member', 'X pause_timer');
  perform t.err(format('select public.end_session(%L)', v_sid), 'not_member', 'X end_session');
  perform t.err(format('select public.advance_phase(%L, ''lobby'')', v_sid), 'not_member', 'X advance_phase');
  perform t.err(format('select public.add_idea(%L, ''hello'')', v_sid), 'not_member', 'X add_idea');
  perform t.err(format('select public.get_session_state(%L)', gen_random_uuid()), 'not_member', 'unknown session looks like not_member');
  perform t.err($q$select public.get_session_state(null)$q$, 'not_member', 'null session id');
  perform t.ok((select count(*) from public.sessions) = 0, 'X sees no session');

  perform t.as_user(t.uh());
  perform t.err(format('select public.advance_phase(%L, ''foo'')', v_sid), 'invalid_input', 'advance_phase with an unknown phase');
  perform t.err(format('select public.advance_phase(%L, null)', v_sid), 'invalid_input', 'advance_phase with null');
  perform t.err(format('select public.pause_timer(%L)', v_sid), 'wrong_phase', 'pause in lobby');
  perform t.err(format('select public.add_idea(%L, ''hello'')', v_sid), 'not_member', 'the host is not a participant, so no ideas (QA1)');
  perform t.as_postgres();
end;
$$;

-- ===========================================================================
-- 5. Lobby to solo, ideas, embeddings, solo privacy
-- ===========================================================================
do $$
declare
  v_sid uuid := t.getu('sid');
  v_st jsonb;
  v_a1 uuid;
  v_b1 uuid;
  v_long uuid;
  v_txt text;
  v_vec text := '[' || (select string_agg(case when g = 1 then '1' else '0' end, ',' order by g) from generate_series(1, 384) g) || ']';
  v_zero text := '[' || (select string_agg('0', ',') from generate_series(1, 384) g) || ']';
  v_prior int;
  v_ok int := 0;
begin
  perform t.as_user(t.uh());
  v_st := public.advance_phase(v_sid, 'lobby');
  perform t.ok(v_st ->> 'phase' = 'solo', 'host moves lobby to solo');
  perform t.ok((v_st ->> 'phase_ends_at')::timestamptz - (v_st ->> 'phase_started_at')::timestamptz = interval '60 seconds',
               'solo lasts solo_seconds');
  v_st := public.advance_phase(v_sid, 'lobby');
  perform t.ok(v_st ->> 'phase' = 'solo', 'second lobby advance is a no-op');
  perform t.ok(public.advance_phase(v_sid, 'team') ->> 'phase' = 'solo', 'advance_phase(team) in solo leaves solo');
  perform t.ok(public.advance_phase(v_sid, 'merging') ->> 'phase' = 'solo', 'advance_phase(merging) in solo leaves solo');
  perform t.ok(public.advance_phase(v_sid, 'results') ->> 'phase' = 'solo', 'advance_phase(results) in solo leaves solo');

  perform t.as_user(t.ua());
  perform t.err(format('select public.advance_phase(%L, ''lobby'')', v_sid), 'not_host', 'A advance lobby while in solo');
  perform t.err(format('select public.advance_phase(%L, ''solo'')', v_sid), 'not_host', 'A advances solo before the timer ran out');

  -- add_idea input
  perform t.err(format('select public.add_idea(%L, '''')', v_sid), 'invalid_input', 'empty idea');
  perform t.err(format('select public.add_idea(%L, ''   '')', v_sid), 'invalid_input', 'blank idea');
  perform t.err(format('select public.add_idea(%L, null)', v_sid), 'invalid_input', 'null idea');
  perform t.err(format('select public.add_idea(%L, %L)', v_sid, repeat('x', 281)), 'invalid_input', '281 character idea');
  v_long := public.add_idea(v_sid, repeat('x', 280));
  perform t.ok(v_long is not null, '280 characters is fine');
  perform public.delete_idea(v_long);
  perform t.err(format('select public.delete_idea(%L)', v_long), 'not_found', 'delete the same idea twice');

  v_a1 := public.add_idea(v_sid, '  Solar roof tiles  ');
  perform t.put('a1', v_a1::text);
  perform t.ok(t.owner_text(format('select body from public.ideas where id = %L', v_a1)) = 'Solar roof tiles', 'the body is trimmed');

  perform t.as_user(t.ub());
  v_b1 := public.add_idea(v_sid, 'Rooftop solar panels');
  perform t.put('b1', v_b1::text);

  perform t.as_user(t.uy());
  perform public.add_idea(v_sid, E'\t Free bus tickets \n');
  perform t.ok(t.owner_int(format('select count(*) from public.ideas where session_id = %L and body = ''Free bus tickets''', v_sid)) = 1,
               'tabs and line breaks around the body are trimmed');

  -- someone else's idea
  perform t.as_user(t.ua());
  perform t.err(format('select public.update_idea(%L, ''hacked'')', v_b1), 'not_found', 'A updates B''s idea');
  perform t.err(format('select public.delete_idea(%L)', v_b1), 'not_found', 'A deletes B''s idea');
  perform t.err(format('select public.update_idea(%L, ''hacked'')', gen_random_uuid()), 'not_found', 'update an unknown idea');
  perform t.err(format('select public.update_idea(%L, %L)', v_a1, repeat('x', 281)), 'invalid_input', 'edit to 281 characters');
  perform t.ok(t.owner_text(format('select body from public.ideas where id = %L', v_b1)) = 'Rooftop solar panels', 'B''s idea is untouched');

  -- solo privacy: A reads only her own ideas; no groups, no embeddings
  perform t.ok(not exists (select 1 from public.ideas where author_id <> (select auth.uid())), 'A reads no idea of another author');
  perform t.ok((select count(*) from public.ideas) = 1, 'A sees exactly her own idea');
  perform t.ok((select count(*) from public.idea_groups) = 0, 'A reads no idea_groups in solo');
  perform t.ok((select count(*) from public.board_groups) = 0, 'A reads no board_groups in solo');
  perform t.ok((select count(*) from public.ideas_visible) = 0, 'A reads no ideas_visible in solo');
  perform t.err('select count(*) from public.idea_embeddings', 'permission denied', 'A reads idea_embeddings');

  -- embeddings: claim, stale guard, validation, invalidation on edit
  perform t.ok(public.claim_idea_embedding(v_b1) is null, 'A claims B''s idea: null');
  v_txt := public.claim_idea_embedding(v_a1);
  perform t.ok(v_txt = 'Solar roof tiles', 'A claims her idea and gets the body');
  perform t.ok(public.claim_idea_embedding(v_a1) is null, 'a second claim inside 30 s: null');
  perform t.ok(public.save_idea_embedding(v_a1, 'some older text', v_vec) = false, 'stale body: nothing stored, false');
  perform t.err(format('select public.save_idea_embedding(%L, %L, %L)', v_a1, v_txt, v_zero), 'invalid_input', 'zero vector');
  perform t.err(format('select public.save_idea_embedding(%L, %L, ''[1,2,3]'')', v_a1, v_txt), 'invalid_input', 'wrong dimension');
  perform t.err(format('select public.save_idea_embedding(%L, %L, ''not a vector'')', v_a1, v_txt), 'invalid_input', 'garbage vector');
  perform t.err(format('select public.save_idea_embedding(%L, %L, %L)', v_a1, v_txt, repeat('1', 20001)), 'invalid_input', 'oversized vector text');
  perform t.ok(public.save_idea_embedding(v_b1, 'Rooftop solar panels', v_vec) = false, 'A saves an embedding for B''s idea: false');
  perform t.ok(public.save_idea_embedding(v_a1, v_txt, v_vec) = true, 'valid embedding stored');
  perform t.ok(t.owner_int(format('select count(*) from public.idea_embeddings where idea_id = %L', v_a1)) = 1, 'embedding row exists');
  perform t.as_user(t.ux());
  perform t.ok(public.claim_idea_embedding(v_a1) is null, 'outsider claims: null');
  perform t.ok(public.save_idea_embedding(v_a1, 'Solar roof tiles', v_vec) = false, 'outsider saves: false');
  perform t.as_user(t.ua());
  perform public.update_idea(v_a1, 'Solar roof tiles for homes');
  perform t.ok(t.owner_int(format('select count(*) from public.idea_embeddings where idea_id = %L', v_a1)) = 0,
               'editing the idea deleted its embedding');
  perform t.ok(t.owner_text(format('select embed_claimed_at is null from public.ideas where id = %L', v_a1)) = 'true',
               'editing the idea cleared the claim');
  perform t.ok(public.claim_idea_embedding(v_a1) = 'Solar roof tiles for homes', 'after the edit the idea can be claimed again');

  -- 50 ideas per user per session
  perform t.as_postgres();
  perform t.owner_exec(format(
    'insert into public.ideas (session_id, author_id, body) select %L, %L, ''direct '' || g from generate_series(1, 49) g',
    v_sid, t.ua()));
  perform t.as_user(t.ua());
  perform t.err(format('select public.add_idea(%L, ''one too many'')', v_sid), 'rate_limited', 'A is over 50 ideas in the session');

  -- 30 idea writes per minute per user
  perform t.as_user(t.ub());
  v_prior := t.owner_int(format('select count(*) from private.rate_events where kind = ''idea_write'' and user_id = %L', t.ub()));
  loop
    begin
      perform public.add_idea(v_sid, 'bulk ' || v_ok);
      v_ok := v_ok + 1;
    exception when others then
      if sqlerrm = 'rate_limited' then
        exit;
      end if;
      raise;
    end;
    if v_ok > 40 then
      raise exception 'FAIL: the idea write limit was never reached';
    end if;
  end loop;
  perform t.ok(v_prior + v_ok = 30, 'the 31st idea write inside a minute is rate_limited (30 allowed)');

  perform t.as_postgres();
end;
$$;

-- ===========================================================================
-- 6. Timers and phase order, exactly once
-- ===========================================================================
do $$
declare
  v_sid uuid := t.getu('sid');
  v_st jsonb;
  v_ideas bigint;
  v_groups bigint;
begin
  perform t.as_user(t.uh());
  perform t.err(format('select public.adjust_timer(%L, 9999)', v_sid), 'invalid_input', 'adjust 9999');
  perform t.err(format('select public.adjust_timer(%L, -601)', v_sid), 'invalid_input', 'adjust -601');
  perform t.err(format('select public.adjust_timer(%L, null)', v_sid), 'invalid_input', 'adjust null');

  v_st := public.pause_timer(v_sid);
  perform t.ok((v_st ->> 'paused_remaining_ms')::int = 60000, 'pause keeps the 60 s that are left (the transaction clock is fixed)');
  v_st := public.pause_timer(v_sid);
  perform t.ok((v_st ->> 'paused_remaining_ms')::int = 60000, 'pausing twice changes nothing');

  perform t.as_user(t.ua());
  perform t.err(format('select public.advance_phase(%L, ''solo'')', v_sid), 'not_host', 'A can not advance while the timer is paused');

  perform t.as_user(t.uh());
  v_st := public.adjust_timer(v_sid, 30);
  perform t.ok((v_st ->> 'paused_remaining_ms')::int = 90000, 'adjust +30 s on a paused timer');
  v_st := public.adjust_timer(v_sid, -600);
  perform t.ok((v_st ->> 'paused_remaining_ms')::int = 0, 'adjust never goes below 0');
  v_st := public.resume_timer(v_sid);
  perform t.ok(v_st ->> 'paused_remaining_ms' is null and v_st ->> 'phase' = 'solo', 'resume clears the pause');
  perform t.ok(public.resume_timer(v_sid) ->> 'paused_remaining_ms' is null, 'resuming twice changes nothing');

  -- the timer has now run out (0 s left): a participant may move the phase, the host screen may have slept
  perform t.as_user(t.ua());
  v_st := public.advance_phase(v_sid, 'solo');
  perform t.ok(v_st ->> 'phase' = 'merging', 'A moves solo to merging after the timer expired');
  perform t.ok((v_st ->> 'phase_ends_at')::timestamptz - (v_st ->> 'phase_started_at')::timestamptz = interval '4 seconds',
               'merging lasts 4 seconds');
  perform t.err(format('select public.advance_phase(%L, ''merging'')', v_sid), 'not_host', 'A can not end merging before its 4 s');

  perform t.as_user(t.uh());
  perform t.err(format('select public.pause_timer(%L)', v_sid), 'wrong_phase', 'pause in merging');
  perform t.err(format('select public.resume_timer(%L)', v_sid), 'wrong_phase', 'resume in merging');
  perform t.err(format('select public.adjust_timer(%L, 10)', v_sid), 'wrong_phase', 'adjust in merging');

  v_ideas := t.owner_int(format('select count(*) from public.ideas where session_id = %L', v_sid));
  v_st := public.advance_phase(v_sid, 'merging');
  perform t.ok(v_st ->> 'phase' = 'team', 'host moves merging to team');
  perform t.ok((v_st ->> 'phase_ends_at')::timestamptz - (v_st ->> 'phase_started_at')::timestamptz = interval '60 seconds',
               'team lasts team_seconds');
  v_groups := t.owner_int(format('select count(*) from public.idea_groups where session_id = %L', v_sid));
  perform t.ok(v_groups = v_ideas, 'no embeddings (A''s was invalidated): every idea is its own group');
  perform t.ok(t.owner_int(format('select count(*) from public.idea_group_members where session_id = %L', v_sid)) = v_ideas,
               'every idea is a member of exactly one group');
  perform t.ok(not exists (select 1 from public.idea_groups where session_id = v_sid and (idea_count <> 1 or author_count <> 1)),
               'single ideas: idea_count 1, author_count 1');

  -- calling merging -> team twice creates the groups once
  v_st := public.advance_phase(v_sid, 'merging');
  perform t.ok(v_st ->> 'phase' = 'team', 'second advance_phase(merging) leaves the phase at team');
  perform t.ok(t.owner_int(format('select count(*) from public.idea_groups where session_id = %L', v_sid)) = v_groups,
               'second advance_phase(merging) created no new groups');
  perform t.as_user(t.ua());
  v_st := public.advance_phase(v_sid, 'merging');
  perform t.ok(v_st ->> 'phase' = 'team', 'a participant calling a stale advance_phase gets the current state');
  perform t.as_postgres();
end;
$$;

-- ===========================================================================
-- 7. Team phase: right phase for each write, anonymity, Realtime topics
-- ===========================================================================
do $$
declare
  v_sid uuid := t.getu('sid');
  v_a1 uuid := t.getu('a1');
  v_st jsonb;
begin
  perform t.as_user(t.ua());
  perform t.err(format('select public.add_idea(%L, ''late idea'')', v_sid), 'wrong_phase', 'add_idea in team');
  perform t.err(format('select public.update_idea(%L, ''late edit'')', v_a1), 'wrong_phase', 'update_idea in team');
  perform t.err(format('select public.delete_idea(%L)', v_a1), 'wrong_phase', 'delete_idea in team');
  perform t.ok(public.claim_idea_embedding(v_a1) is null, 'no claim in team');
  perform t.ok(public.save_idea_embedding(v_a1, 'Solar roof tiles for homes', '[' || (select string_agg('0.1', ',') from generate_series(1, 384)) || ']') = false,
               'no embedding is saved in team');

  -- anonymous session: names are null for everyone
  perform t.ok((select count(*) from public.ideas_visible) > 0, 'A reads the merged notes in team');
  perform t.ok(not exists (select 1 from public.ideas_visible where author_name is not null), 'anonymous: author_name is null (A)');
  perform t.as_user(t.uh());
  perform t.ok(not exists (select 1 from public.ideas_visible where author_name is not null), 'anonymous: author_name is null (host)');
  perform t.ok((select count(*) from public.ideas) = 0, 'the host reads no raw ideas');

  -- the outsider sees nothing of the board
  perform t.as_user(t.ux());
  perform t.ok((select count(*) from public.board_groups) = 0 and (select count(*) from public.ideas_visible) = 0
               and (select count(*) from public.idea_groups) = 0, 'X reads no board');

  -- Realtime topic guard (the same function the realtime.messages policies call)
  perform t.as_user(t.ua());
  perform t.ok(private.can_use_topic('session:' || v_sid::text), 'A may use the channel of her session');
  perform t.ok(not private.can_use_topic('session:garbage'), 'garbage topic');
  perform t.ok(not private.can_use_topic('session:' || upper(v_sid::text)), 'upper case uuid is not accepted');
  perform t.ok(not private.can_use_topic('session:' || v_sid::text || 'x'), 'uuid plus extra character');
  perform t.ok(not private.can_use_topic('other:' || v_sid::text), 'wrong prefix');
  perform t.ok(not private.can_use_topic(v_sid::text), 'no prefix');
  perform t.ok(not private.can_use_topic(''), 'empty topic');
  perform t.ok(not private.can_use_topic(null), 'null topic');
  perform t.as_user(t.uh());
  perform t.ok(private.can_use_topic('session:' || v_sid::text), 'the host may use the channel');
  perform t.as_user(t.ux());
  perform t.ok(not private.can_use_topic('session:' || v_sid::text), 'the outsider may not use the channel');
  perform t.as_postgres();
end;
$$;

-- ===========================================================================
-- 8. Votes: limit, retract, someone else's data, rate limit, totals stay exact
-- ===========================================================================
do $$
declare
  v_sid uuid := t.getu('sid');
  v_g1 uuid;
  v_g2 uuid;
  v_g3 uuid;
  v_g4 uuid;
  v_r jsonb;
  v_prior int;
  v_ok int := 0;
begin
  v_g1 := t.owner_text(format('select id::text from public.idea_groups where session_id = %L order by id offset 0 limit 1', v_sid))::uuid;
  v_g2 := t.owner_text(format('select id::text from public.idea_groups where session_id = %L order by id offset 1 limit 1', v_sid))::uuid;
  v_g3 := t.owner_text(format('select id::text from public.idea_groups where session_id = %L order by id offset 2 limit 1', v_sid))::uuid;
  v_g4 := t.owner_text(format('select id::text from public.idea_groups where session_id = %L order by id offset 3 limit 1', v_sid))::uuid;
  perform t.put('g1', v_g1::text);

  perform t.as_user(t.ua());          -- votes_per_user = 3
  v_r := public.cast_vote(v_g1);
  perform t.ok((v_r ->> 'vote_total')::int = 1 and (v_r ->> 'my_votes_left')::int = 2 and (v_r ->> 'group_id')::uuid = v_g1, 'vote 1');
  v_r := public.cast_vote(v_g1);
  perform t.ok((v_r ->> 'vote_total')::int = 2 and (v_r ->> 'my_votes_left')::int = 1, 'vote 2 on the same group (dots stack)');
  v_r := public.cast_vote(v_g2);
  perform t.ok((v_r ->> 'vote_total')::int = 1 and (v_r ->> 'my_votes_left')::int = 0, 'vote 3 on another group');
  perform t.err(format('select public.cast_vote(%L)', v_g3), 'vote_limit', 'fourth vote');
  perform t.err(format('select public.cast_vote(%L)', v_g1), 'vote_limit', 'fourth vote on a group that already has dots');
  perform t.ok((public.get_session_state(v_sid) ->> 'my_votes_left')::int = 0, 'get_session_state shows 0 votes left');
  perform t.ok((select my_votes from public.board_groups where id = v_g1) = 2, 'board_groups.my_votes = 2 for A on g1');

  v_r := public.retract_vote(v_g1);
  perform t.ok((v_r ->> 'vote_total')::int = 1 and (v_r ->> 'my_votes_left')::int = 1, 'retract one dot');
  perform t.err(format('select public.retract_vote(%L)', v_g3), 'not_found', 'retract on a group without own dot');
  v_r := public.cast_vote(v_g3);
  perform t.ok((v_r ->> 'my_votes_left')::int = 0, 'cast again after a retract');

  perform t.as_user(t.ub());          -- B has her own 3 votes
  v_r := public.cast_vote(v_g1);
  perform t.ok((v_r ->> 'vote_total')::int = 2 and (v_r ->> 'my_votes_left')::int = 2, 'B''s dot adds to the same total');
  perform t.err(format('select public.retract_vote(%L)', v_g2), 'not_found', 'B can not take back A''s dot');
  perform t.ok(t.owner_int(format('select count(*) from public.votes where group_id = %L', v_g2)) = 1, 'A''s dot on g2 is still there');
  perform t.ok((select count(*) from public.votes) = 1, 'B reads only her own vote rows');
  perform t.ok((public.get_session_state(v_sid) ->> 'my_votes_left')::int = 2, 'B has 2 votes left');

  -- outsider, host, unknown group, null
  perform t.as_user(t.ux());
  perform t.err(format('select public.cast_vote(%L)', v_g1), 'not_member', 'X votes');
  perform t.err(format('select public.retract_vote(%L)', v_g1), 'not_member', 'X retracts');
  perform t.as_user(t.uh());
  perform t.err(format('select public.cast_vote(%L)', v_g1), 'not_member', 'the host is not a participant, so no votes (QA1)');
  perform t.as_user(t.ua());
  perform t.err(format('select public.cast_vote(%L)', gen_random_uuid()), 'not_found', 'vote for an unknown group');
  perform t.err('select public.cast_vote(null)', 'invalid_input', 'vote for null');

  -- 60 vote writes per minute per user: B alternates cast and retract on one group
  perform t.as_user(t.ub());
  v_prior := t.owner_int(format('select count(*) from private.rate_events where kind = ''vote'' and user_id = %L', t.ub()));
  loop
    begin
      if v_ok % 2 = 0 then
        perform public.cast_vote(v_g4);
      else
        perform public.retract_vote(v_g4);
      end if;
      v_ok := v_ok + 1;
    exception when others then
      if sqlerrm = 'rate_limited' then
        exit;
      end if;
      raise;
    end;
    if v_ok > 100 then
      raise exception 'FAIL: the vote write limit was never reached';
    end if;
  end loop;
  perform t.ok(v_prior + v_ok = 60, 'the 61st vote write inside a minute is rate_limited (60 allowed)');

  -- every counter on the board equals the number of dots
  perform t.as_postgres();
  perform t.ok(not exists (select 1 from public.idea_groups g
                            where g.vote_total <> (select count(*) from public.votes v where v.group_id = g.id)),
               'vote_total equals the number of dots on every group');
  perform t.ok((select count(*) from public.votes where user_id = t.ua()) = 3, 'A holds exactly 3 dots');
end;
$$;

-- ===========================================================================
-- 9. End of session: everything closes
-- ===========================================================================
do $$
declare
  v_sid uuid := t.getu('sid');
  v_code text := t.get('code');
  v_g1 uuid := t.getu('g1');
  v_a1 uuid := t.getu('a1');
  v_st jsonb;
  v_r jsonb;
begin
  perform t.as_user(t.uh());
  v_st := public.end_session(v_sid);
  perform t.ok(v_st ->> 'phase' = 'results' and v_st ->> 'ended_at' is not null, 'end_session in team opens the results');
  perform t.ok(public.end_session(v_sid) ->> 'phase' = 'results', 'ending twice is fine');
  perform t.ok(public.advance_phase(v_sid, 'team') ->> 'phase' = 'results', 'advance_phase on an ended session returns the state');
  perform t.err(format('select public.pause_timer(%L)', v_sid), 'session_ended', 'pause after the end');
  perform t.err(format('select public.adjust_timer(%L, 10)', v_sid), 'session_ended', 'adjust after the end');

  perform t.as_user(t.ua());
  perform t.err(format('select public.cast_vote(%L)', v_g1), 'session_ended', 'vote after the end');
  perform t.err(format('select public.retract_vote(%L)', v_g1), 'session_ended', 'retract after the end');
  perform t.err(format('select public.add_idea(%L, ''x'')', v_sid), 'session_ended', 'add_idea after the end');
  perform t.err(format('select public.update_idea(%L, ''x'')', v_a1), 'session_ended', 'update_idea after the end');
  perform t.ok(public.claim_idea_embedding(v_a1) is null, 'no claim after the end');
  perform t.ok(public.get_session_state(v_sid) ->> 'phase' = 'results', 'members can still read the state');
  perform t.ok((select count(*) from public.board_groups) > 0, 'members can still read the board');

  perform t.as_user(t.ux());
  v_r := public.join_session(v_code, 'Late');
  perform t.ok(v_r = jsonb_build_object('ok', false, 'error', 'session_closed'), 'join after end_session: session_closed');
  perform t.as_postgres();
end;
$$;

-- ===========================================================================
-- 10. Second session with names shown, vote in the wrong phase, no leaks between sessions
-- ===========================================================================
do $$
declare
  v_r jsonb;
  v_sid uuid;
  v_code text;
  v_gtmp uuid;
  v_st jsonb;
  v_s1 uuid := t.getu('sid');
  v_g1 uuid := t.getu('g1');
begin
  perform t.as_user(t.uh());
  v_r := public.create_session('Named session', 'Prompt', 60, 60, 3, false);
  v_sid := (v_r ->> 'session_id')::uuid;
  v_code := v_r ->> 'join_code';
  perform t.put('sid2', v_sid::text);
  perform t.put('code2', v_code);
  perform t.ok(not (public.get_session_state(v_sid) ->> 'anonymous')::boolean, 'S2 shows names');

  perform t.as_user(t.ua());
  perform t.ok((public.join_session(v_code, 'Alice') ->> 'ok')::boolean, 'A joins S2');
  -- R joins as Bob: B has used up the 30 idea writes per minute in S1 (a fixed transaction clock)
  perform t.as_user(t.ur());
  perform t.ok((public.join_session(v_code, 'Bob') ->> 'ok')::boolean, 'R joins S2 as Bob');

  perform t.as_user(t.uh());
  perform public.advance_phase(v_sid, 'lobby');
  perform t.as_user(t.ua());
  perform public.add_idea(v_sid, 'Alice idea');
  perform t.as_user(t.ur());
  perform public.add_idea(v_sid, 'Bob idea');

  -- a group that exists while the session is still in solo: voting needs the team phase
  v_gtmp := t.owner_text(format(
    'insert into public.idea_groups (session_id, rep_text, author_count, idea_count) values (%L, ''tmp'', 1, 1) returning id::text', v_sid))::uuid;
  perform t.err(format('select public.cast_vote(%L)', v_gtmp), 'wrong_phase', 'R votes in solo');
  perform t.as_user(t.ua());
  perform t.err(format('select public.cast_vote(%L)', v_gtmp), 'wrong_phase', 'A votes in solo');
  perform t.as_postgres();
  perform t.owner_exec(format('delete from public.idea_groups where id = %L', v_gtmp));

  perform t.as_user(t.uh());
  perform public.advance_phase(v_sid, 'solo');
  perform t.ok(public.advance_phase(v_sid, 'merging') ->> 'phase' = 'team', 'S2 reaches team');

  perform t.as_user(t.ua());
  perform t.ok((select count(*) from public.ideas_visible where author_name = 'Alice' and body = 'Alice idea') = 1,
               'names shown: Alice''s note carries her name');
  perform t.ok((select count(*) from public.ideas_visible where author_name = 'Bob' and body = 'Bob idea') = 1,
               'names shown: Bob''s note carries his name');
  perform t.ok((select count(*) from public.ideas_visible where session_id = v_sid) = 2, 'S2 shows exactly its 2 notes');
  perform t.ok(not exists (select 1 from public.ideas_visible where session_id = v_sid and body not in ('Alice idea', 'Bob idea')),
               'no note of S1 shows up inside S2');
  perform t.ok(not exists (select 1 from public.ideas_visible where session_id = v_s1 and author_name is not null),
               'S1 (anonymous) still shows no names while A reads both boards');

  -- Y is in S1 only, X in none: neither can touch S2
  perform t.as_user(t.ux());
  perform t.err(format('select public.get_session_state(%L)', v_sid), 'not_member', 'X reads S2 state');
  perform t.as_user(t.uy());
  perform t.err(format('select public.get_session_state(%L)', v_sid), 'not_member', 'Y reads S2 state');
  v_gtmp := t.owner_text(format('select id::text from public.idea_groups where session_id = %L limit 1', v_sid))::uuid;
  perform t.err(format('select public.cast_vote(%L)', v_gtmp), 'not_member', 'Y votes on a group of S2');
  perform t.ok((select count(*) from public.board_groups where session_id = v_sid) = 0, 'Y reads no group of S2');

  -- A is in both sessions: the group's own session decides, and S1 is over
  perform t.as_user(t.ua());
  perform t.err(format('select public.cast_vote(%L)', v_g1), 'session_ended', 'A votes on a group of the ended S1');

  -- results by the normal route (no end_session): the join code is closed too
  perform t.as_user(t.uh());
  perform t.ok(public.advance_phase(v_sid, 'team') ->> 'phase' = 'results', 'S2 reaches results');
  perform t.ok(public.advance_phase(v_sid, 'results') ->> 'phase' = 'results', 'nothing comes after results');
  perform t.as_user(t.ux());
  v_r := public.join_session(v_code, 'Late');
  perform t.ok(v_r = jsonb_build_object('ok', false, 'error', 'session_closed'), 'join in phase results: session_closed');
  perform t.as_user(t.ua());
  perform t.err(format('select public.add_idea(%L, ''x'')', v_sid), 'wrong_phase', 'add_idea in results');
  perform t.err(format('select public.cast_vote(%L)', t.owner_text(format('select id::text from public.idea_groups where session_id = %L limit 1', v_sid))::uuid),
                'wrong_phase', 'cast_vote in results');
  perform t.as_postgres();
end;
$$;

-- ===========================================================================
-- 11. Database CHECKs behind the RPC checks (as the table owner, so no RLS in the way)
-- ===========================================================================
do $$
declare
  v_sid uuid := t.getu('sid2');
begin
  perform t.as_postgres();
  perform t.err_state(format('insert into public.ideas (session_id, author_id, body) values (%L, %L, %L)', v_sid, t.ua(), repeat('x', 281)),
                      '23514', 'a 281 character body violates the CHECK');
  perform t.err_state(format('insert into public.ideas (session_id, author_id, body) values (%L, %L, %L)', v_sid, t.ua(), ' padded '),
                      '23514', 'an untrimmed body violates the CHECK');
  perform t.err_state(format('insert into public.session_participants (session_id, user_id, username) values (%L, %L, ''a'')', v_sid, t.uy()),
                      '23514', 'a 1 character username violates the CHECK');
  perform t.err_state(format('insert into public.session_participants (session_id, user_id, username) values (%L, %L, %L)', v_sid, t.uy(), repeat('a', 25)),
                      '23514', 'a 25 character username violates the CHECK');
  perform t.err_state(format('insert into public.session_participants (session_id, user_id, username) values (%L, %L, ''<b>x</b>'')', v_sid, t.uy()),
                      '23514', 'a username with markup violates the CHECK');
  perform t.err_state(format('insert into public.sessions (host_id, title, prompt, join_code, solo_seconds, team_seconds, votes_per_user) values (%L, ''T'', ''P'', ''abcdef'', 60, 60, 3)', t.uh()),
                      '23514', 'a join code outside the alphabet violates the CHECK');
  perform t.err_state(format('insert into public.sessions (host_id, title, prompt, join_code, solo_seconds, team_seconds, votes_per_user, phase) values (%L, ''T'', ''P'', ''CCCCCC'', 60, 60, 3, ''bogus'')', t.uh()),
                      '23514', 'an unknown phase violates the CHECK');
end;
$$;

-- ===========================================================================
-- 12. Invisible characters in ideas (review N3, decision D11): add_idea and update_idea
--     Built with chr() on purpose: a pasted zero-width or Latvian character can be lost on the way into the editor.
-- ===========================================================================
do $$
declare
  v_r jsonb;
  v_sid uuid;
  v_id uuid;
  v_cp int;
begin
  perform t.as_user(t.uv());
  v_r := public.create_session('Invisible characters', 'Prompt', 60, 60, 3, true);
  v_sid := (v_r ->> 'session_id')::uuid;
  perform t.put('sid3', v_sid::text);
  perform t.put('code3', v_r ->> 'join_code');
  perform t.as_user(t.um());
  perform t.ok((public.join_session(v_r ->> 'join_code', 'Mara') ->> 'ok')::boolean, 'M joins S3');
  perform t.as_user(t.uv());
  perform public.advance_phase(v_sid, 'lobby');

  perform t.as_user(t.um());
  -- the review's case: a body of one zero-width space (U+200B) was accepted before
  perform t.err(format('select public.add_idea(%L, %L)', v_sid, chr(8203)), 'invalid_input', 'add_idea: a body made only of U+200B');
  perform t.err(format('select public.add_idea(%L, %L)', v_sid, ' ' || chr(8203) || E'\t'), 'invalid_input', 'add_idea: U+200B between spaces and a tab');

  -- every kind in the rejected list, inside an otherwise normal body
  foreach v_cp in array array[8203, 8204, 8205, 8206, 8207, 8234, 8235, 8236, 8237, 8238, 8288, 8289, 8292, 8294, 8297, 65279,
                              1, 7, 11, 12, 14, 27, 31, 127, 133, 159] loop
    perform t.err(format('select public.add_idea(%L, %L)', v_sid, 'Solar' || chr(v_cp) || 'tiles'), 'invalid_input',
                  'add_idea: code point ' || v_cp || ' is rejected');
  end loop;
  perform t.ok(t.owner_int(format('select count(*) from public.ideas where session_id = %L', v_sid)) = 0, 'nothing was stored by the rejected bodies');

  -- what was allowed before stays allowed: normal text, Latvian letters, an emoji, tab, line break, carriage return,
  -- and characters just outside the rejected ranges (U+00A0, U+200A, U+2010, U+FEFE)
  foreach v_cp in array array[9, 10, 13, 160, 8202, 8208, 65278] loop
    v_id := public.add_idea(v_sid, 'Solar' || chr(v_cp) || 'tiles');
    perform t.ok(v_id is not null, 'add_idea: code point ' || v_cp || ' is still accepted');
  end loop;
  v_id := public.add_idea(v_sid, 'Solar roof tiles for every school');
  perform t.ok(v_id is not null, 'add_idea: a normal body is accepted');
  perform t.ok(public.add_idea(v_sid, chr(256) || 'bolu d' || chr(257) || 'rzs ' || chr(128512)) is not null, 'add_idea: Latvian letters and an emoji are accepted');

  -- update_idea: a right-to-left override (U+202E) is rejected, the old text stays, a normal edit works
  perform t.err(format('select public.update_idea(%L, %L)', v_id, 'Solar' || chr(8238) || 'sloohcs'), 'invalid_input',
                'update_idea: a body with U+202E');
  perform t.err(format('select public.update_idea(%L, %L)', v_id, chr(8203)), 'invalid_input', 'update_idea: a body made only of U+200B');
  perform t.ok(t.owner_text(format('select body from public.ideas where id = %L', v_id)) = 'Solar roof tiles for every school',
               'update_idea: the rejected edits changed nothing');
  perform public.update_idea(v_id, 'Solar roof tiles for homes');
  perform t.ok(t.owner_text(format('select body from public.ideas where id = %L', v_id)) = 'Solar roof tiles for homes',
               'update_idea: a normal edit is accepted');
  perform t.as_postgres();
end;
$$;

-- ===========================================================================
-- 13. One attendee cannot lock a venue out (review C3, decision D11): the per-IP join limit is 1000, not 100
--     The SQL editor sends no request headers, so this test sets one, exactly as the API gateway would.
--     private.client_ip() hashes the first entry of x-forwarded-for with md5; rate_events.ip holds that hash.
-- ===========================================================================
do $$
declare
  v_sid uuid := t.getu('sid3');
  v_code text := t.get('code3');
  v_ip text := md5('203.0.113.7');
  v_r jsonb;
begin
  perform t.as_postgres();
  perform set_config('request.headers', '{"x-forwarded-for":"203.0.113.7, 10.0.0.1"}', true);
  perform t.ok(private.client_ip() = v_ip, 'client_ip: the first x-forwarded-for entry, hashed');
  perform set_config('request.headers', '{"x-forwarded-for":"203.0.113.7"}', true);
  perform t.ok(private.client_ip() = v_ip, 'client_ip: a single entry gives the same hash');

  -- 10 accounts times 10 wrong codes from the venue IP: 100 failures in the last 10 minutes
  perform t.owner_exec(format(
    'insert into private.rate_events (kind, user_id, ip) select ''join_fail'', gen_random_uuid(), %L from generate_series(1, 100)', v_ip));
  perform t.ok(t.owner_int(format('select count(*) from private.rate_events where kind = ''join_fail'' and ip = %L', v_ip)) = 100,
               'the venue IP has 100 failed joins');

  -- a newcomer on the same Wi-Fi, with the right code, gets in (the review's snippet B)
  perform t.as_user(t.un1());
  v_r := public.join_session(v_code, 'Nina');
  perform t.ok(v_r = jsonb_build_object('ok', true, 'session_id', v_sid), 'venue IP with 100 failures: a newcomer with the right code joins');

  -- the per-IP limit still exists: at 1000 failures the same IP is refused, even with the right code
  perform t.as_postgres();
  perform t.owner_exec(format(
    'insert into private.rate_events (kind, user_id, ip) select ''join_fail'', gen_random_uuid(), %L from generate_series(1, 900)', v_ip));
  perform t.as_user(t.un2());
  v_r := public.join_session(v_code, 'Nora');
  perform t.ok(v_r = jsonb_build_object('ok', false, 'error', 'rate_limited'), 'venue IP with 1000 failures: rate_limited');
  perform t.ok(t.owner_int(format('select count(*) from public.session_participants where session_id = %L and user_id = %L', v_sid, t.un2())) = 0,
               'the refused newcomer is not in the session');

  -- and it was the IP that did it: the same user without the header gets in
  perform t.as_postgres();
  perform set_config('request.headers', '', true);
  perform t.as_user(t.un2());
  v_r := public.join_session(v_code, 'Nora');
  perform t.ok(v_r = jsonb_build_object('ok', true, 'session_id', v_sid), 'the same newcomer without the IP header joins');
  perform t.as_postgres();
end;
$$;

rollback;
select 'PASS 03_attacks' as result;
