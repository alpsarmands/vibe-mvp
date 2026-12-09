-- 01_catalog.sql: reads the catalog and proves the structural security rules (spec section 6).
-- Run: paste the whole file into the Supabase SQL editor (role postgres) and press Run, after the three
-- migrations are applied. It changes nothing: everything sits between begin and rollback.
-- PASS = no error, and the last result shows the single row "PASS 01_catalog".
-- FAIL = the editor shows an error that starts with "FAIL:" and names the broken rule.

begin;

create schema t;
create function t.ok(p_cond boolean, p_label text) returns void language plpgsql as $$
begin
  if p_cond is distinct from true then
    raise exception 'FAIL: %', p_label;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. RLS on every table, no "using (true)", reads only
-- ---------------------------------------------------------------------------
do $$
begin
  perform t.ok(
    (select count(*) from pg_tables
      where (schemaname = 'public' and tablename in
               ('sessions', 'session_participants', 'ideas', 'idea_embeddings', 'idea_groups', 'idea_group_members', 'votes'))
         or (schemaname = 'private' and tablename = 'rate_events')) = 8,
    'all 8 expected tables exist');

  perform t.ok(
    not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                 where n.nspname in ('public', 'private') and c.relkind in ('r', 'p') and not c.relrowsecurity),
    'every table in public and private has row level security on');

  perform t.ok(
    not exists (select 1 from pg_policies
                 where schemaname in ('public', 'private') and (qual = 'true' or with_check = 'true')),
    'no policy in public or private is "using (true)" or "with check (true)"');

  perform t.ok(
    not exists (select 1 from pg_policies where schemaname = 'public' and cmd <> 'SELECT'),
    'no INSERT, UPDATE, DELETE or ALL policy on any public table (writes only through the RPCs)');

  perform t.ok(
    not exists (select 1 from pg_policies
                 where schemaname = 'public' and roles <> array['authenticated']::name[]),
    'every public policy is for the authenticated role only');

  perform t.ok(
    (select count(*) from pg_policies where schemaname = 'public'
        and tablename in ('sessions', 'session_participants', 'ideas', 'idea_groups', 'idea_group_members', 'votes')) = 6,
    'exactly one SELECT policy on each of the 6 readable tables');

  perform t.ok(
    not exists (select 1 from pg_policies
                 where (schemaname = 'public' and tablename = 'idea_embeddings')
                    or (schemaname = 'private' and tablename = 'rate_events')),
    'idea_embeddings and private.rate_events have no policy at all');

  perform t.ok(
    not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname in ('public', 'private')),
    'no table of ours is in the supabase_realtime publication (no postgres_changes)');
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Views are security_invoker, and the board views carry no author column
-- ---------------------------------------------------------------------------
do $$
begin
  perform t.ok(
    (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'v' and c.relname in ('board_groups', 'ideas_visible')) = 2,
    'views board_groups and ideas_visible exist');

  perform t.ok(
    not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                 where n.nspname = 'public' and c.relkind = 'v'
                   and not coalesce('security_invoker=true' = any (c.reloptions), false)),
    'every view in public has security_invoker=true');

  perform t.ok(
    not exists (select 1 from information_schema.columns
                 where table_schema = 'public'
                   and table_name in ('idea_groups', 'idea_group_members', 'board_groups', 'ideas_visible')
                   and column_name in ('author_id', 'user_id')),
    'no author_id or user_id column in idea_groups, idea_group_members, board_groups, ideas_visible');
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. SECURITY DEFINER hygiene, function privileges
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
  v_public_api text[] := array[
    'public.create_session(text,text,integer,integer,integer,boolean,real)',
    'public.join_session(text,text)',
    'public.get_session_state(uuid)',
    'public.advance_phase(uuid,text)',
    'public.pause_timer(uuid)',
    'public.resume_timer(uuid)',
    'public.adjust_timer(uuid,integer)',
    'public.end_session(uuid)',
    'public.add_idea(uuid,text)',
    'public.update_idea(uuid,text)',
    'public.delete_idea(uuid)',
    'public.claim_idea_embedding(uuid)',
    'public.save_idea_embedding(uuid,text,text)',
    'public.cast_vote(uuid)',
    'public.retract_vote(uuid)'];
  v_rls_helpers text[] := array['is_member', 'can_see_board', 'can_use_topic'];
  v_sig text;
