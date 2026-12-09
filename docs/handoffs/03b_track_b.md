# Track B handoff: the Next.js app (B2 to B9)

Author: implementer. Date: 2026-12-09. Spec: `docs/handoffs/01_spec.md`. B1 was done before; B10 is the boss's.

## 1. Read this first

- **In-place `tsc` and `npm run build` FAIL, and it is not Track B code.** `tsconfig.json` has `"include": ["**/*.ts"]`, so it picks up Track A's Deno file `supabase/functions/embed-idea/index.ts` (no `Deno` type, no `npm:@supabase/server@1`). The fix is one line: `"exclude": ["node_modules", "supabase"]` in `tsconfig.json`. I tried; the edit was blocked because `tsconfig.json` is outside my write list, and I did not work around it. Logged as **QB1** in `docs/handoffs/questions.md`. Boss: please apply it.
- With `supabase/` out of the way (an exact copy of the project without `supabase/`, in the scratchpad), `tsc`, `lint` and both builds are clean. Proof in section 7.
- **No browser was opened** (hard rule), so nothing was clicked through. The app was proved by type check, build, a `next start` smoke test (HTTP codes and headers) and a Node harness over the mock API. Visual QA at 1280 px and 360 px is for the tester and gate B.
- **The real backend was never run.** Track A's database was not visible to me. Everything goes through `lib/api.ts`, written to spec sections 2 to 5. Compare the list in section 3 with Track A's RPCs.

## 2. How to run it on the mock (no Supabase needed)

```
cd ~/Desktop/OS/Active/vibe-mvp
NEXT_PUBLIC_API_MOCK=1 npm run dev        # then open http://localhost:3000
```

A yellow "MOCK DATA" badge shows in the corner. Mock auth lives in `sessionStorage` (survives a reload, not a new tab). The mock runs on a fake server clock 7 s ahead of the browser, so the clock-offset code is exercised. Any email and a password of 8+ characters works (shorter gives `weak_password`).

| Route | What you see |
|---|---|
| `/` | Landing: Host a session / Join a session. |
| `/login` | Sign up / sign in (email + password, D6). `?next=` is honoured (relative paths only). |
| `/join?code=TEAM42` | Join form. `TEAM42` is a ready-made session run by a bot host. Wrong code shows the `invalid_code` message. |
| `/host/new` | Create form: title, prompt, solo and team minutes, anonymous toggle, vote limit. Needs sign-in. |
| `/host/demo` | A hosted session (join code `HELP42`) in the lobby. Bots Ana, Bruno and Chen join. Host walks every scene: Start, pause, +/- 60 s, skip, end. Projector layout. |
| `/s/demo-p` | The participant view of the bot-hosted session (code `TEAM42`). The bot host advances lobby to solo about 9 s after the first visit; then you walk solo, merging, team board and voting yourself with the timers. Phone layout (use a 360 px window). |
| Any `/host/<id>` or `/s/<id>` created in the mock | Same, for sessions you created. An unknown id gives the `not_member` screen. |

The mock is per tab (its memory is not shared), so one tab cannot see another. Walk the host journey on `/host/demo` and the participant journey on `/s/demo-p`.

## 3. What `lib/api.ts` exports (compare with Track A)

`lib/api.ts` is the only file that calls Supabase (besides `lib/supabase/*`). All RPC errors are thrown as `ApiError` with the spec section 2.9 code taken from the exception message.

