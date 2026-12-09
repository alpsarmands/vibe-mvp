# Security review 2: Brainstorm Live (built code, 2026-12-09)

**BLOCKERS: 0, CONCERNS: 3** (plus 8 notes). Read-only review of the 3 migrations, the Edge Function, the tests, the browser code and the repo. Nothing live was touched.

| id | severity | file:line | attack in plain words | how to verify | suggested fix, cost |
|---|---|---|---|---|---|
| C1 | CONCERN | `lib/validate.ts:16-19`, used at `components/LoginForm.tsx:19, 32, 58` | Open redirect after login. 1) Attacker shares `https://vibe-mvp-five.vercel.app/login?next=%2F%09%2Fevil.example` (a tab between the slashes). 2) `safeNext` only blocks `//` and `/\`, so it passes. The browser URL parser drops the tab, so Next's `router.replace` sees `//evil.example`, an external URL, and leaves the site (line 32 does this at once if the victim is already signed in). 3) The victim lands on a look-alike "session expired, sign in again" page and types the password there. | Local only: `npm run dev`, sign in, open `localhost:3000/login?next=%2F%09%2Fexample.com`. You end up on example.com. Proved here without a network: `node -e 'console.log(new URL("/\t/evil.example","https://a.b/").href)'` prints `https://evil.example/`. The same works with `%0A` and `%0D`. Next 16.5.1 hard-navigates external URLs (`sequential-router-queue.js:97-106`). | Resolve with `new URL(raw, location.origin)`. Keep it only if the origin is unchanged, then return `pathname + search + hash`. Add a unit test for `%09`, `%0A`, `%0D`, `//` and `/\`. About 15 min. |
| C2 | CONCERN | `rpcs.sql:774-821` (save takes any vector from the author, no claim needed); `rpcs.sql:413` (headline = shortest body) | A participant picks the headline of the biggest group. 1) The attacker joins normally and adds the idea `x` (or a short insult, or an invisible character, see N3). 2) Instead of letting the Edge Function embed it, they call `save_idea_embedding` through the REST API with their own token and a vector they choose. gte-small is public, so they can compute the vector of a likely popular text. 3) At merge, `x` joins the big group and, being the shortest body, becomes its headline on the projector. Each extra account adds 1 to that group's author_count. | SQL snippet A below. It is a BUG if the one group shows rep_text `x` and author_count 2. `04_merge.sql:122` already saves hand-made vectors as a participant, so the RPC trusts the caller's vector by design. | Cheap (about 15 min): take rep_text from the group's earliest idea that has at least 3 letters, and block invisible characters (N3). This limits the damage. Full fix (1 to 2 h): the Edge Function signs (idea_id, body, vector) with an HMAC key held as a function secret and in Vault (not the service key), and save checks the signature. Or accept the risk for the event. |
| C3 | CONCERN | `rpcs.sql:204-210`, IP from `rpcs.sql:36` | One attendee locks the whole venue out of joining. 1) On the venue Wi-Fi they create 10 accounts (sign-up allows 100 per 5 min per IP, no email check). 2) Each account tries 10 wrong codes: 100 fails from the one shared venue IP. 3) For the next 10 minutes every newcomer on that Wi-Fi gets `rate_limited`, even with the right code, and the attacker can repeat this. If the first `x-forwarded-for` entry can be set by the client (not verified, needs a live request), an outsider can do the same from home by naming the venue IP, and can dodge the IP limit with a new fake IP on each call. | SQL snippet B below. It is a BUG if the newcomer with the right code gets `rate_limited`. | Drop the per-IP part. The per-user limit (10 fails) and 32^6 codes already make guessing hopeless: about 72k guesses an hour per IP, against about 1 billion codes. Or keep it, but count only fails from 20+ different accounts and raise the cap to 1000. 10 min plus one test line. |
| N1 | NOTE | `functions/embed-idea/index.ts:30, 72-89`; `rpcs.sql:742-771` | Cost and quota: each account can trigger about 30 model runs a minute (30 writes a minute, where an edit means a new embed), and accounts are free. With Verify JWT off, requests without a token still start a worker, which loads the model at module level, before the 401. On the free plan this burns quota, not money. | Supabase usage page after the event. | Session-wide cap in `claim_idea_embedding` (e.g. 300 a minute per session) and a usage alert. 15 min. |
| N2 | NOTE | `rpcs.sql:1092` | The grant loop gives `authenticated` EXECUTE on every function in `public`, including Supabase's `rls_auto_enable` event-trigger helper and anything a later migration or extension puts there. Harmless today (an event-trigger function cannot be called directly), but a future helper would become callable by every user without a decision. | `select proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where nspname='public' and has_function_privilege('authenticated',p.oid,'execute');` and compare with the RPC list. | Grant from an explicit list of RPC names, and have 01 assert that list. 10 min. |
| N3 | NOTE | `rpcs.sql:622, 671` (the trim removes only space, tab, CR and LF) | An idea may contain zero-width or right-to-left control characters, so it can be blank or show reversed text on the projector. Combined with C2, the headline can be invisible. React escapes it, so there is no script injection. | As a member in solo: `select public.add_idea('<sid>', E'​');` returns an id. | Reject U+200B to U+200F, U+202A to U+202E, U+2060 to U+2069, U+FEFF and control characters other than newline, in `add_idea` and `update_idea`. 10 min. |
| N4 | NOTE | `lib/api.ts:283`; `rpcs.sql:994-1070` | Realtime side channels. A member chooses their own presence key, so they can light up another person's "online" dot (the payload is never rendered, and the list is matched against participants). In a 2 or 3 person anonymous session, the live idea_count and vote broadcasts plus presence let people guess who wrote or voted what. | Reading only. | Accept. Optionally add a hint in the host form: "anonymous works best with 5+ people". |
| N5 | NOTE | `rpcs.sql:849-852, 898-901, 224-226` | Small oracles. `cast_vote` and `retract_vote` answer `not_found` before checking membership, so an outsider learns whether a group id exists (random UUIDs, so nothing useful). `join_session` answers `session_closed` for the right code of a closed session without counting a fail. | Reading only. | Accept, or check membership first. 5 min. |
| N6 | NOTE | `functions/embed-idea/index.ts:1, 89`; spec 2.6 | `req.text()` reads the whole body before the 1 KB check when there is no content-length (chunked upload). Only signed-in callers get that far. Line 1 and spec 2.6 still say "Verify JWT on", although it is off on purpose. | Reading only. | Read with a size-capped reader, and fix both texts. 15 min. |
| N7 | NOTE | `supabase/tests/*` | Gaps against spec 6. (a) "Clients cannot send a broadcast" is proved only from the policy text. 01:213-234 does also assert that there is no other INSERT/ALL policy, which is good. (b) The per-IP join limit and `client_ip()` never run, because the SQL editor sends no request headers (see C3). (c) `vote_race.mjs` checks anonymity only on the `state` payload. The other three payloads carry counts only, which is OK by reading. (d) `safeNext` has no test. | n/a | (a) In 03: as member A, `set_config('realtime.topic', 'session:'\|\|S, true)`, then insert a `broadcast` row into `realtime.messages` and expect an RLS error. (b) Use snippet B as a test. (d) One unit test. 30 min. |
| N8 | NOTE | `CLAUDE.md` (tracked in the public repo) | It names the Supabase project ref, the Vercel scope and deploy command, and says this Mac's default SSH key belongs to another account. None of this is a secret, and the ref is public in the JS bundle anyway. But the project rule says private notes live in the OS. | `git show HEAD:CLAUDE.md` | Move the machine and account notes to the OS. 5 min. |

