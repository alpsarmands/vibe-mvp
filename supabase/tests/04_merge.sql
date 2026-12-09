-- 04_merge.sql: the clustering of the merging phase (spec section 4), on vectors we choose ourselves.
-- Run: paste the whole file into the Supabase SQL editor (role postgres) and press Run, after the three
-- migrations are applied. Everything sits between begin and rollback, so no data is left behind.
-- PASS = no error, and the last result shows the single row "PASS 04_merge".
-- FAIL = the editor shows an error that starts with "FAIL" and names the broken rule.
-- Takes a few seconds: the last block clusters 1000 ideas of 384 dimensions and times it.
--
-- The embeddings are not made by the model here. They are unit vectors on the axes of the 384-dimension space,
-- so the cosine similarity is known exactly:
--   e1 = axis 1, e2 = axis 2, e3 = axis 3 (cosine between two different axes = 0)
--   v3 = 0.70710678 * e2 + 0.70710678 * e3  (cosine to e2 = 0.707107, to e1 = 0)
-- Ideas (author in brackets), all in one session S with the default threshold 0.92 (the only cosines here are 0, 0.707 and 1, so the groups are the same at any threshold from 0.75 to 0.99):
--   i1 Solar roof tiles (A, e1)            i2 Rooftop solar panels (B, e1)     i5 Solar roof tiles again (A, e1)
--   i3 Free bus tickets (A, e2)            i6 Cheaper transit (B, v3)
--   i4 No embedding yet (B, none)          i7 Zero vector idea (A, zero vector, if the database accepts one)
-- All ideas are created in one transaction, so created_at is identical and the order is decided by the random
-- id. The expected groups below do not depend on that order (that is part of what is tested).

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

create function t.put(p_key text, p_val text) returns void language plpgsql as $$
begin
  perform set_config('t.' || p_key, p_val, true);
end;
$$;
create function t.getu(p_key text) returns uuid language sql as $$
  select current_setting('t.' || p_key)::uuid;
$$;

-- A 384-dimension vector as text: weight p_w1 on axis p_i1, weight p_w2 on axis p_i2, zero elsewhere.
create function t.vec(p_i1 int, p_w1 float8, p_i2 int default null, p_w2 float8 default 0) returns text
language sql immutable as $$
  select '[' || string_agg(
           case when g = p_i1 then p_w1::text when g = p_i2 then p_w2::text else '0' end, ',' order by g) || ']'
    from generate_series(1, 384) g
$$;

-- group of an idea, number of groups, number of members, and the partition as one string
-- (member bodies per group, groups sorted), so two runs can be compared although the group ids change.
create function t.grp(p_idea uuid) returns uuid language sql stable as $$
  select group_id from public.idea_group_members where idea_id = p_idea
$$;
create function t.groups(p_sid uuid) returns int language sql stable as $$
  select count(*)::int from public.idea_groups where session_id = p_sid
$$;
create function t.members(p_sid uuid) returns int language sql stable as $$
  select count(*)::int from public.idea_group_members where session_id = p_sid
$$;
create function t.sig(p_sid uuid) returns text language sql stable as $$
  select coalesce(string_agg(x.s, ' | ' order by x.s), '')
    from (select string_agg(m.body, ', ' order by m.body) as s
            from public.idea_group_members m
           where m.session_id = p_sid
           group by m.group_id) x
$$;

create function t.uh() returns uuid language sql immutable as $$ select '00000000-0000-4000-8000-0000000000c1'::uuid $$;
create function t.ua() returns uuid language sql immutable as $$ select '00000000-0000-4000-8000-0000000000c2'::uuid $$;
create function t.ub() returns uuid language sql immutable as $$ select '00000000-0000-4000-8000-0000000000c3'::uuid $$;

insert into auth.users (id, aud, role) values
  (t.uh(), 'authenticated', 'authenticated'),
  (t.ua(), 'authenticated', 'authenticated'),
  (t.ub(), 'authenticated', 'authenticated');

-- ===========================================================================
-- 1. Session S: three people, seven ideas, five embeddings through the real RPC
-- ===========================================================================
do $$
declare
  v_r jsonb;
  v_sid uuid;
  v_code text;
  i1 uuid; i2 uuid; i3 uuid; i4 uuid; i5 uuid; i6 uuid; i7 uuid;
  v_zero_ok boolean := true;
