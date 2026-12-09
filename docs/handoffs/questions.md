# Questions

The implementer appends; the researcher answers directly beneath each with a decision. At most 3 rounds per task, then the boss decides or asks the owner.

Format: `Q<n> | what you tried | what you saw | the decision needed`

QB1 | Ran `npm run build` and `npx tsc --noEmit` in the project root after Track A added `supabase/functions/embed-idea/index.ts` (Deno code) | The Next.js type check includes it (tsconfig.json has `"include": ["**/*.ts"]`) and fails with `Cannot find name 'Deno'` and `Cannot find module 'npm:@supabase/server@1'`, so the in-place build fails even though all Track B code passes. I tried to add `"supabase"` to `exclude` in tsconfig.json but tsconfig.json is outside my write list and the edit was blocked, so I did not change it. Proof builds ran on a copy without `supabase/` | Boss: change `"exclude": ["node_modules"]` to `"exclude": ["node_modules", "supabase"]` in tsconfig.json (one line). The lint warning `import/no-anonymous-default-export` in the same Edge Function file is harmless; an eslint ignore for `supabase/**` would silence it.
QB2 | Spec 2.6 and 5 do not say whether the host may vote | The mock follows section 5 (host calls no vote RPCs): the host screen shows totals only and never vote buttons | Confirm the real `cast_vote` also rejects the host, or tell Track B to show vote buttons to the host as well. Default kept: host does not vote.
