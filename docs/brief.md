# Brief

Filled in by the boss with the owner at kick-off. Every role reads this first. Unknowns stay TBD and go into `handoffs/open_inputs.md`.
Source of requirements: `docs/source_prompt.md` (the owner's full prompt, copied 2026-12-09). Read it in full. It has two garbled spots (see decisions.md D1).

## Goal
- What we're building, in one sentence: "Brainstorm Live", a Menti-style real-time team brainstorming web app: private solo phase, then a shared board where overlapping ideas merge (bigger note = more people had it), then dot voting, reactions, comments, results and export.
- Who it's for: facilitators (hosts) running workshops and the teams they brainstorm with. First real users: the audience of the live coding session "Ship an MVP in 2 Hours | Vibe Coding".
- Success looks like (a number where possible): a full session with 3 simulated users runs end to end (lobby, solo, merge, team, vote, results), and every security rule in the source prompt has a test that proves it. TBD: how much of that must exist by the end of the 2 hours.
- Deadline / time budget: the session is 2 hours, live, collaborative (2026-12-09). TBD: what must be demoable at the end.

## Persona (the product-user plays this person)
- Host: a team lead running a 30-minute workshop on a projector, with 8 to 15 people on phones, who has used Mentimeter and hates setup friction.
- Participant: a colleague joining from a phone with a 6-character code, no account, who wants to type fast and not be judged.
- Distrusts a tool when: their private ideas could be seen by others early, names show in anonymous mode, or the timer differs between screens.

## Hard constraints
- Where it runs: cloud. Next.js on Vercel (colleague is setting it up, TBD URL), Supabase project `vibe-mvp` (ref fjqhjjtkmkmklsknzfqi, owner's login).
- Never through Claude: the Supabase `service_role` / `sb_secret_` key and the database password. Never in prompts, files, tests or handoffs. Only the publishable key (already in `.env.local`).
- Licences: no AGPL/GPL/non-commercial dependencies. Embeddings: Supabase built-in `gte-small` (no outside AI API key).
- Stack: Next.js 16 (App Router), but the source prompt says TypeScript: the repo was created as JavaScript (decision D2 pending). Tailwind, Framer Motion, Supabase (Auth, Postgres, Realtime, Edge Functions, pgvector).
- Money: none. Supabase free tier, Vercel free tier. No paid APIs.

## Out of scope for v1
- TBD: owner decides the cut at gate A. Boss proposal is in decisions.md D3.

## Setup
- Mode: light (plus a security reviewer at the end if the owner agrees, TBD)
- Learning switch: off (live session: ship it)
- Reviewer focus: security (RLS, anonymous mode, vote races, realtime private channels)
