# vibe-mvp: Brainstorm Live

Real-time team brainstorming app for the 2-hour live session "Ship an MVP in 2 Hours | Vibe Coding" (2026-12-09). Host projects the board, participants join by code on their phones: solo ideas (private), AI merge of similar ideas, team board, dot voting, results.

Built with the `multi-agent-build` skill, **light mode** (researcher, implementer x2, tester, security reviewer, product-user). Handoffs: `docs/handoffs/`. Decisions (binding): `docs/decisions.md`. Spec: `docs/handoffs/01_spec.md` (approved at gate A, 2026-12-09).

## Stack and accounts (all our own)
- Next.js 16 (App Router, TypeScript strict, Tailwind, `motion`), Supabase (own project `fjqhjjtkmkmklsknzfqi`, org alpsarmands), Vercel (team AfterWork, project `vibe-mvp`), GitHub `alpsarmands/vibe-mvp` (PUBLIC, HTTPS remote via `gh auth setup-git`; this Mac's default SSH key belongs to a different account: never push with it).
- Live: https://vibe-mvp-five.vercel.app
- Vercel is NOT linked to GitHub (Vercel lists only armandsalps's own repos). Deploy by hand: `cd ~/Desktop/OS/Active/vibe-mvp && npx vercel deploy --prod --yes --scope after-work3`.

## Hard rules for this project
- Only the publishable key (`sb_publishable_...`) is ever used. Never the secret / service_role key, never the DB password, in code, chat or files. `.env.local` stays git-ignored.
- Sign-in is email + password for everyone (D6), no anonymous sign-in. Supabase Auth: Confirm email OFF, min password 8, Realtime public access OFF, sign-up/sign-in rate limit 100 per 5 min per IP (default was 30; raised for shared venue Wi-Fi) (all set 2026-12-09).
- Every table has RLS; writes only through the SECURITY DEFINER RPCs; each security rule has a test (spec section 6).
- Public repo: nothing private goes into it. Private notes live in the OS, not here.
- No em dashes in anything a reader sees.

## Where it stands (2026-12-09)
Gate A approved. Track A (database + Edge Function + SQL tests) and Track B (UI on a mock API) are being built in parallel. Dashboard steps done: Auth settings, Realtime public access off. Still to do by the boss: apply the 3 migrations in the SQL editor, deploy the `embed-idea` Edge Function with secret `ALLOWED_ORIGINS`, run the tests, Security Advisor, then tester, security review, gate B, 3-browser run.

## Notes
- `notes/log.md`: dated history. Read when resuming.
