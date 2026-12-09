# Build: "Brainstorm Live", a real-time team brainstorming web app

## Concept
A Menti-style web app for team brainstorming sessions. Each session has two phases:
1. **Solo phase:** each participant has their own timer and their own personal board. They write ideas privately and the board fills up with sticky notes.
2. **Team phase:** when the solo timer ends, everyone switches with an animation to one large shared board that shows every idea. Ideas that overlap in meaning merge into one note. The more people who had the idea, the bigger the note. The team then votes and reacts during a shared team timer.

## Tech stack
- **Frontend:** Next.js (App Router) + TypeScript + Tailwind CSS. Framer Motion for the scene change and for sticky notes growing.
- **Backend:** Supabase for Auth, Postgres, Realtime (broadcast + presence + postgres_changes), and Edge Functions.
- **Semantic overlap:** the `pgvector` extension plus embeddings made in a Supabase Edge Function with the built-in `gte-small` model (`Supabase.ai.Session`), so no outside AI API key is needed.
- Use Supabase CLI migrations for all schema changes. Turn on Row Level Security for every table.

## Users & auth
- Supabase Auth with email magic link for hosts and registered users.
- Guests can join a session with only a username through Supabase **anonymous sign-in**. Store the username in a `profiles` table.
- Usernames must be unique within a session.

## Session flow
1. The host creates a session: a title, a prompt question (e.g. "How might we reduce onboarding time?"), the solo timer length, the team timer length, and the number of votes each person gets. The host also turns **anonymous ideas** on or off.
2. The app makes a **6-character join code** and a **QR code**. Participants join at `/join` or by scanning the QR code.
3. **Lobby:** a live list of participants who have joined, using Supabase Presence.
4. **Host controls:** start, pause, resume, add or remove time, skip to the next phase, and end the session. Only the host sees these controls.
5. Phases: `lobby → solo → merging → team → results`.

## Timers (important)
- Timers are **server-authoritative**. Store `phase`, `phase_started_at`, `phase_ends_at` and `paused_remaining_ms` on the session row. Each client works out the remaining time from these values and corrects for its own clock offset. Clients never run their own timers.
- Phase changes are broadcast over Realtime so that every client switches scenes at the same moment.
- When the solo timer runs out, the client must not decide on its own to change phase. The phase moves to `merging` through a database function or Edge Function, so it happens exactly once.

## Solo phase: personal board
- A private board showing only the user's own sticky notes, with a large timer and the prompt question.
- Fast entry: type and press Enter to add a note. Notes can be edited and deleted while the solo phase lasts.
- Each idea is saved to Supabase as soon as it is written. RLS makes sure no one else can read it during the solo phase.
- A small live counter shows "X ideas submitted by the team" without showing any of the content.

## Merging: semantic overlap
- Each idea is embedded with `gte-small` when it is created, through an Edge Function or a database webhook.
- When the solo phase ends, cluster the ideas by cosine similarity: greedy or agglomerative grouping with a threshold of about 0.85, which can be changed in config. Each cluster becomes one **idea group**:
  - Its representative text is the shortest or most central idea.
  - `count` is the number of distinct authors in the group.
  - It keeps a list of the original ideas, which can be expanded to "see all 4 versions".
- Show a short "Merging ideas…" transition while this runs.

## Team phase: shared board
- A large shared canvas with one sticky note per idea group. **Note size grows with `count`** (e.g. base size × (1 + 0.35 × (count − 1)), with an upper limit). Bigger groups are placed toward the centre.
- A shared team timer.
- **Dot voting:** each user has N votes to spend and can put more than one vote on the same group. A vote can be taken back. A "votes remaining" counter is shown. Vote totals update live.
- **Reactions:** emoji reactions on each note (👍 🔥 💡 ❓), updated live.
- **Comments:** a short comment thread on each idea group, opened from the note.
- **Anonymous mode:** when it is on, the names of idea authors are never sent to clients. Do this with a Postgres view or RPC that leaves out `author_id`. Hiding the name only in the UI is not enough.

## Results
- Idea groups ranked by votes, then by count. The top 3 are highlighted.
- **Export:** CSV (all ideas, groups, votes and reactions), Markdown summary, and PDF.

## Session history
- A `/dashboard` for logged-in users that lists past sessions they hosted or joined, with date, prompt, number of participants and the top idea.
- A past session can be opened again in read-only mode to see its results board.

## Data model (suggested)
`profiles`, `sessions`, `session_participants`, `ideas` (with `embedding vector(384)`), `idea_groups`, `idea_group_members`, `votes`, `reactions`, `comments`. Add sensible indexes, add an HNSW index on `embedding`, and
a phone and hosts will project the board on a big screen.
- A smooth zoom or scatter animation when moving from the personal board to the team board.
- Empty, loading and error states for everything. When the connection drops, reconnect automatically and get back in sync with the current phase.
- Input validation with Zod. Rate-limit idea submissions.
- Tests: unit tests for clustering, timer maths and vote limits, and one Playwright end-to-end test of a full session with 3 simulated users.
- No secrets in the code. Use `.env.local` and add a `.env.example`.

## Deliverables
1. A plan with the schema, routes and real-time event design, ready for my approval before you write code.
2. Supabase migrations, RLS policies and the Edge Functions.
3. The Next.js app, built phase by phase: auth/join → lobby → solo → merging → team → results → history/export.
4. A README with setup steps (Supabase project, enabling pgvector, deploying the Edge Functions, environment variables).