begin
  perform t.as_user(t.uh());
  v_r := public.create_session('Merge test', 'Prompt', 60, 60, 3, true);
  v_sid := (v_r ->> 'session_id')::uuid;
  v_code := v_r ->> 'join_code';
  perform t.put('sid', v_sid::text);

  perform t.as_user(t.ua());
  perform t.ok((public.join_session(v_code, 'Alice') ->> 'ok')::boolean, 'A joins');
  perform t.as_user(t.ub());
  perform t.ok((public.join_session(v_code, 'Bob') ->> 'ok')::boolean, 'B joins');
  perform t.as_user(t.uh());
  perform public.advance_phase(v_sid, 'lobby');

  perform t.as_user(t.ua());
  i1 := public.add_idea(v_sid, 'Solar roof tiles');
  i3 := public.add_idea(v_sid, 'Free bus tickets');
  i5 := public.add_idea(v_sid, 'Solar roof tiles again');
  i7 := public.add_idea(v_sid, 'Zero vector idea');
  perform t.ok(public.save_idea_embedding(i1, 'Solar roof tiles', t.vec(1, 1)), 'embedding i1 saved');
  perform t.ok(public.save_idea_embedding(i3, 'Free bus tickets', t.vec(2, 1)), 'embedding i3 saved');
  perform t.ok(public.save_idea_embedding(i5, 'Solar roof tiles again', t.vec(1, 1)), 'embedding i5 saved');
  -- the RPC refuses a zero vector, which is right: nothing but the zero vector itself is refused
  begin
    perform public.save_idea_embedding(i7, 'Zero vector idea', t.vec(1, 0));
    raise exception 'FAIL: the RPC accepted a zero vector';
  exception when others then
    if sqlerrm <> 'invalid_input' then
      raise;
    end if;
  end;

  perform t.as_user(t.ub());
  i2 := public.add_idea(v_sid, 'Rooftop solar panels');
  i4 := public.add_idea(v_sid, 'No embedding yet');
  i6 := public.add_idea(v_sid, 'Cheaper transit');
  perform t.ok(public.save_idea_embedding(i2, 'Rooftop solar panels', t.vec(1, 1)), 'embedding i2 saved');
  perform t.ok(public.save_idea_embedding(i6, 'Cheaper transit', t.vec(2, 0.70710678, 3, 0.70710678)), 'embedding i6 saved');

  -- Defence in depth: if a zero vector ever got into the table (it can not through the RPC), the clustering
  -- must still keep it alone. Insert one directly. If pgvector refuses it here, that case simply does not exist.
  perform t.as_postgres();
  begin
    insert into public.idea_embeddings (idea_id, session_id, embedding)
    values (i7, v_sid, t.vec(1, 0)::extensions.vector(384));
  exception when others then
    v_zero_ok := false;
    raise notice '04_merge: the database refused a zero vector (sqlstate %), that sub-case is skipped', sqlstate;
  end;

  perform t.put('i1', i1::text); perform t.put('i2', i2::text); perform t.put('i3', i3::text);
  perform t.put('i4', i4::text); perform t.put('i5', i5::text); perform t.put('i6', i6::text);
  perform t.put('i7', i7::text);
  perform t.ok((select count(*) from public.idea_embeddings where session_id = v_sid) = 5 + (case when v_zero_ok then 1 else 0 end),
               'the expected number of embeddings is stored');
end;
$$;

-- ===========================================================================
-- 2. Other sessions: one holds the same vector as the v1 group (isolation), one is empty
-- ===========================================================================
do $$
declare
  v_r jsonb;
  v_s2 uuid;
  v_s3 uuid;
  v_code text;
  j1 uuid;