| Export | Backend call | Arguments sent |
|---|---|---|
| `signUp(email, password)` | `auth.signUp` | |
| `signIn(email, password)` | `auth.signInWithPassword` | |
| `signOut()` | `auth.signOut` | |
| `getCurrentUser()` | `auth.getUser` | |
| `createSession(input)` | RPC `create_session` | see `NewSessionInput` in `lib/types.ts` |
| `joinSession(code, username)` | RPC `join_session` | `p_code`, `p_username` |
| `getSessionState(id)` | RPC `get_session_state` | `p_session_id` |
| `advancePhase(id, from)` | RPC `advance_phase` | `p_session_id`, `p_from` |
| `pauseTimer(id)` / `resumeTimer(id)` | RPC `pause_timer` / `resume_timer` | `p_session_id` |
| `adjustTimer(id, deltaSeconds)` | RPC `adjust_timer` | `p_session_id`, delta (UI sends +60 / -60) |
| `endSession(id)` | RPC `end_session` | `p_session_id` |
| `addIdea(id, body)` | RPC `add_idea` | `p_session_id`, `p_body`; returns the idea id |
| `updateIdea(ideaId, body)` | RPC `update_idea` | `p_idea_id`, `p_body` |
| `deleteIdea(ideaId)` | RPC `delete_idea` | `p_idea_id` |
| `castVote(groupId)` / `retractVote(groupId)` | RPC `cast_vote` / `retract_vote` | `p_group_id`; returns `VoteResult` |
| `listParticipants(id)` | view/table `session_participants` | `user_id, username, joined_at` |
| `listMyIdeas(id)` | table `ideas` | `id, body, created_at, updated_at` |
| `listGroups(id)` | view `board_groups` | `id, session_id, rep_text, author_count, idea_count, vote_total, my_votes` |
| `listGroupIdeas(id)` | view `ideas_visible` | `group_id, session_id, body, author_name` |
| `embedIdea(ideaId)` | Edge Function `embed-idea` | fire and forget after `addIdea` / `updateIdea` |
| `openSessionChannel(id, me, handlers)` | Realtime private channel `session:<id>` + presence | returns an unsubscribe function |

Exact argument names are in `lib/api.ts` (about 310 lines); if Track A named a parameter differently, that file is the one place to change.

## 4. Routes and components

Routes (`app/`):
- `app/page.tsx`: landing.
- `app/login/page.tsx`: `LoginForm` under Suspense.
- `app/join/page.tsx`: `JoinForm` under Suspense (reads `?code=`).
- `app/host/new/page.tsx`: `NewSessionForm`.
- `app/host/[id]/page.tsx`: `HostScreen` (Suspense + async `params`, Next 16 pattern).
- `app/s/[id]/page.tsx`: `ParticipantScreen` (same pattern).
- `app/layout.tsx`: Geist fonts, `MockBadge`. (`MotionConfig reducedMotion="user"` sits in `SceneSwitch`.)
- `app/globals.css`: light-only zinc tokens in the shadcn look, focus ring, reduced-motion.

Screens and scenes (`components/`):
- `HostScreen`: host shell, projector layout: header, `Timer`, `HostControls`, scene switch lobby / solo / merging / team / results.
- `ParticipantScreen`: phone shell: header with `Timer` and (team phase) `VotesLeft`, same scenes for a participant.
- `SceneSwitch`: `AnimatePresence mode="wait"` fade between scenes.
- `HostLobby` + `JoinCodeBanner` + `ParticipantList`: big join code and link, live participant list.
- `WaitingRoom`: participant lobby.
- `SoloHost` + `IdeaCounter`: host solo view, idea count only (never contents).
- `SoloParticipant` + `SoloBoard` + `IdeaInput`: private idea entry (280 chars), edit, delete, own list.
- `MergingTransition`: "AI is merging" state with spinner and fallback text.
- `TeamHost`, `TeamParticipant`, `TeamBoard` (`SpiralBoard` for the projector, `PhoneGrid` for phones), `StickyNote`, `VoteDots`, `GroupSheet` (tap a group on a phone to see its ideas and vote).
- `Results`: ranked list sorted by votes, top 3 highlighted with rank labels, tap a row to open its ideas (`GroupSheet`). Empty states: "No ideas to rank", and "Nobody voted" with ideas ordered by people count.
- `Timer`, `HostControls`: server-authoritative countdown; host buttons Start, Pause/Resume, +/- 60 s, Skip, End.
- `LoginForm`, `JoinForm`, `NewSessionForm`, `AuthStatus`.
- Shared: `PageShell`, `LoadingScreen`, `ConnectionBanner` (offline / reconnecting), `MockBadge`.
- `components/ui/`: `button`, `field` (`Label`, `Input`, `Textarea`, `Hint`, `Toggle`), `card` (`Card`, `Badge`), `feedback` (`Spinner`, `Alert`, `CenterMessage`, `LinkButton`). Hand-written Tailwind, no shadcn CLI, no UI kit.

Library (`lib/`):
- `types.ts`, `errors.ts` (friendly messages for every code in spec 2.9), `validate.ts`, `time.ts`, `board.ts` (note sizes, spiral layout, sorting), `cn.ts`.
- `api.ts` (real), `api.mock.ts` (identical exports), `backend.ts` (picks one; see deviations).
- `hooks/`: `useSession` (state, clock offset, polling, channel, auto-advance), `useBoard`, `useVoting`, `useLiveQuery`, `useNow`, `useCountdown`, `useRequireUser`, `useElementSize`.

