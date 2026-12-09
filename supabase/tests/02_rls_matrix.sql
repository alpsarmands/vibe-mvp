-- 02_rls_matrix.sql: role x table x phase matrix (spec section 6, decision D1).
-- Run: paste the whole file into the Supabase SQL editor (role postgres) and press Run, after the three
-- migrations are applied. Everything sits between begin and rollback, so no data is left behind.
-- PASS = no error, and the last result shows the single row "PASS 02_rls_matrix".
-- FAIL = the editor shows an error that starts with "FAIL" and names the role, phase and table.
--
-- Cast: H host of session S, A and B participants of S, X outsider, anon role.
-- Y host of a second session S9 with participant W: proves nothing leaks between sessions.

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

-- p_exp: {"schema.relation": expected row count, ...}; -1 means "permission denied is expected".
create function t.expect_counts(p_label text, p_exp jsonb) returns void language plpgsql as $$
declare
  k text;
  v int;
  n bigint;
  denied boolean;
begin
  for k, v in select key, value::int from jsonb_each_text(p_exp) loop
    denied := false;
    n := null;
    begin
      execute format('select count(*) from %s', k) into n;
    exception when others then
      if sqlerrm like 'permission denied%' then
        denied := true;
      else
        raise;
      end if;
    end;
    if v = -1 then
      if not denied then
        raise exception 'FAIL %: % should be permission denied, got % rows', p_label, k, n;
      end if;
    elsif denied then
      raise exception 'FAIL %: % gave permission denied, expected % rows', p_label, k, v;
    elsif n <> v then
      raise exception 'FAIL %: % expected % rows, got %', p_label, k, v, n;
    end if;
  end loop;
end;
$$;

-- Runs p_sql as the current role and expects the error message to equal p_expect
-- (or to start with "permission denied" when p_expect is 'permission denied').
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

-- ---------------------------------------------------------------------------
-- Seed, as postgres (RLS is bypassed by the table owner)
-- ---------------------------------------------------------------------------
insert into auth.users (id, aud, role) values
  ('00000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated'),   -- H host
  ('00000000-0000-4000-8000-0000000000a2', 'authenticated', 'authenticated'),   -- A
  ('00000000-0000-4000-8000-0000000000a3', 'authenticated', 'authenticated'),   -- B
  ('00000000-0000-4000-8000-0000000000a4', 'authenticated', 'authenticated'),   -- X outsider
  ('00000000-0000-4000-8000-0000000000a5', 'authenticated', 'authenticated'),   -- Y host of S9
  ('00000000-0000-4000-8000-0000000000a6', 'authenticated', 'authenticated');   -- W participant of S9

insert into public.sessions
  (id, host_id, title, prompt, join_code, solo_seconds, team_seconds, votes_per_user, phase, phase_started_at, phase_ends_at)
values
  ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000a1', 'S', 'prompt S', 'AAAAAA',
   60, 60, 3, 'solo', now(), now() + interval '60 seconds'),
  ('00000000-0000-4000-8000-0000000000e9', '00000000-0000-4000-8000-0000000000a5', 'S9', 'prompt S9', 'BBBBBB',
   60, 60, 3, 'team', now(), now() + interval '60 seconds');

insert into public.session_participants (session_id, user_id, username) values
  ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000a2', 'Alice'),
  ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000a3', 'Bob'),
  ('00000000-0000-4000-8000-0000000000e9', '00000000-0000-4000-8000-0000000000a6', 'Wendy');

insert into public.ideas (id, session_id, author_id, body) values
  ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000a2', 'idea of A'),
  ('00000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000a3', 'idea of B'),
  ('00000000-0000-4000-8000-0000000000f9', '00000000-0000-4000-8000-0000000000e9', '00000000-0000-4000-8000-0000000000a6', 'idea of W');

insert into public.idea_embeddings (idea_id, session_id, embedding) values
  ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000e1',
   (select array_agg(0.05::real) from generate_series(1, 384))::extensions.vector(384));

insert into public.idea_groups (id, session_id, rep_text, author_count, idea_count, vote_total) values
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000e1', 'group of S', 2, 2, 2),
  ('00000000-0000-4000-8000-0000000000d9', '00000000-0000-4000-8000-0000000000e9', 'group of S9', 1, 1, 1);

insert into public.idea_group_members (group_id, idea_id, session_id, body, author_name) values
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000e1', 'idea of A', null),
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-0000000000e1', 'idea of B', null),
  ('00000000-0000-4000-8000-0000000000d9', '00000000-0000-4000-8000-0000000000f9', '00000000-0000-4000-8000-0000000000e9', 'idea of W', null);

insert into public.votes (session_id, group_id, user_id) values
  ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a2'),
  ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a3'),
  ('00000000-0000-4000-8000-0000000000e9', '00000000-0000-4000-8000-0000000000d9', '00000000-0000-4000-8000-0000000000a6');