begin
  -- S2: one idea with EXACTLY the vector of the e1 group of S
  perform t.as_user(t.uh());
  v_r := public.create_session('Other session', 'Prompt', 60, 60, 3, true);
  v_s2 := (v_r ->> 'session_id')::uuid;
  v_code := v_r ->> 'join_code';
  perform t.put('sid2', v_s2::text);
  perform t.as_user(t.ua());
  perform t.ok((public.join_session(v_code, 'Alice') ->> 'ok')::boolean, 'A joins S2');
  perform t.as_user(t.uh());
  perform public.advance_phase(v_s2, 'lobby');
  perform t.as_user(t.ua());
  j1 := public.add_idea(v_s2, 'Solar roof tiles');
  perform t.ok(public.save_idea_embedding(j1, 'Solar roof tiles', t.vec(1, 1)), 'embedding j1 saved');
  perform t.as_user(t.uh());
  perform public.advance_phase(v_s2, 'solo');
  perform t.ok(public.advance_phase(v_s2, 'merging') ->> 'phase' = 'team', 'S2 reaches team');
  perform t.as_postgres();
  perform t.ok(t.groups(v_s2) = 1 and t.members(v_s2) = 1, 'S2 has one group with its one idea');
  perform t.ok((select idea_count from public.idea_groups where session_id = v_s2) = 1, 'S2 group: idea_count 1');

  -- S3: nobody joined and nothing was written. All four phases pass and the clustering finds nothing to do.
  perform t.as_user(t.uh());
  v_r := public.create_session('Empty session', 'Prompt', 60, 60, 3, true);
  v_s3 := (v_r ->> 'session_id')::uuid;
  perform public.advance_phase(v_s3, 'lobby');
  perform public.advance_phase(v_s3, 'solo');
  perform t.ok(public.advance_phase(v_s3, 'merging') ->> 'phase' = 'team', 'an empty session reaches team');
  perform t.as_postgres();
  perform t.ok(t.groups(v_s3) = 0 and t.members(v_s3) = 0, 'an empty session has no groups');
  perform private.cluster_session(v_s3);
  perform t.ok(t.groups(v_s3) = 0, 'clustering an empty session again changes nothing');
  perform private.cluster_session(gen_random_uuid());     -- unknown session: returns, no error
end;
$$;

-- ===========================================================================
-- 3. S to the team phase: the real route, default threshold 0.92
-- ===========================================================================
do $$
declare
  v_sid uuid := t.getu('sid');
  i1 uuid := t.getu('i1'); i2 uuid := t.getu('i2'); i3 uuid := t.getu('i3'); i4 uuid := t.getu('i4');
  i5 uuid := t.getu('i5'); i6 uuid := t.getu('i6'); i7 uuid := t.getu('i7');
  v_g uuid;
begin
  perform t.as_user(t.uh());
  perform public.advance_phase(v_sid, 'solo');
  perform t.ok(public.advance_phase(v_sid, 'merging') ->> 'phase' = 'team', 'S reaches team');
  perform t.as_postgres();

  perform t.ok(t.groups(v_sid) = 5, 'seven ideas make five groups at the default 0.92');
  perform t.ok(t.members(v_sid) = 7, 'every idea is a member of exactly one group');
  perform t.ok((select count(distinct idea_id) from public.idea_group_members where session_id = v_sid) = 7,
               'no idea sits in two groups');

  v_g := t.grp(i1);
  perform t.ok(t.grp(i2) = v_g and t.grp(i5) = v_g, 'the three ideas with the e1 vector share one group');
  perform t.ok((select idea_count from public.idea_groups where id = v_g) = 3, 'e1 group: idea_count 3');
  perform t.ok((select author_count from public.idea_groups where id = v_g) = 2, 'e1 group: author_count 2 (A twice, B once)');
  perform t.ok((select rep_text from public.idea_groups where id = v_g) = 'Solar roof tiles', 'e1 group: rep_text is the shortest body');
  perform t.ok((select vote_total from public.idea_groups where id = v_g) = 0, 'a new group has no votes');

  perform t.ok(t.grp(i3) <> v_g and t.grp(i6) <> v_g and t.grp(i3) <> t.grp(i6),
               'e2 and v3 (cosine 0.707) stay apart at the default 0.92');
  perform t.ok((select idea_count from public.idea_groups where id = t.grp(i3)) = 1, 'e2 group: one idea');
  perform t.ok((select idea_count from public.idea_groups where id = t.grp(i6)) = 1, 'v3 group: one idea');
  perform t.ok((select idea_count from public.idea_groups where id = t.grp(i4)) = 1, 'an idea without embedding is alone');
  perform t.ok((select idea_count from public.idea_groups where id = t.grp(i7)) = 1, 'the zero vector idea is alone');
  perform t.ok(not exists (select 1 from public.idea_groups where session_id = v_sid and (vote_total <> 0 or author_count < 1 or idea_count < 1)),
               'every group has sane counters');
  perform t.ok(not exists (select 1 from public.idea_groups g
                            where g.session_id = v_sid
                              and g.idea_count <> (select count(*) from public.idea_group_members m where m.group_id = g.id)),
               'idea_count equals the number of members, per group');
  perform t.ok((select body from public.idea_group_members where idea_id = i2) = 'Rooftop solar panels',
               'the member row keeps the original text');
  perform t.ok(not exists (select 1 from public.idea_group_members where session_id = v_sid and author_name is not null),
               'anonymous session: no member carries a name');
  -- S2 is untouched by S and never mixed in
  perform t.ok(not exists (select 1 from public.idea_group_members m join public.ideas i on i.id = m.idea_id
                            where m.session_id = v_sid and i.session_id <> v_sid),
               'no idea of another session sits in a group of S');
  perform t.ok(t.groups(t.getu('sid2')) = 1, 'S2 still has exactly its one group');
