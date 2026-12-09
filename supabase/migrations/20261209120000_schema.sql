-- A1 schema: extensions, private schema, tables, checks, indexes, RLS switched on, privilege revokes.
-- Brainstorm Live v1. Spec: docs/handoffs/01_spec.md section 2.1 and 2.2.
-- Re-runnable: every statement is "if not exists" or idempotent.
-- Apply order is always 1 schema, 2 policies, 3 rpcs. If you re-run this file alone,
-- run the other two again afterwards (they restore the grants and the views).
-- No secret key and no password is needed anywhere in these files.

-- ---------------------------------------------------------------------------
-- Extensions and the private schema (not exposed by the Data API)
-- ---------------------------------------------------------------------------
create extension if not exists vector with schema extensions;
create extension if not exists pgcrypto with schema extensions;   -- extensions.gen_random_bytes for join codes

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;                   -- RLS helpers live here and run as the caller

-- ---------------------------------------------------------------------------
-- Tables
-- join code alphabet (32 chars, no 0 O 1 I): ABCDEFGHJKLMNPQRSTUVWXYZ23456789
-- ---------------------------------------------------------------------------
create table if not exists public.sessions (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  prompt text not null check (char_length(prompt) between 1 and 200),
  join_code text not null unique check (join_code ~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$'),
  anonymous boolean not null default true,                  -- fixed at creation, no RPC changes it
  solo_seconds int not null check (solo_seconds between 30 and 1800),
  team_seconds int not null check (team_seconds between 30 and 1800),
  votes_per_user int not null check (votes_per_user between 1 and 10),
  -- real is float4: 0.99 is stored as 0.9900000095, so compare as numeric (6 digits) or the maximum is rejected
  -- default 0.92, measured with the real gte-small model (D10, D12): unrelated short phrases about one topic reach 0.907, true paraphrases start at 0.915
  merge_threshold real not null default 0.92 check (merge_threshold::numeric between 0.5 and 0.99),
  phase text not null default 'lobby' check (phase in ('lobby', 'solo', 'merging', 'team', 'results')),
  phase_started_at timestamptz,
  phase_ends_at timestamptz,
  paused_remaining_ms int check (paused_remaining_ms >= 0), -- null = running
  ended_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.session_participants (
  session_id uuid not null references public.sessions (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  username text not null check (
    username = btrim(username)
    and username ~ '^[A-Za-z0-9ĀČĒĢĪĶĻŅŠŪŽāčēģīķļņšūž _.-]{2,24}$'
  ),
  joined_at timestamptz not null default now(),
  primary key (session_id, user_id)
);
create unique index if not exists session_participants_session_username_key
  on public.session_participants (session_id, lower(username));

create table if not exists public.ideas (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions (id) on delete cascade,
  author_id uuid not null references auth.users (id) on delete cascade,
  body text not null check (body = btrim(body) and char_length(body) between 1 and 280),
  embed_claimed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.idea_embeddings (          -- clients: no privilege at all
  idea_id uuid primary key references public.ideas (id) on delete cascade,
  session_id uuid not null references public.sessions (id) on delete cascade,
  embedding extensions.vector(384) not null
);
create index if not exists idea_embeddings_embedding_hnsw
  on public.idea_embeddings using hnsw (embedding extensions.vector_cosine_ops);

create table if not exists public.idea_groups (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions (id) on delete cascade,
  rep_text text not null check (char_length(rep_text) between 1 and 280),
  author_count int not null check (author_count >= 1),      -- the "count": distinct authors
  idea_count int not null check (idea_count >= 1),
  vote_total int not null default 0 check (vote_total >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.idea_group_members (       -- published copy, NO author_id column
  group_id uuid not null references public.idea_groups (id) on delete cascade,
  idea_id uuid not null references public.ideas (id) on delete cascade,
  session_id uuid not null references public.sessions (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 280),
  author_name text,                                         -- null when sessions.anonymous
  primary key (group_id, idea_id)
);

create table if not exists public.votes (                    -- one row per dot
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions (id) on delete cascade,
  group_id uuid not null references public.idea_groups (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- Rate-limit log. ip holds an md5 hash of the client IP, never the address itself (privacy default,
-- the spec only says "ip text"). Rows older than a day are deleted by private.rate_ok.
create table if not exists private.rate_events (
  id bigint generated always as identity primary key,
  kind text not null,
  user_id uuid,
  ip text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Indexes on every foreign key column used in a filter
-- ---------------------------------------------------------------------------
create index if not exists sessions_host_id_idx on public.sessions (host_id);
create index if not exists session_participants_user_id_idx on public.session_participants (user_id);
create index if not exists ideas_session_author_idx on public.ideas (session_id, author_id);
create index if not exists ideas_author_id_idx on public.ideas (author_id);
create index if not exists idea_embeddings_session_id_idx on public.idea_embeddings (session_id);
create index if not exists idea_groups_session_id_idx on public.idea_groups (session_id);
create index if not exists idea_group_members_session_id_idx on public.idea_group_members (session_id);
create index if not exists idea_group_members_idea_id_idx on public.idea_group_members (idea_id);
create index if not exists votes_session_user_idx on public.votes (session_id, user_id);
create index if not exists votes_group_id_idx on public.votes (group_id);
create index if not exists votes_user_id_idx on public.votes (user_id);
create index if not exists rate_events_kind_user_created_idx on private.rate_events (kind, user_id, created_at);
create index if not exists rate_events_kind_ip_created_idx on private.rate_events (kind, ip, created_at);

-- ---------------------------------------------------------------------------
-- RLS on for all 8 tables. No INSERT/UPDATE/DELETE policy exists anywhere (deny by default).
-- Not FORCEd: the SECURITY DEFINER RPCs run as the table owner and must bypass RLS.
-- ---------------------------------------------------------------------------
alter table public.sessions enable row level security;
alter table public.session_participants enable row level security;
alter table public.ideas enable row level security;
alter table public.idea_embeddings enable row level security;
alter table public.idea_groups enable row level security;
alter table public.idea_group_members enable row level security;
alter table public.votes enable row level security;
alter table private.rate_events enable row level security;

-- ---------------------------------------------------------------------------
-- Privileges: reads go through RLS, writes only through the RPCs.
-- Supabase hands every new table to anon and authenticated by default, so take it back.
-- authenticated keeps SELECT only (policies in A2 decide the rows).
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate, references, trigger on all tables in schema public from authenticated;
revoke all on public.idea_embeddings from public, anon, authenticated;       -- not even SELECT
revoke all on private.rate_events from public, anon, authenticated;
revoke all on all sequences in schema private from public, anon, authenticated;
-- Tables created later by this role get nothing for anon unless someone grants it on purpose.
alter default privileges in schema public revoke all on tables from anon;