-- ---------------------------------------------------------------------------
-- Phase SOLO of session S (S9 is already in team and must stay invisible to all of H, A, B, X)
-- ---------------------------------------------------------------------------
select t.as_user('00000000-0000-4000-8000-0000000000a1');   -- H
select t.expect_counts('solo H', '{
  "public.sessions": 1, "public.session_participants": 2, "public.ideas": 0, "public.idea_embeddings": -1,
  "public.idea_groups": 0, "public.idea_group_members": 0, "public.votes": 0,
  "public.board_groups": 0, "public.ideas_visible": 0, "private.rate_events": -1}'::jsonb);

select t.as_user('00000000-0000-4000-8000-0000000000a2');   -- A
select t.expect_counts('solo A', '{
  "public.sessions": 1, "public.session_participants": 2, "public.ideas": 1, "public.idea_embeddings": -1,
  "public.idea_groups": 0, "public.idea_group_members": 0, "public.votes": 1,
  "public.board_groups": 0, "public.ideas_visible": 0, "private.rate_events": -1}'::jsonb);

select t.as_user('00000000-0000-4000-8000-0000000000a3');   -- B
select t.expect_counts('solo B', '{
  "public.sessions": 1, "public.session_participants": 2, "public.ideas": 1, "public.idea_embeddings": -1,
  "public.idea_groups": 0, "public.idea_group_members": 0, "public.votes": 1,
  "public.board_groups": 0, "public.ideas_visible": 0, "private.rate_events": -1}'::jsonb);

select t.as_user('00000000-0000-4000-8000-0000000000a4');   -- X
select t.expect_counts('solo X', '{
  "public.sessions": 0, "public.session_participants": 0, "public.ideas": 0, "public.idea_embeddings": -1,
  "public.idea_groups": 0, "public.idea_group_members": 0, "public.votes": 0,
  "public.board_groups": 0, "public.ideas_visible": 0, "private.rate_events": -1}'::jsonb);

select t.as_anon();                                         -- anon: permission denied everywhere
select t.expect_counts('solo anon', '{
  "public.sessions": -1, "public.session_participants": -1, "public.ideas": -1, "public.idea_embeddings": -1,
  "public.idea_groups": -1, "public.idea_group_members": -1, "public.votes": -1,
  "public.board_groups": -1, "public.ideas_visible": -1, "private.rate_events": -1}'::jsonb);

-- ---------------------------------------------------------------------------
-- Phase TEAM of session S
-- ---------------------------------------------------------------------------
select t.as_postgres();
update public.sessions set phase = 'team' where id = '00000000-0000-4000-8000-0000000000e1';

select t.as_user('00000000-0000-4000-8000-0000000000a1');   -- H
select t.expect_counts('team H', '{
  "public.sessions": 1, "public.session_participants": 2, "public.ideas": 0, "public.idea_embeddings": -1,
  "public.idea_groups": 1, "public.idea_group_members": 2, "public.votes": 0,
  "public.board_groups": 1, "public.ideas_visible": 2, "private.rate_events": -1}'::jsonb);

select t.as_user('00000000-0000-4000-8000-0000000000a2');   -- A
select t.expect_counts('team A', '{
  "public.sessions": 1, "public.session_participants": 2, "public.ideas": 1, "public.idea_embeddings": -1,
  "public.idea_groups": 1, "public.idea_group_members": 2, "public.votes": 1,
  "public.board_groups": 1, "public.ideas_visible": 2, "private.rate_events": -1}'::jsonb);

select t.as_user('00000000-0000-4000-8000-0000000000a3');   -- B
select t.expect_counts('team B', '{
  "public.sessions": 1, "public.session_participants": 2, "public.ideas": 1, "public.idea_embeddings": -1,
  "public.idea_groups": 1, "public.idea_group_members": 2, "public.votes": 1,
  "public.board_groups": 1, "public.ideas_visible": 2, "private.rate_events": -1}'::jsonb);

select t.as_user('00000000-0000-4000-8000-0000000000a4');   -- X
select t.expect_counts('team X', '{
  "public.sessions": 0, "public.session_participants": 0, "public.ideas": 0, "public.idea_embeddings": -1,
  "public.idea_groups": 0, "public.idea_group_members": 0, "public.votes": 0,
  "public.board_groups": 0, "public.ideas_visible": 0, "private.rate_events": -1}'::jsonb);

select t.as_anon();
select t.expect_counts('team anon', '{
  "public.sessions": -1, "public.session_participants": -1, "public.ideas": -1, "public.idea_embeddings": -1,
  "public.idea_groups": -1, "public.idea_group_members": -1, "public.votes": -1,
  "public.board_groups": -1, "public.ideas_visible": -1, "private.rate_events": -1}'::jsonb);

