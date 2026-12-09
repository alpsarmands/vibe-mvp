# Constitution: rules every change must keep

Breaking a rule needs the owner's yes, recorded in `decisions.md`, and this file is updated in the same commit.

## Safety and quality (what the product must never do)
- Treat every client as hostile. Every rule is enforced in Postgres (RLS, constraints, RPCs) or Edge Functions, never only in the UI.
- During the solo phase a user reads only their own ideas (and never anyone's embeddings), also via Realtime.
- In anonymous mode `author_id` never reaches a client (API, Realtime, exports, errors).
- Only the host can run host actions; phases move only on the server, in order: lobby, solo, merging, team, results.
- Vote limits hold under parallel requests. Voting only in the team phase.
- Timers are server-authoritative; clients never decide a phase change.
- RLS on for every table, deny by default, no `using (true)` on user data.

## People and privacy
- No `service_role` / `sb_secret_` key or DB password in the browser, in code, in a commit, or in any prompt or handoff. `.env*` is git-ignored.
- User text is rendered as plain text, never as HTML. No personal data or tokens in logs.

## Money
- Anything that costs money needs the owner's yes first, with the price said. Free tiers only for now.

## Building
- Licences: no AGPL, GPL or non-commercial dependencies (flag before use).
- Every security rule gets a test that proves it. Tests are never weakened to make them pass.
- Pinned dependencies, lockfile committed, no high/critical `npm audit` issues.