A few choices I made for you:
- Overlap detection uses Supabase's built-in gte-small model, so you don't need an OpenAI or other AI API key and it costs nothing extra.
- The server controls the timers. Without this, people's timers drift apart and their screens change phase at different moments.
- Anonymous mode is enforced in the database, not only hidden in the UI, so author names can't be seen in network requests.
- The plan comes first: the prompt asks the AI to show you a plan and wait for your approval before it writes code.

## Security requirements (the app will get a professional security audit after launch)
Treat every client as hostile. Enforce every rule in Postgres (RLS, constraints, RPCs) or in Edge Functions, never only in the UI. For each requirement below, write a test that proves it holds.

### Supabase / database
- RLS is ON for **every** table, with deny-by-default policies. Write separate SELECT, INSERT, UPDATE and DELETE policies. No policy may use `using (true)` on user data.
- The `service_role` key is **never** sent to the browser and never uses a `NEXT_PUBLIC_` variable. Only Edge Functions and server code may use it.
- Every view uses `security_invoker = true`. Every `SECURITY DEFINER` function sets `search_path = ''`, uses fully qualified table names, checks `auth.uid()` and session membership itself, and is granted only to the roles that need it. Run `revoke execute ... from public, anon` and grant access again explicitly.
- **Solo-phase privacy:** while the phase is `solo`, a user can read only their own ideas. This is enforced by RLS, which checks the session's current phase. postgres_changes must not leak other users' ideas, and neither may the embeddings.
- **Anonymous mode:** clients can never read `author_id`, in the API, Realtime payloads, exports or error messages.
- **Host-only actions** (start, pause, skip, change timers, end session) are RPCs that check that `auth.uid()` is the session host. Participants cannot change the `sessions` row directly.
- **Phase changes** happen only on the server and only from the phase that should come before (e.g. `team` can only follow `merging`). Clients cannot move the phase forward or back.
- **Votes:** the vote limit per user is enforced in the database with a constraint, a trigger or an RPC that runs in a transaction. Test it with parallel requests so race conditions can't add extra votes. Voting is allowed only during the `team` phase.
- **Input limits:** CHECK constraints on text length (ideas ≤ 280 characters, comments ≤ 500, usernames 2–24 characters from an allowed character set), plus server-side Zod validation.
- Users can edit or delete only their own ideas, comments, votes and reactions, and only during the phase where that action is allowed.
- Run Supabase **Security Advisor** and `supabase db lint` and fix every warning.

### Realtime
- Use **private channels** with RLS policies on `realtime.messages`, so only members of a session can subscribe to it or broadcast on it.
- Clients must never be trusted to broadcast phase or timer events. Those come only from the server or from database changes. If a client broadcast says the phase changed, the client confirms it against the database before acting on it.

### Auth & sessions
- Anonymous sign-ins have CAPTCHA turned on (Turnstile or hCaptcha) and are rate-limited.
- Magic-link redirect URLs are allowlisted in Supabase Auth settings, and there are no open redirects (`?next=` parameters only accept relative paths).
- **Join codes:** made with a cryptographically secure random generator, 6 or more characters from a non-ambiguous alphabet. Join attempts are rate-limited by IP and user so that codes can't be guessed by brute force. A code expires when its session ends.
- Users who have been removed or have left a session lose access straight away.

### Edge Functions
- Every function checks the JWT and checks that the caller is a member of the session before doing anything.
- The embedding and clustering functions can only be triggered by the server, or are rate-limited, so that nobody can use them to run up compute costs.
- CORS is limited to the app's own domain.
- Errors return generic messages to the client and detailed logs on the server. No stack traces or SQL text reach the client.

### Frontend / web
- No `dangerouslySetInnerHTML`. All text written by users is rendered as plain text, so ideas and comments cannot inject scripts (XSS).
- Security headers: a strict CSP (no `unsafe-inline` scripts, `connect-src` limited to the Supabase URL), HSTS, `X-Frame-Options: DENY` or `frame-ancestors 'none'`, `Referrer-Policy`, `Permissions-Policy`, and `X-Content-Type-Options`.
- **Exports:** neutralise CSV formula injection by prefixing cells that start with `=`, `+`, `-`, `@`, tab or carriage return. Escape content in the PDF and Markdown exports. Only session members can export.
- **Rate limiting:** on idea, comment and reaction submissions and on join attempts. Use Postgres-based or Upstash limits, not client-side checks.
- Do not log personal data or tokens. Remove all `console.log` calls from production builds.

### Supply chain & config
- Pin dependency versions, commit the lockfile, and make sure `npm audit` shows no high or critical issues.
- `.env*` files are listed in `.gitignore`. Add a secret scan (e.g. gitleaks) to CI.

### Security deliverables
- A `SECURITY.md` with a threat model (what attackers could aim for: other users' private ideas, author names in anonymous mode, extra votes, the host's controls, phase changes, compute costs) and how each is protected.
- **RLS test suite** (pgTAP or SQL tests run with the Supabase CLI): for each table and phase, test as host, as
ies to vote over the limit, change the phase as a non-host, read another user's solo ideas, de-anonymise authors, and subscribe to another session's channel. Every attempt must fail.

Before launch, also have a different agent or tool review the finished code. A model tends to miss flaws in code it wrote itself. Running /code-review or a security-reviewer pass on the finished repo before the expert sees it would catch the obvious problems first.