Every scene has loading, empty and error states (`LoadingScreen`, `CenterMessage`, `Alert`; the board shows "No ideas yet" and the results show "No votes yet").

## 5. What is mocked

`lib/api.mock.ts` (752 lines) has the same exports as `lib/api.ts` and `lib/backend.ts` types it as `typeof real`, so a drift fails the build.
- In-memory sessions on a fake server clock 7 s ahead; mock auth in `sessionStorage`.
- Bots Ana, Bruno, Chen join lobbies and add ideas during solo (up to 12).
- "Merging": a fake merge after about 2 s into 4 sample groups (author counts 1, 1, 2, 4), so note sizes and the spiral show.
- Vote limit (`vote_limit`), retract, host cannot vote (`not_member`), `invalid_code`, `rate_limited` after 10 failed joins and after 50 ideas from one user, `invalid_input` for 281 chars, stale `advance_phase` is a no-op returning the current state.
- Realtime events (`state`, `idea_count`, `participants`, `votes`) through an in-memory emitter.
- NOT mocked: RLS, real Realtime authorisation, the Edge Function, real embeddings and the real merge algorithm, rate limits at the Supabase layer, multi-tab sync (each tab has its own memory).

## 6. Deviations from the spec, and why

1. **`lib/backend.ts` picks mock or real**, instead of `lib/api.ts` containing the mock switch. Keeps `lib/api.ts` purely real, and the mock out of production bundles: `next.config.ts` inlines `NEXT_PUBLIC_API_MOCK` ("1" or "0") at build time and `backend.ts` uses a `require` inside that flag, so the bundler drops the mock. Checked: the demo codes `TEAM42` and `HELP42` appear in 0 chunks of a real build and in 5 chunks of the mock build. The UI imports `api` from `lib/backend.ts`.
2. **Auth is email + password for everyone (D6)**, so there is a `/login` route and `AuthStatus`; the spec text still mentions anonymous sign-in in places.
3. **`next.config.mjs` was replaced by `next.config.ts`** (B9 names the `.ts` file). Same `cacheComponents`, `partialPrefetching` and turbopack css rule, plus the security headers: `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security`. I deliberately did not add a full script-src CSP (Next inline scripts need nonces and a proxy change; out of scope). Logged as a known gap below.
4. **Host timer buttons are +/- 60 s** (spec gives no step size).
5. **Votes left is derived** from the groups' `my_votes` (spec 5 has no "my votes left" read), patched optimistically from the `VoteResult` and reconciled on the next fetch.
6. **`join_session` returns `{ok:false,error}` instead of throwing** for `invalid_code` and `rate_limited` (the mock and `api.ts` normalise both forms), so the join form can show the message inline without a try/catch path.
7. **Usernames in presence** come from `listParticipants`, not from the auth user (accounts have only an email).
8. **`PageProps<...>` is not used**: explicit `{ params: Promise<{ id: string }> }` types, because the global type exists only after typegen.
9. **Auto-advance** at 0 is done by the host immediately and by participants after 2 s plus 0 to 2 s random jitter, up to 5 tries 2 s apart, as insurance when the host's tab is asleep. `advance_phase(from)` makes duplicates harmless.
10. **Host does not vote** (QB2 asks to confirm).

## 7. Proof

All run 2026-12-09. "Copy" means `/private/tmp/claude-501/s/083254229970/scratchpad/build-copy`, a byte-identical copy of `app/ components/ lib/ public/ next.config.ts proxy.ts package*.json tsconfig.json` without `supabase/` (diffed in sync before the runs).

In place (the failing check, QB1):
```
$ npx tsc --noEmit
supabase/functions/embed-idea/index.ts(15,30): error TS2307: Cannot find module 'npm:@supabase/server@1' ...
supabase/functions/embed-idea/index.ts(37,4): error TS2304: Cannot find name 'Deno'.
supabase/functions/embed-idea/index.ts(39,11): error TS7006: Parameter 's' implicitly has an 'any' type.
(only that file; 6 errors, none in app/ components/ lib/)

$ npm run lint
supabase/functions/embed-idea/index.ts
  140:1  warning  Assign object to a variable before exporting as module default  import/no-anonymous-default-export
✖ 1 problem (0 errors, 1 warning)

$ npx tsc --noEmit -p <scratchpad>/tsconfig.check.json   (same options, Track B files only)
exit=0
```

