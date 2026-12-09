# Track A handoff: database, Edge Function, tests (A1 to A5)

Author: implementer. Date: 2026-12-09. Spec: `docs/handoffs/01_spec.md`. Decisions D1 to D8 applied (D6: email + password for everyone, no anonymous sign-in; D8: the host facilitates only).

## 1. Read this first

- **None of the SQL, the Edge Function or the tests has been run.** There is no Postgres with pgvector on this Mac and I may not open the dashboards. Everything was checked by reading it against the spec and against the other files (names, argument lists, error codes, lock order, counts in the test expectations). The first real run is the boss's. Expect to fix a typo or two. Where a test fails, the message says which rule broke ("FAIL: <label>").
- Only the publishable key is used anywhere. No secret key, no database password, no `.env.local` read. The Edge Function never creates an admin client.
- Track B's `lib/api.ts` was compared with the RPCs: every function name, argument name (`p_session_id`, `p_code`, `p_username`, `p_from`, `p_delta_seconds`, `p_body`, `p_idea_id`, `p_group_id`), view column and broadcast payload key (`state`: phase, phase_started_at, phase_ends_at, paused_remaining_ms, ended_at, server_now; `idea_count` and `participants`: `count`; `votes`: group_id, vote_total) matches.

## 2. Files

| File | What |
|---|---|
| `supabase/migrations/20261209120000_schema.sql` | A1: extensions (vector, pgcrypto in `extensions`), schema `private`, 8 tables, CHECKs, indexes (HNSW cosine), RLS on, privileges |
| `supabase/migrations/20261209120100_policies.sql` | A2: private helpers (`is_member`, `can_see_board`, `can_use_topic`), 6 SELECT policies, views `board_groups` and `ideas_visible` (security_invoker), `realtime.messages` policies |
| `supabase/migrations/20261209120200_rpcs.sql` | A3: all RPCs, clustering, broadcast triggers, function privileges. PART 1 (lobby) and PART 2 |
| `supabase/functions/embed-idea/index.ts` | A4: Edge Function (gte-small, 384 dimensions) |
| `supabase/tests/01_catalog.sql` to `04_merge.sql` | A5: SQL tests, each `begin; ... rollback;` |
| `supabase/tests/vote_race.mjs` | A5: live test with real clients (parallel votes, Realtime, anon) |
| `docs/handoffs/questions.md` | QA1 to QA4 appended |
| `docs/LICENSES.md` | 4 rows appended (all permissive; checked on npm and Hugging Face) |

## 3. Apply order (SQL editor, role postgres, one file per run)

All three files are re-runnable (`create or replace`, `drop ... if exists`, `if not exists`).

1. `20261209120000_schema.sql`: paste everything, Run. Result: "Success. No rows returned".
2. `20261209120100_policies.sql`: paste everything, Run.
3. `20261209120200_rpcs.sql`: paste everything, Run.
   - **Shortcut to unblock Track B's lobby now:** paste only the part above the line `-- PART 2` (create, join and read state, plus a privileges pass for those functions). The rest can follow later. Tests 01 to 04 need the full file.

If a run stops with an error, send the message to the boss or to me. The editor normally runs a file as one transaction, so a failed file leaves nothing half-applied, and fixing the line and running the file again is safe (all three are re-runnable).

## 4. Dashboard steps for the boss

1. Edge Function: Edge Functions > Deploy a new function > via Editor, name exactly `embed-idea`, paste `supabase/functions/embed-idea/index.ts`, Deploy. Leave "Verify JWT" ON.
2. Secret: Edge Functions > Secrets > add `ALLOWED_ORIGINS` = `https://vibe-mvp-five.vercel.app,http://localhost:3000` (comma, no spaces needed, no trailing slash). Without it the function answers every browser call without a CORS header, so the browser blocks it.
3. Realtime settings: "Allow public access" OFF (already done 2026-12-09). Nothing needs adding to Database > Replication: no table is in the `supabase_realtime` publication on purpose, the app uses private broadcast channels only.
4. If the function returns 401 for a signed-in user with Verify JWT ON (new JWT signing keys can clash with the gateway check): switch "Verify JWT" OFF for this one function. It is safe, `withSupabase({ auth: 'user' })` verifies the user's token itself and `vote_race.mjs --embed` checks that a call without a token gets 401.
5. After 3 and the tests: Advisors > Security Advisor, expect no errors about RLS, exposed `private` schema or function search_path. Send me the list if anything shows.