**Snippet A (C2)**: paste into the SQL editor. Everything rolls back.
```sql
begin;
insert into auth.users (id, aud, role) values
 ('00000000-0000-4000-8000-00000000aa01','authenticated','authenticated'),   -- host
 ('00000000-0000-4000-8000-00000000aa02','authenticated','authenticated'),   -- honest A
 ('00000000-0000-4000-8000-00000000aa03','authenticated','authenticated');   -- attacker M
do $$
declare h uuid := '00000000-0000-4000-8000-00000000aa01'; a uuid := '00000000-0000-4000-8000-00000000aa02';
        m uuid := '00000000-0000-4000-8000-00000000aa03'; e1 text := '[1' || repeat(',0', 383) || ']';
        r jsonb; sid uuid; i uuid;
begin
  perform set_config('request.jwt.claims', json_build_object('sub',h,'role','authenticated')::text, true); set local role authenticated;
  r := public.create_session('C2 check','Prompt',60,60,3,true); sid := (r->>'session_id')::uuid;
  reset role; perform set_config('request.jwt.claims', json_build_object('sub',a,'role','authenticated')::text, true); set local role authenticated;
  perform public.join_session(r->>'join_code','Alice');
  reset role; perform set_config('request.jwt.claims', json_build_object('sub',m,'role','authenticated')::text, true); set local role authenticated;
  perform public.join_session(r->>'join_code','Mallory');
  reset role; perform set_config('request.jwt.claims', json_build_object('sub',h,'role','authenticated')::text, true); set local role authenticated;
  perform public.advance_phase(sid,'lobby');                                    -- to solo
  reset role; perform set_config('request.jwt.claims', json_build_object('sub',a,'role','authenticated')::text, true); set local role authenticated;
  i := public.add_idea(sid,'Solar roof tiles for every school');
  perform public.save_idea_embedding(i,'Solar roof tiles for every school', e1);  -- what the Edge Function saves
  reset role; perform set_config('request.jwt.claims', json_build_object('sub',m,'role','authenticated')::text, true); set local role authenticated;
  i := public.add_idea(sid,'x');
  perform public.save_idea_embedding(i,'x', e1);                                -- attacker: no claim, own vector
  reset role; perform set_config('request.jwt.claims', json_build_object('sub',h,'role','authenticated')::text, true); set local role authenticated;
  perform public.advance_phase(sid,'solo');                                     -- merge, to team
  reset role; perform set_config('review.sid', sid::text, true);
end $$;
select rep_text, author_count, idea_count from public.idea_groups where session_id = current_setting('review.sid')::uuid;
rollback;
```