Copy, real mode:
```
$ npx tsc --noEmit            -> exit=0
$ npm run lint                -> exit=0, no output
$ npm run build
┌ ○ /
├ ○ /_not-found
├   /host/[id]
│ └ ◐ /host/[id]
├ ○ /host/new
├ ○ /join
├ ○ /login
└   /s/[id]
  └ ◐ /s/[id]
ƒ Proxy (Middleware)
```

Copy, mock mode:
```
$ NEXT_PUBLIC_API_MOCK=1 npx tsc --noEmit   -> exit=0
$ NEXT_PUBLIC_API_MOCK=1 npm run build      -> same route table as above, exit 0
```

`next start` smoke test on the mock build: `/`, `/login`, `/join`, `/host/new`, `/host/demo`, `/s/demo-p` and `/s/x` returned 200 (the host and participant pages render a client shell; the mock decides access after load); all 6 security headers present; the "MOCK DATA" badge is in the HTML. Same build without the flag: the badge and the demo codes are absent.

Mock API harness (Node, compiled `lib/api.mock.ts`, `lib/time.ts`, `lib/board.ts`; 22 checks, all PASS): sign-up and sign-in, create session, join, lobby to solo to merging to team to results, stale `advance_phase` is a no-op, add / list / 281-char rejection, pause and resume, 4 groups, late join and rejoin, two votes then `vote_limit`, retract gives a vote back, `ideas_visible` rows, results sorted by votes, `ended_at` set, unknown code gives `invalid_code`, spiral layout has no overlapping notes in a 923 x 664 box, note-size caps (host 140 base, cap 2.4; phone cap 1.8; the phone base was 96 then, now 112).

Code audit (grep over `app components lib`): 0 em or en dashes, 0 `console.*`, 0 `dangerouslySetInnerHTML`, 0 `any` / `@ts-ignore` / eslint-disable. `process.env` is read only in `lib/backend.ts` (the mock flag) and the untouched `lib/supabase/*`. No key was read or printed; `.env.local` was not opened. Only dependency added: `motion` 15.0.2, exact, MIT (row in `docs/LICENSES.md`).

## 8. Files I wrote

`app/*`, `components/*`, `lib/*` (except `lib/supabase/*`), `next.config.ts` (and removed `next.config.mjs`), `package.json`, `package-lock.json` (motion only), `docs/LICENSES.md` (1 row), `docs/handoffs/questions.md` (QB1, QB2, appended), this file. Not touched: `supabase/`, `proxy.ts`, `lib/supabase/*`, `tsconfig.json`, `.env.local`.

## 9. Known gaps

- Fixed after the boss's browser check (2026-12-09): host spiral notes were not absolutely positioned (`StickyNote` got a `positioned` prop, set by `SpiralBoard`); phone notes broke words at 360 px (phone base 96 to 112 in `lib/board.ts`, phone font share 0.15 to 0.13 via `fontRatio`). A word longer than about 9 characters can still wrap mid-word by `break-words`, by design.
- Not seen in a browser by me: layout at 1280 px (projector) and 360 px (phone), the 5 m readability of the host text, motion feel, and the keyboard and focus order are all unchecked by eye. The tester and the 3-browser run (B10) must do this. If something is cramped, the quickest knobs are `BASE` and the caps in `lib/board.ts`, and the text sizes in `HostScreen`.
- The real backend path (`lib/api.ts`, `openSessionChannel`, private channel auth, presence) has never run against Supabase. Likely first-run surprises: a differently named RPC argument, a column name in a view, `join_session` returning a different shape, or Realtime authorisation rejecting `session:<id>`.
- Mock bots behave simply: no names collide with real participants, and the mock is per tab, so two windows cannot see each other.
- No QR code on the join screen (the big code and link are shown).
- Full script-src CSP not set (see deviation 3); clickjacking and sniffing are covered by the headers.
- No automated UI tests were added (only the Node harness, which lives in the scratchpad and is not in the repo).
- The `import/no-anonymous-default-export` lint warning is in Track A's Edge Function file; an eslint ignore for `supabase/**` would silence it (in QB1).
- Authors are hidden when the session is anonymous: the UI shows `author_name` only when the view returns one (`GroupSheet`) and shows nothing when it is null. Track A's view must enforce the hiding; the UI does not.
