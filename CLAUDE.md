# vibe-mvp: Brainstorm Live

Real-time team brainstorming app for the 2-hour live session "Ship an MVP in 2 Hours | Vibe Coding" (2026-12-09). Host projects the board, participants join by code on their phones: solo ideas (private), AI merge of similar ideas, team board, dot voting, results.

Built with the `multi-agent-build` skill, **light mode** (researcher, implementer x2, tester, security reviewer, product-user). Handoffs: `docs/handoffs/`. Decisions (binding): `docs/decisions.md`. Spec: `docs/handoffs/01_spec.md` (approved at gate A, 2026-12-09).

## Stack
- Next.js 16 (App Router, TypeScript strict, Tailwind, `motion`), Supabase (Auth, Postgres with RLS, Realtime, Edge Function `embed-idea`), Vercel, public GitHub repo `alpsarmands/vibe-mvp`.
- Live: https://vibe-mvp-five.vercel.app
- Accounts, deploy command, push rules and local-run notes are private and live in the OS folder: `context/tools/vibe-mvp.md` (this repo is public, so none of that is written here). Read it before deploying or pushing.

## Hard rules for this project
- Only the publishable key (`sb_publishable_...`) is ever used. Never the secret / service_role key, never the DB password, in code, chat or files. `.env.local` stays git-ignored.
- Sign-in is email + password for everyone (D6), no anonymous sign-in. Supabase Auth: Confirm email OFF, min password 8, Realtime public access OFF, sign-up/sign-in rate limit 100 per 5 min per IP (raised for shared venue Wi-Fi).
- Every table has RLS; writes only through the SECURITY DEFINER RPCs; each security rule has a test (spec section 6).
- Public repo: nothing private goes into it (no account notes, no machine paths, no keys). Private notes live in the OS, not here.
- No em dashes in anything a reader sees.

## Where it stands (2026-12-09)
- Built and live on the real backend: database (3 migrations), Edge Function, UI. SQL tests 01 to 04 pass live (re-run after the D10 change).
- Real-backend 3-browser run found one real bug: the merge threshold 0.85 merged unrelated ideas with the gte-small model. Measured and fixed (D10): default now 0.90; on 16 probe ideas exactly the 3 true duplicate pairs merge.
- Security review 2: 0 blockers, 3 concerns, all fixed (D11) and live: open redirect on login, venue join lockout, invisible characters, headline rule, API-callable event trigger function. SQL tests 01 to 04, the C1 unit test and the vote race pass. Accepted for v1: C2 full fix, ZWJ emoji, 4 notes (`docs/handoffs/backlog.md`).
- Still to do: redeploy, finish the voting and results run, tester, product-user, gate B, push (needs a yes).

## Notes
- `notes/log.md`: dated history. Read when resuming.
