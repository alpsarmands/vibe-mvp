-- A2 policies: private RLS helpers, SELECT policies, views, grants, realtime.messages policies.
-- Spec: docs/handoffs/01_spec.md section 2.2, 2.3, 2.5. Needs A1 applied first.
-- Re-runnable: create or replace, drop policy if exists.

-- ---------------------------------------------------------------------------
-- Helpers in schema private. SECURITY DEFINER with an empty search_path, so every name is qualified.
-- They are called from policies, i.e. as the signed-in user: authenticated needs EXECUTE (anon does not).
-- ---------------------------------------------------------------------------
create or replace function private.is_member(p_session_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
           select 1 from public.sessions s
           where s.id = p_session_id and s.host_id = (select auth.uid())
         )
      or exists (
           select 1 from public.session_participants sp
           where sp.session_id = p_session_id and sp.user_id = (select auth.uid())
         );
$$;

create or replace function private.can_see_board(p_session_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_member(p_session_id)
     and exists (
           select 1 from public.sessions s
           where s.id = p_session_id and s.phase in ('team', 'results')
         );
$$;

-- True only for a topic that is exactly 'session:<uuid>' and whose session the caller belongs to.
-- The CASE guarantees the uuid cast only runs on a string that already matched the pattern.
create or replace function private.can_use_topic(p_topic text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when p_topic ~ '^session:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
             then private.is_member(substr(p_topic, 9)::uuid)
           else false
         end;
$$;

revoke execute on function private.is_member(uuid) from public, anon;
revoke execute on function private.can_see_board(uuid) from public, anon;
revoke execute on function private.can_use_topic(text) from public, anon;
grant execute on function private.is_member(uuid) to authenticated;
grant execute on function private.can_see_board(uuid) to authenticated;
grant execute on function private.can_use_topic(text) to authenticated;

-- ---------------------------------------------------------------------------
-- SELECT policies, to authenticated only. No other command has a policy.
-- idea_embeddings and private.rate_events have RLS on and no policy: nobody reads them.
-- ---------------------------------------------------------------------------
drop policy if exists sessions_select_member on public.sessions;
create policy sessions_select_member on public.sessions
  for select to authenticated
  using (private.is_member(id));

drop policy if exists session_participants_select_member on public.session_participants;
create policy session_participants_select_member on public.session_participants
  for select to authenticated
  using (private.is_member(session_id));

-- Own ideas only, in every phase: stronger than "solo only" and it keeps author_id away from everyone else.
drop policy if exists ideas_select_own on public.ideas;
create policy ideas_select_own on public.ideas
  for select to authenticated
  using (author_id = (select auth.uid()));

drop policy if exists idea_groups_select_board on public.idea_groups;
create policy idea_groups_select_board on public.idea_groups
  for select to authenticated
  using (private.can_see_board(session_id));

drop policy if exists idea_group_members_select_board on public.idea_group_members;
create policy idea_group_members_select_board on public.idea_group_members
  for select to authenticated
  using (private.can_see_board(session_id));

drop policy if exists votes_select_own on public.votes;
create policy votes_select_own on public.votes
  for select to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Views: security_invoker, so the policies of the tables underneath apply to the caller.
-- Anonymous mode holds by construction: neither view exposes an author column.
-- ---------------------------------------------------------------------------
create or replace view public.board_groups with (security_invoker = true) as
  select g.id, g.session_id, g.rep_text, g.author_count, g.idea_count, g.vote_total,
         (select count(*) from public.votes v
           where v.group_id = g.id and v.user_id = (select auth.uid()))::int as my_votes
  from public.idea_groups g;

create or replace view public.ideas_visible with (security_invoker = true) as
  select m.group_id, m.session_id, m.body, m.author_name
  from public.idea_group_members m;

-- ---------------------------------------------------------------------------
-- Grants: SELECT only, to authenticated, on the readable tables and the two views.
-- ---------------------------------------------------------------------------
grant select on public.sessions to authenticated;
grant select on public.session_participants to authenticated;
grant select on public.ideas to authenticated;
grant select on public.idea_groups to authenticated;
grant select on public.idea_group_members to authenticated;
grant select on public.votes to authenticated;

-- New views get Supabase's default grants (all privileges to authenticated), so take them back first.
revoke all on public.board_groups from public, anon, authenticated;
revoke all on public.ideas_visible from public, anon, authenticated;
grant select on public.board_groups to authenticated;
grant select on public.ideas_visible to authenticated;

-- ---------------------------------------------------------------------------
-- Realtime: one private channel per session, topic 'session:<uuid>'.
-- Members may receive broadcast and presence and may send presence. No client may insert a
-- broadcast, so phase and timer events can only come from the database (private.broadcast_* triggers).
-- The dashboard setting "Allow public access" must be OFF, otherwise these policies are bypassed.
-- No table is added to the supabase_realtime publication (no postgres_changes at all).
-- ---------------------------------------------------------------------------
drop policy if exists brainstorm_realtime_select on realtime.messages;
create policy brainstorm_realtime_select on realtime.messages
  for select to authenticated
  using (
    extension in ('broadcast', 'presence')
    and private.can_use_topic((select realtime.topic()))
  );

drop policy if exists brainstorm_realtime_insert on realtime.messages;
create policy brainstorm_realtime_insert on realtime.messages
  for insert to authenticated
  with check (
    extension = 'presence'
    and private.can_use_topic((select realtime.topic()))
  );