end;
$$;

-- ===========================================================================
-- 4. Re-running, thresholds, names, a participant who left
-- ===========================================================================
do $$
declare
  v_sid uuid := t.getu('sid');
  i1 uuid := t.getu('i1'); i2 uuid := t.getu('i2'); i3 uuid := t.getu('i3'); i4 uuid := t.getu('i4');
  i5 uuid := t.getu('i5'); i6 uuid := t.getu('i6'); i7 uuid := t.getu('i7');
  v_before text;
  v_g uuid;
begin
  perform t.as_postgres();

  -- re-running gives the same partition (the ids of the groups change, the members do not)
  v_before := t.sig(v_sid);
  perform private.cluster_session(v_sid);
  perform t.ok(t.sig(v_sid) = v_before, 'a second run gives the same groups');
  perform t.ok(t.groups(v_sid) = 5 and t.members(v_sid) = 7, 'a second run does not duplicate groups or members');
  perform private.cluster_session(v_sid);
  perform t.ok(t.sig(v_sid) = v_before, 'a third run gives the same groups');
  perform t.ok(t.members(t.getu('sid2')) = 1, 'running S does not touch S2');

  -- 0.7: the 0.707 idea joins the e2 group
  update public.sessions set merge_threshold = 0.7 where id = v_sid;
  perform private.cluster_session(v_sid);
  perform t.ok(t.groups(v_sid) = 4, 'threshold 0.7: 4 groups');
  perform t.ok(t.grp(i3) = t.grp(i6), 'threshold 0.7: e2 and v3 are one group');
  v_g := t.grp(i3);
  perform t.ok((select idea_count from public.idea_groups where id = v_g) = 2 and
               (select author_count from public.idea_groups where id = v_g) = 2, 'threshold 0.7: idea_count 2, author_count 2');
  perform t.ok((select rep_text from public.idea_groups where id = v_g) = 'Cheaper transit', 'threshold 0.7: rep_text is the shorter text');
  perform t.ok(t.grp(i1) <> v_g and t.grp(i4) <> v_g and t.grp(i7) <> v_g, 'threshold 0.7: nothing else joined');
  perform t.ok((select idea_count from public.idea_groups where id = t.grp(i1)) = 3, 'threshold 0.7: the e1 group is still 3 ideas');

  -- the boundary: 0.707 is below the similarity 0.707107, 0.71 is above it
  update public.sessions set merge_threshold = 0.707 where id = v_sid;
  perform private.cluster_session(v_sid);
  perform t.ok(t.groups(v_sid) = 4, 'threshold 0.707: merged (0.707107 >= 0.707)');
  update public.sessions set merge_threshold = 0.71 where id = v_sid;
  perform private.cluster_session(v_sid);
  perform t.ok(t.groups(v_sid) = 5, 'threshold 0.71: apart (0.707107 < 0.71)');

  -- the two ends of the allowed range
  update public.sessions set merge_threshold = 0.99 where id = v_sid;
  perform private.cluster_session(v_sid);
  perform t.ok(t.groups(v_sid) = 5, 'threshold 0.99: 5 groups');
  perform t.ok((select idea_count from public.idea_groups where id = t.grp(i1)) = 3,
               'threshold 0.99: identical vectors still merge (float noise does not split them)');
  update public.sessions set merge_threshold = 0.5 where id = v_sid;
  perform private.cluster_session(v_sid);
  perform t.ok(t.groups(v_sid) = 4 and t.grp(i3) = t.grp(i6), 'threshold 0.5: e2 and v3 merge');
  perform t.ok(t.grp(i1) <> t.grp(i3), 'threshold 0.5: orthogonal vectors (cosine 0) never merge');

  -- back to the default: the groups are the ones of the first run
  update public.sessions set merge_threshold = 0.85 where id = v_sid;
  perform private.cluster_session(v_sid);
  perform t.ok(t.sig(v_sid) = v_before, 'back at 0.85: the first partition again');

  -- the zero vector (if it exists) and the unembedded idea never merge, whatever the threshold
  update public.sessions set merge_threshold = 0.5 where id = v_sid;
  perform private.cluster_session(v_sid);
  perform t.ok((select idea_count from public.idea_groups where id = t.grp(i7)) = 1, 'threshold 0.5: the zero vector idea is alone');
  perform t.ok((select idea_count from public.idea_groups where id = t.grp(i4)) = 1, 'threshold 0.5: the unembedded idea is alone');
  update public.sessions set merge_threshold = 0.85 where id = v_sid;
  perform private.cluster_session(v_sid);

  -- a session that shows names: the member rows carry the username
  update public.sessions set anonymous = false where id = v_sid;
  perform private.cluster_session(v_sid);
  perform t.ok((select author_name from public.idea_group_members where idea_id = i1) = 'Alice', 'names shown: i1 by Alice');
  perform t.ok((select author_name from public.idea_group_members where idea_id = i2) = 'Bob', 'names shown: i2 by Bob');
  perform t.ok(not exists (select 1 from public.idea_group_members where session_id = v_sid and author_name is null),
               'names shown: every member has a name');
  perform t.ok(t.sig(v_sid) = v_before, 'names shown: the grouping is the same');
  update public.sessions set anonymous = true where id = v_sid;
  perform private.cluster_session(v_sid);
  perform t.ok(not exists (select 1 from public.idea_group_members where session_id = v_sid and author_name is not null),
               'anonymous again: no names');

  -- an author who is no longer a participant: no error, the name is simply missing
  update public.sessions set anonymous = false where id = v_sid;
  delete from public.session_participants where session_id = v_sid and user_id = t.ub();
  perform private.cluster_session(v_sid);
  perform t.ok(t.members(v_sid) = 7, 'a participant who left: all 7 ideas are still grouped');
  perform t.ok((select author_name from public.idea_group_members where idea_id = i2) is null, 'a participant who left: no name');
  perform t.ok((select author_name from public.idea_group_members where idea_id = i1) = 'Alice', 'a participant who left: the others keep theirs');
  perform t.ok((select author_count from public.idea_groups where id = t.grp(i1)) = 2, 'a participant who left: author_count still counts B');
