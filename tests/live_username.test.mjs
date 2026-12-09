// Username join rules on the live backend, one fresh user per case. Needs TESTER_ENV from live_api.test.mjs.
// Run: node --env-file=.env.local --env-file=<tester-accounts.env> tests/live_username.test.mjs
import { createClient } from "@supabase/supabase-js";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const mk = () => createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const login = async (p) => { const c = mk(); const { error } = await c.auth.signInWithPassword({ email: process.env[p + "_EMAIL"], password: process.env[p + "_PASSWORD"] }); if (error) throw new Error(error.message); return c; };
const host = await login("OUT"); // the outsider hosts this one
const s = await host.rpc("create_session", { p_title: "names", p_prompt: "p", p_solo_seconds: 30, p_team_seconds: 30, p_votes_per_user: 1, p_anonymous: true });
if (s.error) { console.log("BLOCKED create_session:", s.error.message); process.exit(0); }
const code = s.data.join_code;
const cases = [["x", "invalid_username"], ["x".repeat(30), "invalid_username"], ["<b>hi</b>", "invalid_username"], ["ali​ce", "invalid_username"], [" pad ", "ok(trimmed)"], ["Alice", "ok"], ["alice", "username_taken"], ["ALICE", "username_taken"], ["Jānis Ķ", "ok"]];
const pool = ["A", "B", "HOST"]; // only 3 spare accounts; reuse by leaving one case per user where it must succeed
const out = [];
// fresh accounts are not available beyond 3, so failures first on A, then successes on distinct users
const A = await login("A"), B = await login("B"), H0 = await login("HOST");
for (const [n, exp] of cases.slice(0, 4)) { const r = await A.rpc("join_session", { p_code: code, p_username: n }); out.push([JSON.stringify(n), exp, r.data?.ok ? "ok" : r.data?.error ?? r.error?.message]); }
let r = await A.rpc("join_session", { p_code: code, p_username: "Alice" }); out.push(["Alice (A)", "ok", r.data?.ok ? "ok" : r.data?.error]);
r = await B.rpc("join_session", { p_code: code, p_username: "alice" }); out.push(["alice (B)", "username_taken", r.data?.ok ? "ok" : r.data?.error]);
r = await H0.rpc("join_session", { p_code: code, p_username: "ALICE" }); out.push(["ALICE (HOST acct)", "username_taken", r.data?.ok ? "ok" : r.data?.error]);
r = await B.rpc("join_session", { p_code: code, p_username: " pad " }); out.push([" pad  (B)", "ok trimmed", r.data?.ok ? "ok" : r.data?.error]);
const p = await host.from("session_participants").select("username"); out.push(["stored names", "", JSON.stringify(p.data.map((x) => x.username))]);
for (const o of out) console.log(o.join("  |  "));
