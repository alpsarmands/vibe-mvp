-- patch_d11.sql: brings the LIVE database up to date with the security review fixes of decision D11.
-- Paste the whole file into the Supabase SQL editor and press Run. Safe to run twice (create or replace).
-- Contents, copied verbatim from supabase/migrations/20261209120200_rpcs.sql:
--   public.join_session       C3: per-IP failed-join cap 100 -> 1000 (per-user cap stays 10)
--   public.add_idea           N3: rejects zero-width, bidi-control and control characters (error invalid_input)
--   public.update_idea        N3: same rule
--   private.cluster_session   C2 (cheap part): group headline = shortest body with 3+ letters or digits
-- No grants are needed: create or replace keeps the existing owner and execute privileges of each function.
-- After running, re-run supabase/tests/03_attacks.sql and 04_merge.sql (each ends with a PASS row).
-- Note: groups already merged keep their old headline; the new rule applies the next time a session is merged.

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