end;
$$;

-- ===========================================================================
-- 4b. The group headline (rep_text): the shortest body with at least 3 letters or digits (review C2, D11);
--     if no body in the group has that many, the shortest body, as before
-- ===========================================================================
do $$
declare
  v_r jsonb;
  v_sid uuid;
  v_code text;
  i1 uuid; i2 uuid; i3 uuid; i4 uuid;
begin
  perform t.as_postgres();
  insert into auth.users (id, aud, role) values ('00000000-0000-4000-8000-0000000000c4', 'authenticated', 'authenticated');
  perform t.as_user('00000000-0000-4000-8000-0000000000c4');
  v_r := public.create_session('Headline test', 'Prompt', 60, 60, 3, true);
  v_sid := (v_r ->> 'session_id')::uuid;
  v_code := v_r ->> 'join_code';
  perform t.as_user(t.ua());
  perform t.ok((public.join_session(v_code, 'Alice') ->> 'ok')::boolean, 'A joins the headline session');
  perform t.as_user('00000000-0000-4000-8000-0000000000c4');
  perform public.advance_phase(v_sid, 'lobby');

  -- group 1 (axis 1): 'x' is the shortest, but only 'Solar roof tiles' has 3 letters or digits
  -- group 2 (axis 2): neither '?!' nor 'q' has 3 letters or digits, so the shortest wins: 'q'
  perform t.as_user(t.ua());
  i1 := public.add_idea(v_sid, 'x');
  i2 := public.add_idea(v_sid, 'Solar roof tiles');
  i3 := public.add_idea(v_sid, '?!');
  i4 := public.add_idea(v_sid, 'q');
  perform t.ok(public.save_idea_embedding(i1, 'x', t.vec(1, 1)), 'embedding of x saved');
  perform t.ok(public.save_idea_embedding(i2, 'Solar roof tiles', t.vec(1, 1)), 'embedding of Solar roof tiles saved');
  perform t.ok(public.save_idea_embedding(i3, '?!', t.vec(2, 1)), 'embedding of ?! saved');
  perform t.ok(public.save_idea_embedding(i4, 'q', t.vec(2, 1)), 'embedding of q saved');

  perform t.as_user('00000000-0000-4000-8000-0000000000c4');
  perform public.advance_phase(v_sid, 'solo');
  perform t.ok(public.advance_phase(v_sid, 'merging') ->> 'phase' = 'team', 'the headline session reaches team');
  perform t.as_postgres();

  perform t.ok(t.groups(v_sid) = 2 and t.grp(i1) = t.grp(i2) and t.grp(i3) = t.grp(i4) and t.grp(i1) <> t.grp(i3),
               'headline test: two groups, x with Solar roof tiles, ?! with q');
  perform t.ok((select rep_text from public.idea_groups where id = t.grp(i1)) = 'Solar roof tiles',
               'rep_text: x and Solar roof tiles give Solar roof tiles');
  perform t.ok((select rep_text from public.idea_groups where id = t.grp(i3)) = 'q',
               'rep_text: no body with 3 letters or digits gives the shortest body');
