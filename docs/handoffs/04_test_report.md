# 04 Test report: live backend and production site (API level)

Tester, 2026-12-09. Target: Supabase project `vibe-mvp` and https://vibe-mvp-five.vercel.app. Publishable key only. No browser, no dev server, no secret key.
Scripts (re-runnable): `tests/live_api.test.mjs` (main run, 105 checks), `tests/live_username.test.mjs` (join name rules), `tests/safe_next.test.mjs` (existing). Raw results: scratchpad `results.json`.
Run: `node --env-file=.env.local tests/live_api.test.mjs`. Needs "Confirm email" OFF. No previous report exists to compare with.

## Summary
- 105 automated checks in the main run: 101 PASS, 4 reported FAIL. After analysis: 1 real FAIL (low), 3 were test faults (re-checked, now PASS), 1 test was meaningless and is marked BLOCKED below.
- `node tests/safe_next.test.mjs`: PASS (15 rejected cases, 6 kept). `npx tsc --noEmit`: PASS (exit 0, no output).
- Every security rule I could reach at API level held: privacy, host-only actions, server phases and timers, vote limits under 6 and 10 parallel requests, direct writes denied, anonymous access denied, anonymous-mode columns, ended session.

## Real failure
| # | Test | Expected | Result |
|---|---|---|---|
| F1 | `add_idea` with a NUL character (`\u0000`) in the body | error is one of the 8 allowed codes (spec 2.4: no raw Postgres text to the client) | FAIL: error message is `unsupported Unicode escape sequence` (raw Postgres text) |

Smallest repro: `A.rpc("add_idea", { p_session_id, p_body: "nul\u0000byte" })` as a participant in the solo phase. The call is rejected (nothing is stored), only the message is wrong.
Suspected cause (suspected): the JSON parser in PostgREST/Postgres rejects `\u0000` before the function body runs, so `invalid_input` cannot be raised. Low severity: no data leaks, the message names no table or SQL. The UI should show a generic error for unknown messages; check `lib/errors.ts` maps unknown text to a safe default.

## Reported FAIL that were test faults (re-checked)
| Test | Why it showed FAIL | Re-check |
|---|---|---|
| join: bad usernames | my list included `" pad "`, which the RPC trims and accepts, so A joined as `pad`; the zero-width case then hit the "already a member" shortcut | `live_username.test.mjs`: PASS (1 char, 30 chars, `<b>hi</b>`, zero-width inside name all `invalid_username`; `" pad "` stored as `pad`) |
| join: duplicate name case-insensitive | consequence of the above (A was `pad`, not `Alice`) | PASS: `alice` and `ALICE` give `username_taken` against `Alice` |
| site: no secret key strings in served JS | pattern matched `sb_secret_` in a supabase-js chunk | The text is the library's own check `startsWith("sb_secret_")`, not a key. PASS |