## 5. How to run the tests

SQL tests (01 to 04): paste the whole file in the SQL editor (role postgres), Run.
- **PASS** = no error and the result grid shows one row: `PASS 01_catalog` (or 02, 03, 04). Everything is rolled back, no data stays.
- **FAIL** = a red error starting with `FAIL: <what broke>`. If you want to run again after a failure, run `rollback;` once first (the failed transaction can stay open in the editor session). Send me the text of the error.
- Order: 01, 02, 03, 04. 04 takes a few seconds (it clusters 1000 ideas and times it, limit 8 s).

| File | Proves |
|---|---|
| `01_catalog` | RLS on every table, no `using (true)`, no table in the Realtime publication, views are security_invoker and carry no author column, every API function exists with the spec signature, every definer function has an empty `search_path`, anon cannot execute any function, internal helpers are not executable by clients, table/column/schema/sequence privileges, Realtime policies exist and INSERT allows only presence, pgvector and the HNSW index exist |
| `02_rls_matrix` | host H, participants A and B, outsider X, role anon, in solo and in team, on every table and view: row counts per role, own rows only, solo privacy, `idea_embeddings` and `private.rate_events` denied, anon denied everywhere, removed participant sees 0 sessions |
| `03_attacks` | doors (anon on all 15 RPCs, null user), input validation, join safety (alphabet, name rules, case, rate limit), host-only RPCs, direct writes denied, phase order and exactly-once, timers, vote limit, ownership, privacy in solo, anonymity (no author keys, names only when allowed), embedding claim/save rules, rate limits, Realtime topic guard, `end_session`, second session isolation, CHECK constraints |
| `04_merge` | clustering on chosen vectors: identical vectors merge, orthogonal and unembedded ideas stay apart, `rep_text` is the shortest body, `author_count`, thresholds 0.5 to 0.99 including the boundary at 0.707, anonymous vs named, deleted participant, empty session, isolation between sessions, 1000 ideas in under 8 s, re-running gives the same groups |

Live test `vote_race.mjs` (needs migrations 1 to 3 applied; add `--embed` only after the Edge Function is deployed):

```
cd ~/Desktop/OS/Active/vibe-mvp
node --env-file=.env.local supabase/tests/vote_race.mjs
node --env-file=.env.local supabase/tests/vote_race.mjs --embed
```