end;
$$;

-- ===========================================================================
-- 5. Size: 1000 ideas in 100 topics (10 noisy copies each), exact search, timed
--    The authenticated role has an 8 second statement timeout: the whole merge must stay well under it.
-- ===========================================================================
do $$
declare
  v_r jsonb;
  v_s4 uuid;
  v_topic float8[];
  v_id uuid;
  k int;
  c int;
  v_t0 timestamptz;
  v_ms numeric;
  v_before text;
begin
  perform t.as_user(t.uh());
  v_r := public.create_session('Big session', 'Prompt', 60, 60, 3, true);
  v_s4 := (v_r ->> 'session_id')::uuid;
  perform t.as_postgres();

  -- 1000 direct inserts would each send a broadcast: switch that trigger off for this test (rolled back)
  alter table public.ideas disable trigger ideas_broadcast_count;
  for k in 1..100 loop
    select array_agg(random() * 2 - 1) into v_topic from generate_series(1, 384);
    for c in 1..10 loop
      insert into public.ideas (session_id, author_id, body)
      values (v_s4, case when c % 2 = 0 then t.ua() else t.ub() end, 'topic ' || k || ' copy ' || c)
      returning id into v_id;
      insert into public.idea_embeddings (idea_id, session_id, embedding)
      select v_id, v_s4,
             (array(select v_topic[d] + (random() * 2 - 1) * 0.05 from generate_series(1, 384) d))::extensions.vector(384);
    end loop;
  end loop;
  perform t.ok((select count(*) from public.ideas where session_id = v_s4) = 1000, '1000 ideas inserted');
  perform t.ok((select count(*) from public.idea_embeddings where session_id = v_s4) = 1000, '1000 embeddings inserted');

  v_t0 := clock_timestamp();
  perform private.cluster_session(v_s4);
  v_ms := extract(epoch from clock_timestamp() - v_t0) * 1000;

  perform t.ok(t.groups(v_s4) = 100, '1000 ideas in 100 topics make 100 groups');
  perform t.ok(t.members(v_s4) = 1000, 'every one of the 1000 ideas is in a group');
  perform t.ok(not exists (select 1 from public.idea_groups where session_id = v_s4 and (idea_count <> 10 or author_count <> 2)),
               'every group holds 10 ideas by 2 authors');
  perform t.ok(v_ms < 8000, 'clustering 1000 ideas took ' || round(v_ms) || ' ms, the limit is 8000 ms');

  v_before := t.sig(v_s4);
  perform private.cluster_session(v_s4);
  perform t.ok(t.sig(v_s4) = v_before, 'a second run on 1000 ideas gives the same groups');
end;
$$;

rollback;
select 'PASS 04_merge' as result;
