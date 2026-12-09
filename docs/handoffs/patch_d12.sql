-- D12: merge threshold default 0.92 (live patch, idempotent)
alter table public.sessions alter column merge_threshold set default 0.92;

create or replace function public.create_session(
  p_title text,
  p_prompt text,
  p_solo_seconds int,
  p_team_seconds int,
  p_votes_per_user int,
  p_anonymous boolean,
  p_merge_threshold real default 0.92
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
  v_threshold real := coalesce(p_merge_threshold, 0.92);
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

select 'patch d12 applied' as result;