-- ---------------------------------------------------------------------------
-- Details inside the team phase: own votes only, anonymous names, session isolation
-- ---------------------------------------------------------------------------
select t.as_user('00000000-0000-4000-8000-0000000000a2');   -- A
do $$
begin
  perform t.ok((select my_votes from public.board_groups where id = '00000000-0000-4000-8000-0000000000d1') = 1,
               'A sees my_votes = 1 on the group A voted for');
  perform t.ok((select vote_total from public.board_groups where id = '00000000-0000-4000-8000-0000000000d1') = 2,
               'A sees the total of the group (2) without seeing who voted');
  perform t.ok(not exists (select 1 from public.votes where user_id <> (select auth.uid())),
               'A can not read anyone else''s vote row');
  perform t.ok(not exists (select 1 from public.ideas where author_id <> (select auth.uid())),
               'A can not read anyone else''s idea');
  perform t.ok(not exists (select 1 from public.ideas_visible where author_name is not null),
               'anonymous session: author_name is null for every note');
  perform t.ok(not exists (select 1 from public.board_groups where session_id <> '00000000-0000-4000-8000-0000000000e1'),
               'A sees no group of the other session S9');
  perform t.ok(not exists (select 1 from public.sessions where id = '00000000-0000-4000-8000-0000000000e9'),
               'A does not see session S9');
end;
$$;

select t.as_user('00000000-0000-4000-8000-0000000000a1');   -- H
do $$
begin
  perform t.ok((select my_votes from public.board_groups where id = '00000000-0000-4000-8000-0000000000d1') = 0,
               'H (no votes) sees my_votes = 0');
end;
$$;

-- ---------------------------------------------------------------------------
-- Phase RESULTS: the board stays readable for members, closed for outsiders
-- ---------------------------------------------------------------------------
select t.as_postgres();
update public.sessions set phase = 'results', ended_at = now() where id = '00000000-0000-4000-8000-0000000000e1';
select t.as_user('00000000-0000-4000-8000-0000000000a2');
select t.expect_counts('results A', '{"public.board_groups": 1, "public.ideas_visible": 2, "public.sessions": 1}'::jsonb);
select t.as_user('00000000-0000-4000-8000-0000000000a4');
select t.expect_counts('results X', '{"public.board_groups": 0, "public.ideas_visible": 0, "public.sessions": 0}'::jsonb);

-- ---------------------------------------------------------------------------
-- Writes: nobody holds INSERT, UPDATE, DELETE or TRUNCATE on any table
-- ---------------------------------------------------------------------------
select t.as_user('00000000-0000-4000-8000-0000000000a2');   -- A
do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('sessions', 'title'), ('session_participants', 'username'), ('ideas', 'body'),
      ('idea_groups', 'vote_total'), ('idea_group_members', 'body'), ('votes', 'created_at')) as x (tbl, col)
  loop
    perform t.err(format('insert into public.%I default values', r.tbl), 'permission denied', 'A insert into ' || r.tbl);
    perform t.err(format('update public.%I set %I = %I', r.tbl, r.col, r.col), 'permission denied', 'A update ' || r.tbl);
    perform t.err(format('delete from public.%I', r.tbl), 'permission denied', 'A delete from ' || r.tbl);
    perform t.err(format('truncate public.%I', r.tbl), 'permission denied', 'A truncate ' || r.tbl);
  end loop;
  perform t.err('insert into public.idea_embeddings default values', 'permission denied', 'A insert idea_embeddings');
  perform t.err('update public.sessions set phase = ''team''', 'permission denied', 'A moves the phase directly');
end;
$$;

select t.as_anon();
do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('sessions', 'title'), ('session_participants', 'username'), ('ideas', 'body'),
      ('idea_groups', 'vote_total'), ('idea_group_members', 'body'), ('votes', 'created_at')) as x (tbl, col)
  loop
    perform t.err(format('insert into public.%I default values', r.tbl), 'permission denied', 'anon insert into ' || r.tbl);
    perform t.err(format('update public.%I set %I = %I', r.tbl, r.col, r.col), 'permission denied', 'anon update ' || r.tbl);
    perform t.err(format('delete from public.%I', r.tbl), 'permission denied', 'anon delete from ' || r.tbl);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Leaving a session closes the reads at once (A's participant row is deleted)
-- Note: A's own ideas stay readable (the ideas policy is "author_id = me"); everything shared closes.
-- ---------------------------------------------------------------------------
select t.as_postgres();
update public.sessions set phase = 'team', ended_at = null where id = '00000000-0000-4000-8000-0000000000e1';
delete from public.session_participants
 where session_id = '00000000-0000-4000-8000-0000000000e1' and user_id = '00000000-0000-4000-8000-0000000000a2';
select t.as_user('00000000-0000-4000-8000-0000000000a2');
select t.expect_counts('removed A', '{
  "public.sessions": 0, "public.session_participants": 0, "public.ideas": 1,
  "public.idea_groups": 0, "public.idea_group_members": 0, "public.votes": 1,
  "public.board_groups": 0, "public.ideas_visible": 0}'::jsonb);

select t.as_postgres();
rollback;
select 'PASS 02_rls_matrix' as result;