begin
  -- every one of the 15 API functions exists with exactly the spec signature and authenticated may call it
  foreach v_sig in array v_public_api loop
    perform t.ok(to_regprocedure(v_sig) is not null, 'API function exists with the spec signature: ' || v_sig);
    perform t.ok(has_function_privilege('authenticated', to_regprocedure(v_sig), 'execute'),
                 'authenticated can execute ' || v_sig);
    perform t.ok(not has_function_privilege('anon', to_regprocedure(v_sig), 'execute'),
                 'anon can not execute ' || v_sig);
  end loop;

  for r in
    select p.oid, n.nspname, p.proname, p.prosecdef, p.proconfig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'private') and p.prokind = 'f'
       -- Event trigger functions cannot be called through the API. Supabase's own
       -- public.rls_auto_enable() is one (owner postgres, search_path = pg_catalog), so it is skipped.
       and p.prorettype <> 'event_trigger'::regtype
  loop
    perform t.ok(r.prosecdef, format('%I.%I is SECURITY DEFINER', r.nspname, r.proname));
    perform t.ok(
      coalesce(exists (select 1 from unnest(r.proconfig) c where c in ('search_path=""', 'search_path=')), false),
      format('%I.%I has search_path set to empty', r.nspname, r.proname));
    perform t.ok(not has_function_privilege('anon', r.oid, 'execute'),
                 format('anon can not execute %I.%I', r.nspname, r.proname));
    if r.nspname = 'private' then
      if r.proname = any (v_rls_helpers) then
        perform t.ok(has_function_privilege('authenticated', r.oid, 'execute'),
                     format('authenticated can execute the RLS helper private.%I', r.proname));
      else
        perform t.ok(not has_function_privilege('authenticated', r.oid, 'execute'),
                     format('authenticated can NOT execute the internal function private.%I', r.proname));
      end if;
    end if;
  end loop;

  -- Review N2: no event trigger function in public (Supabase's rls_auto_enable) is executable through the API.
  perform t.ok(not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prorettype = 'event_trigger'::regtype
       and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))),
    'no event trigger function in public is executable by authenticated or anon');

  perform t.ok(
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'private' and p.proname = any (v_rls_helpers)) = 3,
    'the 3 RLS helpers exist in schema private');

  perform t.ok(
    (select count(*) from pg_trigger
      where not tgisinternal
        and tgname in ('ideas_body_changed', 'sessions_broadcast_state', 'ideas_broadcast_count',
                       'session_participants_broadcast', 'idea_groups_broadcast_votes')) = 5,
    'the 5 triggers exist');
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Table, column, schema and sequence privileges
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
  v_readable text[] := array['sessions', 'session_participants', 'ideas', 'idea_groups', 'idea_group_members',
                             'votes', 'board_groups', 'ideas_visible'];
begin
  for r in
    select c.oid, n.nspname, c.relname
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname in ('public', 'private') and c.relkind in ('r', 'p', 'v')
  loop
    perform t.ok(
      not has_table_privilege('anon', r.oid, 'select,insert,update,delete,truncate,references,trigger')
      and not has_any_column_privilege('anon', r.oid, 'select,insert,update,references'),
      format('anon holds no privilege at all on %I.%I', r.nspname, r.relname));
    perform t.ok(
      not has_table_privilege('authenticated', r.oid, 'insert,update,delete,truncate,references,trigger')
      and not has_any_column_privilege('authenticated', r.oid, 'insert,update,references'),
      format('authenticated can not write to %I.%I', r.nspname, r.relname));
    if r.nspname = 'public' and r.relname = any (v_readable) then
      perform t.ok(has_table_privilege('authenticated', r.oid, 'select'),
                   format('authenticated can select %I.%I (RLS decides the rows)', r.nspname, r.relname));
    else
      perform t.ok(
        not has_table_privilege('authenticated', r.oid, 'select')
        and not has_any_column_privilege('authenticated', r.oid, 'select'),
        format('authenticated can not read %I.%I', r.nspname, r.relname));
    end if;
  end loop;

  perform t.ok(not has_schema_privilege('anon', 'private', 'usage'), 'anon has no usage on schema private');
  perform t.ok(has_schema_privilege('authenticated', 'private', 'usage'),
               'authenticated has usage on schema private (the RLS helpers run as the caller)');
  perform t.ok(
    not has_sequence_privilege('authenticated', pg_get_serial_sequence('private.rate_events', 'id'), 'usage,select,update')
    and not has_sequence_privilege('anon', pg_get_serial_sequence('private.rate_events', 'id'), 'usage,select,update'),
    'nobody but the owner touches the rate_events sequence');
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Private Realtime channels
-- ---------------------------------------------------------------------------
do $$
begin
  perform t.ok(
    exists (select 1 from pg_policies
             where schemaname = 'realtime' and tablename = 'messages'
               and policyname = 'brainstorm_realtime_select' and cmd = 'SELECT'
               and roles = array['authenticated']::name[]
               and qual like '%broadcast%' and qual like '%presence%' and qual like '%can_use_topic%'),
    'realtime.messages has our SELECT policy (broadcast and presence, topic checked)');

  perform t.ok(
    exists (select 1 from pg_policies
             where schemaname = 'realtime' and tablename = 'messages'
               and policyname = 'brainstorm_realtime_insert' and cmd = 'INSERT'
               and roles = array['authenticated']::name[]
               and with_check like '%presence%' and with_check not like '%broadcast%'
               and with_check like '%can_use_topic%'),
    'realtime.messages INSERT policy allows only presence and checks the topic');

  perform t.ok(
    not exists (select 1 from pg_policies
                 where schemaname = 'realtime' and tablename = 'messages'
                   and cmd in ('INSERT', 'ALL') and policyname <> 'brainstorm_realtime_insert'),
    'no other INSERT or ALL policy on realtime.messages (a client can never send a broadcast)');
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Extensions and indexes the app relies on
-- ---------------------------------------------------------------------------
do $$
begin
  perform t.ok(
    (select n.nspname from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'vector') = 'extensions',
    'pgvector lives in schema extensions');
  perform t.ok(
    exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'idea_embeddings_embedding_hnsw'),
    'hnsw index on idea_embeddings exists');
  perform t.ok(
    exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'session_participants_session_username_key'
              and indexdef like '%lower(%'),
    'case-insensitive unique index on (session_id, lower(username)) exists');
end;
$$;

rollback;
select 'PASS 01_catalog' as result;