- Uses only `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` from your `.env.local` (I never read that file). It refuses to start if the key looks like a secret key. Neither value is printed.
- Prints `PASS  <check>` or `FAIL  <check>  [detail]` per line, ends with `ALL CHECKS PASSED` (exit 0) or `<n> CHECK(S) FAILED` (exit 1). It takes about 30 to 60 s (the outsider's channel is given 6 s to prove it never subscribes).
- It signs up 3 test users (`vote-race-<random>@example.com`, random passwords kept only in memory, never printed). It leaves the 3 users and one ended session behind. Delete the users under Authentication > Users; their session and rows go with them (cascade).
- Checks: 20 parallel `cast_vote` give exactly 3 successes and 17 `vote_limit`, `vote_total` = 3, only 3 vote rows; 20 parallel `retract_vote` give 3 successes and 17 `not_found`, total back to 0; 20 casts spread over all groups give exactly 3; 5 parallel `advance_phase(team)` end in `results` with one transition; the outsider gets `not_member`, sees no rows, and its subscribe to `session:<id>` never reaches SUBSCRIBED while the member's does; the member receives the `state` and `idea_count` broadcasts and the outsider receives none; anon (not signed in) gets 42501 on RPCs, tables and views; direct writes get 42501. With `--embed`: the author's call gives ok, a second call is skipped, a bad id is refused, no token gives 401, CORS preflight answers the app origin only, a body over 1 KB gives 400.

## 6. Deviations from the spec, and why

1. **The host is not a participant** (QA1, confirmed by D8 and QB2). `add_idea`, `update_idea`, `delete_idea`, `cast_vote`, `retract_vote` answer `not_member` to the host. `session_participants` has no row for the host, so the participant count and presence list are the guests only.
2. Reading, not a change: `advance_phase(S, 'lobby')` by a non-host always raises `not_host`, whatever the phase (spec: a non-host may advance only when `p_from <> 'lobby'`, so the lobby is host-only).
3. **Failed `join_session` returns `{ok:false,error}` instead of raising**, as the spec says, and the failed attempts are recorded (that is how the 10-wrong-codes limit works). For the other RPCs a rate-limited call raises and its event rolls back, so only successful calls count toward limits.
4. Added caps not in the spec (marked "my default" in the SQL): at most **1000 ideas per session** (keeps the exact clustering fast; 15 people x 50 ideas = 750 is the real maximum); the remaining timer is capped at **1 hour**; `adjust_timer` accepts -600..600 seconds as the spec says (the UI sends +/-60).
5. `private.rate_events` stores an **md5 hash of the first `x-forwarded-for` entry**, not the address. The IP limit is best effort (the header can be spoofed); the per-user limits are the real ones.
6. A **participant may advance an expired phase** (solo to merging, merging to team, team to results) once `phase_ends_at` has passed and the timer is not paused, as the spec's fallback says. The host can always advance.
7. **Clustering uses exact nearest neighbour**, not the HNSW index (`order by (distance) + 0` stops the planner using it). The index exists and is used by nothing today; exact search is deterministic and fast enough for 1000 ideas. Similarity is rounded to 6 decimals before comparing with the threshold, so float noise at the boundary cannot flip a merge.
8. `merge_threshold` has an optional last argument on `create_session` (`p_merge_threshold real default 0.85`, CHECK 0.5 to 0.99). The UI can ignore it.
9. All function privileges are set in one pass at the end of the rpcs file (and again at the end of PART 1), not per function, so a new function cannot be forgotten.
10. `end_session` before the team phase does not open results (QA2, decision needed).

## 7. Known gaps and risks

- **All unrun** (section 1). The riskiest spots, in order: the Edge Function (API of `npm:@supabase/server@1` known from its docs only), the `realtime.messages` policy syntax and `realtime.send` call (from the docs), the `04_merge` zero-vector sub-case (pgvector may refuse a direct insert of an all-zero vector for cosine; the test then prints a notice and skips just that sub-case, the RPC itself is tested to reject zero vectors with `invalid_input`), the 04 timing check (a slow free-tier database could exceed 8 s; the limit is in the test, change it if the machine is slow, the groups check is what matters).
- The gateway may reject the Edge Function call (section 4, step 4). The app copes: an unembedded idea just becomes its own group.
- gte-small understands **English only** (the demo is English, D7). Latvian ideas will rarely merge.
- Removed members keep read access to their own old ideas and votes (QA3). No endpoint removes members in v1.
- Embedding of an idea edited during the merge is dropped, not retried (QA4).
- No test covers the Edge Function inside the SQL editor; only `vote_race.mjs --embed` does.
- `vote_race.mjs` needs Auth "Confirm email" OFF (set 2026-12-09) and the sign-up limit of 100 per 5 minutes per IP; it signs up 3 users per run.
- Not done on purpose: CAPTCHA, export, CSP, comments, reactions (D3).

## 8. Questions for the boss (also in `questions.md`)

- QA2: should `end_session` before the team phase jump to results? Default: no.
- QA4: should the UI retry the embedding once after 30 s? Default: no.