## Results table
| Area | Test | Expected | Result |
|---|---|---|---|
| No token | All 7 RPCs called without sign-in | denied | PASS |
| No token | Select on 9 tables/views | error or no rows | PASS |
| No token | Direct insert on sessions | denied | PASS |
| No token | embed-idea without JWT | 401 | PASS |
| Edge CORS | evil origin / production origin | no ACAO / ACAO = production | PASS / PASS |
| Join | bad code | `invalid_code` | PASS |
| Join | bad usernames (short, long, HTML, zero-width) | `invalid_username` | PASS (live_username) |
| Join | lowercase code with a space | ok | PASS |
| Join | duplicate name, case-insensitive | `username_taken` | PASS (live_username) |
| Join | second participant, rejoin, host joins own session | ok | PASS |
| Join | ended session, session ended in lobby | `session_closed` | PASS, PASS |
| Membership | outsider: get_session_state, select sessions/participants | `not_member`, 0 rows | PASS |
| Host-only | participant pause/resume/adjust/end | `not_host` x4 | PASS |
| Host-only | participant advance lobby; outsider advance/end | `not_host`; `not_member` | PASS |
| Host-only | participant advance team to results early | `not_host` | PASS |
| Phases | add_idea in lobby / merging / team / results | `wrong_phase` | PASS |
| Phases | wrong or hostile `p_from` | no-op / `invalid_input` | PASS |
| Phases | host lobby to solo, duration = solo_seconds (120 s) | phase solo | PASS |
| Phases | 4 parallel advances from solo | merging once, never team | PASS |
| Phases | 3 parallel advances from merging | team once, 7 groups built once | PASS |
| Phases | advance from results | stays results | PASS |
| Timers | participant advance before expiry / after expiry (30 s session) | `not_host` / moves to merging | PASS / PASS |
| Timers | pause stores remaining ms, adjust +30 s, +601 s rejected, resume clears | as stated | PASS |
| Timers | server_now present and sane; pause in results | ok; `wrong_phase` | PASS |
| Privacy | A reads only own ideas, B by id cannot read A's | no leak | PASS |
| Privacy | outsider and host read 0 ideas | 0 | PASS |
| Privacy | board views empty in solo and merging; outsider empty in team | 0 rows | PASS |
| Privacy | idea_embeddings, private schema, other users' votes | denied / empty | PASS |
| Anonymous mode | board views have no author_id/user_id column, author_name null | holds | PASS |
| Direct writes | insert/update/delete on 7 tables (21 calls) | all fail | PASS |
| Direct writes | host updates own session phase; write to views | denied | PASS |
| Internal RPCs | cluster_session, rate_ok, session_state, broadcast_state, client_ip (public and private schema) | not callable | PASS |
| Someone else's idea | update, delete (participant, host, outsider) | `not_found`, unchanged | PASS |
| Someone else's idea | claim/save embedding for it | null / false | PASS |
| Bad input | empty, whitespace, null | `invalid_input` | PASS |
| Bad input | 5000 chars, 281 chars; 280 accepted | `invalid_input`; ok | PASS |
| Bad input | ZWSP, RLO, BOM, word joiner, BEL, isolate control | `invalid_input` x6 | PASS |
| Bad input | emoji and Latvian letters | accepted | PASS |
| Bad input | ZWJ family emoji | rejected (known backlog QC1) | PASS (documented) |
| Bad input | `<script>`, `<img onerror>`, SQL string | stored verbatim, tables intact | PASS (UI must escape: see not tested) |
| Bad input | NUL character | allowed code | FAIL (F1) |
| Merge | paraphrase pair (agenda before / ahead of the meeting) | one group, author_count 2 | PASS |
| Merge | unrelated pair (standing desk, pizza offsite) | separate groups | PASS |
| Merge | groups = ideas minus one | 7 of 8 | PASS |
| Edge Function | author embeds own ideas (4) | embedded | PASS |
| Edge Function | bad id; other user's idea; outsider's token | 400; skipped; skipped | PASS |
| Voting | host, outsider cast/retract | `not_member` | PASS |
| Voting | 3 votes, 4th | `vote_limit`, left 0 | PASS |
| Voting | retract frees one | left 1 | PASS |
| Voting | retract with no vote on group | `not_found`, total unchanged | PASS |
| Voting | race: 1 left, 6 parallel | exactly 1 ok | PASS |
| Voting | race: limit 3, 10 parallel | exactly 3 ok | PASS |
| Voting | mixed parallel cast/retract | votes <= limit; totals equal sum of votes | PASS |
| Voting | participant reads only own vote rows | 3 rows | PASS |
| Voting | vote on a group of another session | rejected | BLOCKED (my test did not create a second session with groups; result invalid, not counted) |
| Results/ended | vote in results; ideas/votes after end; second end | `wrong_phase` / `session_ended`; idempotent | PASS |
| Rate limit | create_session 5 per hour | 6th `rate_limited` | PASS |
| Realtime | outsider joins private channel | no SUBSCRIBED | PASS (CHANNEL_ERROR) |
| Realtime | member joins; a member's client broadcast reaches nobody | received 0 | PASS |
| Site | `/login?next=//evil.example` serves; headers | 200; CSP, nosniff, X-Frame-Options DENY | PASS |
| Site | `/host/<id>` and `/s/<id>` signed out | no 500 | PASS (200 shell "Opening your session...", no data; see notes) |
| Site | secret strings in 9 served JS files | none | PASS |
| Unit | `safe_next.test.mjs`, `tsc --noEmit` | pass | PASS, PASS |

## Observations (not failures)
- `/host/<id>` and `/s/<id>` answer 200 to a signed-out visitor with a loading shell and no server redirect; the redirect to `/login` is client side (suspected). Data is safe because RLS answers nothing.
- Anonymous-mode member rows expose `idea_id` in `idea_group_members` (not an author). Fine, noted only.
- `join_session` trims names (`" pad "` becomes `pad`). Matches the btrim rule.

## Throwaway users created (please delete in Supabase, Authentication > Users; sessions and ideas go with them by cascade)
- tester-1-dee1e1d9@example.com (host)
- tester-2-1fc10780@example.com (participant A)
- tester-3-53f34801@example.com (participant B)
- tester-4-12787895@example.com (outsider)
Credentials: `/private/tmp/claude-501/s/081103150143/scratchpad/tester-accounts.env` (chmod 600, not read into this report). Sessions created: 5 (one main, one 30 s timer, one ended in lobby, one username test, plus an extra from the invalid vote test).

## Could NOT test
- SQL-editor tests `supabase/tests/01..04` (need the SQL editor); only their API-reachable parts are repeated here.
- Open redirect end to end in a browser: only the `safeNext` unit test and a 200 on the page. Not tested: that the browser really stays on-site after login.
- Rendering of HTML/script ideas in the UI (no browser). Stored verbatim, escaping is unverified.
- Cross-session vote, per-IP join cap (1000 in 10 min, too many calls), per-user join lockout (10 fails: not run to avoid locking test users), 50 ideas per user and 30 writes per minute caps, the 1000 ideas per session cap.
- Merge threshold edge cases (0.915 pair loses by design, D12) and clustering of 15+ ideas; only one true pair and one unrelated pair, as asked.
- Realtime server broadcasts content (state, votes) and anonymity of all four events; presence; deleted-member Realtime caching.
- Phone width, a11y, load, Edge Function quota (N1).
- Whether the email-confirm and password settings are correct beyond the fact that sign-up returned a session.
