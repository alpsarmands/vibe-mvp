# Licences

Every library, model and service the product uses. The implementer adds a row when adding a dependency. Flag AGPL, GPL and non-commercial terms before use.

| Component | Version | Licence | Runtime or dev only | Why it's needed / notes |
|---|---|---|---|---|
| motion | 15.0.2 (pinned exact) | MIT | Runtime (client) | Framer Motion's `motion/react`: spring layout moves on the team board, scene switches, note pop-ins. Pulls in framer-motion 15.0.2, motion-dom 15.0.2 and motion-utils 15.0.0, all MIT. No other dependency was added for Track B. |
| @supabase/server | 1.x (Deno, `npm:@supabase/server@1`, checked 1.10.0 on npm) | MIT | Runtime (Edge Function only) | `withSupabase` verifies the caller's JWT inside `embed-idea`. Not in package.json: it is imported by the Edge Function in `supabase/functions/embed-idea/index.ts`. |
| gte-small (model `thenlper/gte-small`) | as served by Supabase Edge Runtime `Supabase.ai.Session('gte-small')` | MIT (checked on Hugging Face) | Runtime (Edge Function) | 384-dimension English text embeddings for merging similar ideas. Runs inside Supabase, no API key, no per-call cost. English only. |
| pgvector | the version Supabase ships (extension `vector` in schema `extensions`) | PostgreSQL License (permissive) | Runtime (database) | `extensions.vector(384)` column and HNSW cosine index; `<=>` operator in `private.cluster_session`. |
| @supabase/supabase-js | 2.120.0 (already in package.json) | MIT (checked on npm) | Runtime (client) and `supabase/tests/vote_race.mjs` | Used by `vote_race.mjs` as already installed; nothing added for Track A. |