**Snippet B (C3)**: paste into the SQL editor. Everything rolls back.
```sql
begin;
insert into auth.users (id, aud, role) values
 ('00000000-0000-4000-8000-00000000bb01','authenticated','authenticated'),   -- host
 ('00000000-0000-4000-8000-00000000bb02','authenticated','authenticated');   -- newcomer
insert into private.rate_events (kind, user_id, ip)                          -- 10 accounts x 10 wrong codes, venue IP
  select 'join_fail', gen_random_uuid(), md5('203.0.113.7') from generate_series(1, 100);
do $$
declare r jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub','00000000-0000-4000-8000-00000000bb01','role','authenticated')::text, true);
  set local role authenticated;
  r := public.create_session('C3 check','Prompt',60,60,3,true);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub','00000000-0000-4000-8000-00000000bb02','role','authenticated')::text, true);
  perform set_config('request.headers', '{"x-forwarded-for":"203.0.113.7"}', true);  -- same Wi-Fi
  set local role authenticated;
  perform set_config('review.r', public.join_session(r->>'join_code','Newcomer')::text, true);
  reset role;
end $$;
select current_setting('review.r');   -- BUG if {"ok": false, "error": "rate_limited"}
rollback;
```

## OK, checked
- **RLS on all 8 tables.** Policies are SELECT only. Write privileges are revoked from `authenticated`, and anon has nothing, including default privileges. The views are security_invoker with select-only grants.
- **SECURITY DEFINER functions.** Every function has `search_path = ''`. The internal helpers in `private` are not executable by users. Errors are fixed codes only, with no user data in them.
- **Solo privacy.** A user sees only their own ideas. Groups stay hidden until the team phase. `idea_embeddings` has no grant at all. claim and save check the author, the body, the phase and membership.
- **The host.** The host is not a participant (D8) and sees only counts in solo.
- **Anonymity.** The published copies have no author id. author_name is null in anonymous mode. The four broadcasts carry counts or totals only. The presence payload is not rendered.
- **Votes.** The participant row lock serialises each user's votes, so the limit and 60/min hold. Lock order is participant, then session; I found no deadlock cycle. `advance_phase` with `p_from` runs exactly once.
- **Realtime.** Topics are private, the `can_use_topic` regex is strict, only presence may be inserted, and no table is in the publication.
- **Edge Function.** It uses the user token only. CORS allows only the listed origins. There are a 1 KB cap, a UUID check, the claim before the model runs, a check for 384 finite numbers, and no user text in the logs.
- **Browser.** No `dangerouslySetInnerHTML`, `innerHTML`, `eval` or app use of local or session storage. Only the publishable key is used. The mock loads only when the flag is "1". Security headers are set (frame DENY, nosniff, HSTS). Route ids only reach membership-checked RPCs.
- **Repo.** The 101 tracked files and the full history have no `sb_secret_`, JWT, `postgres://` or private key. `.env.local` is ignored (`.gitignore:34`), and `.env.example` has placeholders only. `package-lock.json` is tracked.
- **Build checks.** `npx tsc --noEmit` is clean. `node --check supabase/tests/vote_race.mjs` passes.

## Not checked
- **Anything live.** This covers:
  - the real `x-forwarded-for` format behind Supabase (the remote part of C3)
  - a real client broadcast attempt
  - whether the deployed function matches the repo, and its `ALLOWED_ORIGINS`
  - the Auth settings (taken from the boss)
  - Security Advisor
  - the Vercel env vars
- **The internals of `withSupabase({auth:'user'})`.** The package is not installed locally. I relied on PostgREST checking the token at the claim call, before the model runs.
- **Dependency advisories.** `npm audit` needs the network.
- **The UI components.** I checked them by grep for risky patterns, not line by line.
- **The snippets themselves.** I wrote snippets A and B but did not run them.
