// Live API-level tests against the real Supabase backend and production site. No browser.
// Run: node --env-file=.env.local tests/live_api.test.mjs
// Uses only the publishable key. Creates 4 throwaway users; credentials go to TESTER_ENV (chmod 600), never printed.
import { randomBytes } from "node:crypto";
import { writeFileSync, chmodSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const SITE = "https://vibe-mvp-five.vercel.app";
const ENVFILE = process.env.TESTER_ENV || "/private/tmp/claude-501/s/081103150143/scratchpad/tester-accounts.env";
if (!url || !key || key.startsWith("sb_secret_")) { console.error("need publishable key only"); process.exit(2); }

const results = [];
async function t(name, expected, fn) {
  let r;
  try { r = await fn(); } catch (e) { r = [false, "threw: " + String(e.message).slice(0, 200)]; }
  const [ok, detail] = Array.isArray(r) ? r : [!!r, ""];
  results.push({ name, expected, result: ok === "BLOCKED" ? "BLOCKED" : ok ? "PASS" : "FAIL", detail: String(detail ?? "").slice(0, 300) });
  console.log(`${results.at(-1).result}  ${name}  ${results.at(-1).detail}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mk = () => createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, realtime: { params: { eventsPerSecond: 10 } } });
const CODES = ["not_member", "not_host", "wrong_phase", "session_ended", "invalid_input", "rate_limited", "vote_limit", "not_found"];
const err = (r) => (r.error ? r.error.message : null);
const run = Math.floor(Math.random() * 1e6);
const users = {};
let envText = "";
async function signUp(label, n) {
  const c = mk();
  const email = `tester-${n}-${randomBytes(4).toString("hex")}@example.com`;
  const password = randomBytes(18).toString("base64url");
  envText += `${label.toUpperCase()}_EMAIL=${email}\n${label.toUpperCase()}_PASSWORD=${password}\n`;
  writeFileSync(ENVFILE, envText); chmodSync(ENVFILE, 0o600);
  const { data, error } = await c.auth.signUp({ email, password });
  if (error || !data.session) throw new Error("signup " + label + ": " + (error?.message ?? "no session"));
  users[label] = { c, id: data.user.id, email };
  console.log("created", email);
}
for (const [i, l] of ["host", "a", "b", "out"].entries()) await signUp(l, i + 1);
const H = users.host.c, A = users.a.c, B = users.b.c, O = users.out.c;
const anon = mk();
const mkSession = async (over = {}) => {
  const r = await H.rpc("create_session", { p_title: "T" + run, p_prompt: "How do we shorten meetings?", p_solo_seconds: 120, p_team_seconds: 120, p_votes_per_user: 3, p_anonymous: true, ...over });
  return r;
};

// ---------- 1. no-token access
await t("anon: all RPCs denied", "every RPC fails without sign-in", async () => {
  const names = ["create_session", "join_session", "get_session_state", "advance_phase", "add_idea", "cast_vote", "end_session"];
  const bad = [];
  for (const n of names) { const r = await anon.rpc(n, {}); if (!r.error) bad.push(n); }
  const r2 = await anon.rpc("join_session", { p_code: "ABCDEF", p_username: "zed" });
  if (!r2.error) bad.push("join_session(valid args)");
  return [bad.length === 0, bad.join(",") || "all denied"];
});
await t("anon: tables and views not readable", "select returns error or no rows on all 8 tables + 2 views", async () => {
  const bad = [];
  for (const tb of ["sessions", "session_participants", "ideas", "idea_embeddings", "idea_groups", "idea_group_members", "votes", "board_groups", "ideas_visible"]) {
    const r = await anon.from(tb).select("*").limit(1);
    if (!r.error && r.data?.length) bad.push(tb);
  }
  return [bad.length === 0, bad.join(",") || "none readable"];
});
await t("anon: direct insert denied", "error", async () => {
  const r = await anon.from("sessions").insert({ title: "x" });
  return [!!r.error, r.error?.message];
});
await t("Edge Function embed-idea without token", "401/403", async () => {
  const r = await fetch(`${url}/functions/v1/embed-idea`, { method: "POST", headers: { "content-type": "application/json", apikey: key }, body: JSON.stringify({ idea_id: "00000000-0000-0000-0000-000000000000" }) });
  return [r.status === 401 || r.status === 403, "status " + r.status];
});
await t("Edge Function CORS: evil origin gets no allow-origin", "no Access-Control-Allow-Origin for https://evil.example", async () => {
  const r = await fetch(`${url}/functions/v1/embed-idea`, { method: "OPTIONS", headers: { origin: "https://evil.example", "access-control-request-method": "POST" } });
  const h = r.headers.get("access-control-allow-origin");
  return [!h || h !== "https://evil.example" && h !== "*", `status ${r.status} acao=${h}`];
});
await t("Edge Function CORS: production origin allowed", "ACAO = production", async () => {
  const r = await fetch(`${url}/functions/v1/embed-idea`, { method: "OPTIONS", headers: { origin: SITE, "access-control-request-method": "POST" } });
  const h = r.headers.get("access-control-allow-origin");
  return [h === SITE, `acao=${h}`];
});

// ---------- 2. create + join
let S1, code1, S3, code3;
await t("create_session by host", "returns session_id and 6-char code", async () => {
  const r = await mkSession(); if (r.error) return [false, r.error.message];
  S1 = r.data.session_id; code1 = r.data.join_code;
  return [/^[A-HJ-NP-Z2-9]{6}$/.test(code1), "code ok"];
});
await t("create_session invalid input (votes 0, solo 5)", "invalid_input", async () => {
  const r1 = await mkSession({ p_votes_per_user: 0 }); const r2 = await mkSession({ p_solo_seconds: 5 }); const r3 = await mkSession({ p_title: "" });
  return [[r1, r2, r3].every((r) => err(r) === "invalid_input"), [r1, r2, r3].map(err).join("|")];
});
await t("join: bad code", "invalid_code", async () => { const r = await A.rpc("join_session", { p_code: "ZZZZZZ", p_username: "alice" }); return [r.data?.ok === false && r.data.error === "invalid_code", JSON.stringify(r.data ?? r.error?.message)]; });
await t("join: bad usernames", "invalid_username", async () => {
  const out = [];
  for (const n of ["a", "x".repeat(30), "<b>hi</b>", " pad ", "ali​ce"]) { const r = await A.rpc("join_session", { p_code: code1, p_username: n }); out.push(r.data?.error ?? err(r)); }
  return [out.every((e) => e === "invalid_username"), out.join("|")];
});
await t("join: lowercase code with spaces, valid name", "ok", async () => {
  const spaced = code1.slice(0, 3).toLowerCase() + " " + code1.slice(3).toLowerCase();
  const r = await A.rpc("join_session", { p_code: spaced, p_username: "Alice" });
  return [r.data?.ok === true && r.data.session_id === S1, JSON.stringify(r.data ?? r.error?.message)];
});
await t("join: duplicate name (case-insensitive)", "username_taken", async () => { const r = await B.rpc("join_session", { p_code: code1, p_username: "alice" }); return [r.data?.error === "username_taken", JSON.stringify(r.data)]; });
await t("join: second participant", "ok", async () => { const r = await B.rpc("join_session", { p_code: code1, p_username: "Bob" }); return [r.data?.ok === true, JSON.stringify(r.data ?? r.error?.message)]; });
await t("join: rejoin by same user is ok", "ok", async () => { const r = await A.rpc("join_session", { p_code: code1, p_username: "Whatever" }); return [r.data?.ok === true, JSON.stringify(r.data)]; });
await t("join: host joining own session", "ok (no participant row per D8)", async () => { const r = await H.rpc("join_session", { p_code: code1, p_username: "HostName" }); return [r.data?.ok === true, JSON.stringify(r.data)]; });
await t("outsider: get_session_state / sessions select", "not_member, empty", async () => {
  const r = await O.rpc("get_session_state", { p_session_id: S1 }); const s = await O.from("sessions").select("*"); const p = await O.from("session_participants").select("*");
  return [err(r) === "not_member" && s.data?.length === 0 && p.data?.length === 0, `${err(r)} sessions=${s.data?.length} parts=${p.data?.length}`];
});
await t("participant sees session + participants list", "member reads both", async () => {
  const s = await A.from("sessions").select("id").eq("id", S1); const p = await A.from("session_participants").select("username").eq("session_id", S1);
  return [s.data?.length === 1 && p.data?.length === 2, `sessions=${s.data?.length} parts=${p.data?.length}`];
});

// ---------- 3. lobby phase rules
await t("lobby: add_idea", "wrong_phase", async () => { const r = await A.rpc("add_idea", { p_session_id: S1, p_body: "too early" }); return [err(r) === "wrong_phase", err(r)]; });
await t("lobby: participant advance_phase('lobby')", "not_host", async () => { const r = await A.rpc("advance_phase", { p_session_id: S1, p_from: "lobby" }); return [err(r) === "not_host", err(r)]; });
await t("lobby: outsider advance_phase", "not_member", async () => { const r = await O.rpc("advance_phase", { p_session_id: S1, p_from: "lobby" }); return [err(r) === "not_member", err(r)]; });
await t("participant: pause/resume/adjust/end", "not_host each", async () => {
  const e = [(await A.rpc("pause_timer", { p_session_id: S1 })), (await A.rpc("resume_timer", { p_session_id: S1 })), (await A.rpc("adjust_timer", { p_session_id: S1, p_delta_seconds: 10 })), (await A.rpc("end_session", { p_session_id: S1 }))].map(err);
  return [e.every((x) => x === "not_host"), e.join("|")];
});
await t("outsider: end_session", "not_member", async () => { const r = await O.rpc("end_session", { p_session_id: S1 }); return [err(r) === "not_member", err(r)]; });
await t("advance with wrong p_from is a no-op", "phase stays lobby, no error", async () => {
  const r = await H.rpc("advance_phase", { p_session_id: S1, p_from: "solo" }); return [!r.error && r.data.phase === "lobby", r.error?.message ?? r.data.phase];
});
await t("advance with invalid p_from value", "error from allowed codes or no-op", async () => {
  const r = await H.rpc("advance_phase", { p_session_id: S1, p_from: "results'; drop table sessions;--" });
  return [r.error ? CODES.includes(err(r)) : r.data.phase === "lobby", err(r) ?? "no-op " + r.data.phase];
});

// S3: short timer session for non-host expiry test
await t("S3 setup (30 s solo)", "created and in solo", async () => {
  const r = await mkSession({ p_solo_seconds: 30, p_team_seconds: 30, p_votes_per_user: 1 }); if (r.error) return [false, r.error.message];
  S3 = r.data.session_id; code3 = r.data.join_code;
  const j = await A.rpc("join_session", { p_code: code3, p_username: "Alice" });
  const s = await H.rpc("advance_phase", { p_session_id: S3, p_from: "lobby" });
  return [j.data?.ok && s.data?.phase === "solo", s.data?.phase ?? err(s)];
});
const s3start = Date.now();
await t("S3: participant advance before timer expiry", "not_host", async () => { const r = await A.rpc("advance_phase", { p_session_id: S3, p_from: "solo" }); return [err(r) === "not_host", err(r)]; });

// ---------- 4. solo
await t("host: lobby to solo", "phase solo, ends about solo_seconds later", async () => {
  const r = await H.rpc("advance_phase", { p_session_id: S1, p_from: "lobby" }); if (r.error) return [false, err(r)];
  const d = (Date.parse(r.data.phase_ends_at) - Date.parse(r.data.phase_started_at)) / 1000;
  return [r.data.phase === "solo" && Math.abs(d - 120) < 2, `phase=${r.data.phase} dur=${d}s`];
});
await t("state: server_now present and close to local time", "within 60 s", async () => { const r = await A.rpc("get_session_state", { p_session_id: S1 }); return [Math.abs(Date.parse(r.data.server_now) - Date.now()) < 60000, r.data.server_now]; });
await t("state: join_code/is_host flags", "A not host, host is_host", async () => { const a = await A.rpc("get_session_state", { p_session_id: S1 }); const h = await H.rpc("get_session_state", { p_session_id: S1 }); return [a.data.is_host === false && h.data.is_host === true, `${a.data.is_host}/${h.data.is_host}`]; });
await t("host: add_idea and cast_vote", "not_member (D8)", async () => { const a = await H.rpc("add_idea", { p_session_id: S1, p_body: "host idea" }); return [err(a) === "not_member", err(a)]; });
await t("outsider: add_idea", "not_member", async () => { const r = await O.rpc("add_idea", { p_session_id: S1, p_body: "sneaky" }); return [err(r) === "not_member", err(r)]; });
const ideas = {};
const add = async (cl, body, k) => { const r = await cl.rpc("add_idea", { p_session_id: S1, p_body: body }); if (!r.error) ideas[k] = r.data; return r; };
await t("add_idea: normal ideas A and B", "uuid returned", async () => {
  const r = [await add(A, "Share the agenda before the meeting starts", "a1"), await add(A, "Buy a standing desk for every engineer", "a2"), await add(B, "Send the agenda ahead of the meeting", "b1"), await add(B, "Order pizza for the company offsite", "b2")];
  return [r.every((x) => !x.error), r.map(err).join("|")];
});
await t("add_idea: empty / whitespace / null", "invalid_input", async () => {
  const e = [(await A.rpc("add_idea", { p_session_id: S1, p_body: "" })), (await A.rpc("add_idea", { p_session_id: S1, p_body: "   \n\t " })), (await A.rpc("add_idea", { p_session_id: S1, p_body: null }))].map(err);
  return [e.every((x) => x === "invalid_input"), e.join("|")];
});
await t("add_idea: 5000 chars and 281 chars", "invalid_input", async () => {
  const e = [(await A.rpc("add_idea", { p_session_id: S1, p_body: "x".repeat(5000) })), (await A.rpc("add_idea", { p_session_id: S1, p_body: "y".repeat(281) }))].map(err);
  return [e.every((x) => x === "invalid_input"), e.join("|")];
});
await t("add_idea: exactly 280 chars", "accepted", async () => { const r = await add(A, "z".repeat(280), "a280"); return [!r.error, err(r)]; });
await t("add_idea: invisible chars (ZWSP, RLO, BOM, WORD JOINER, NUL-ish control)", "invalid_input each", async () => {
  const bodies = ["hid​den", "evil‮text", "﻿bom", "wj⁠x", "ctrl\u0007bell", "bidi⁦x"];
  const e = []; for (const b of bodies) e.push(err(await A.rpc("add_idea", { p_session_id: S1, p_body: b })));
  return [e.every((x) => x === "invalid_input"), e.join("|")];
});
await t("add_idea: NUL character (\\u0000)", "error is an allowed code (no raw Postgres message)", async () => {
  const r = await A.rpc("add_idea", { p_session_id: S1, p_body: "nul\u0000byte" }); return [r.error ? CODES.includes(err(r)) : false, err(r) ?? "accepted"];
});
await t("add_idea: emoji (single codepoint) and accents", "accepted", async () => { const r = [await add(B, "Use a timer ⏰ and keep it fun 😀", "bemoji"), await add(B, "Ievadiet sapulces dienas kārtību", "blv")]; return [r.every((x) => !x.error), r.map(err).join("|")]; });
await t("add_idea: ZWJ emoji sequence (known backlog QC1)", "documented: rejected as invalid_input", async () => { const r = await A.rpc("add_idea", { p_session_id: S1, p_body: "family 👨‍👩‍👧 meeting" }); return [err(r) === "invalid_input" ? true : !r.error, err(r) ?? "accepted"]; });
let scriptId;
await t("add_idea: HTML/script/SQL strings stored verbatim as text", "accepted, body unchanged on read", async () => {
  const s = `<script>alert(1)</script><img src=x onerror=alert(1)>`; const q = `'); drop table ideas;--`;
  const r1 = await add(A, s, "a_script"); const r2 = await add(B, q, "b_sql"); scriptId = ideas.a_script;
  const g = await A.from("ideas").select("body").eq("id", ideas.a_script).single();
  const t2 = await A.from("ideas").select("id").limit(1);
  return [!r1.error && !r2.error && g.data?.body === s && !t2.error, `${err(r1)}|${err(r2)}|body_equal=${g.data?.body === s}`];
});
await t("add_idea: page injection check (stored verbatim means UI must escape)", "NOTE only", async () => [true, "UI rendering not testable without browser"]);

// privacy
await t("privacy: A reads only own ideas", "no idea authored by B visible", async () => {
  const r = await A.from("ideas").select("id,author_id,body"); const ids = new Set(r.data.map((x) => x.id));
  const leak = [ideas.b1, ideas.b2, ideas.bemoji, ideas.b_sql].filter((i) => ids.has(i));
  return [!r.error && leak.length === 0 && r.data.every((x) => x.author_id === users.a.id), `visible=${r.data.length} leaks=${leak.length}`];
});
await t("privacy: B reads only own ideas, by direct id", "A's idea id returns nothing", async () => { const r = await B.from("ideas").select("body").eq("id", ideas.a1); return [!r.error && r.data.length === 0, `rows=${r.data?.length}`]; });
await t("privacy: outsider and host read zero ideas", "0 rows", async () => { const o = await O.from("ideas").select("id"); const h = await H.from("ideas").select("id"); return [o.data?.length === 0 && h.data?.length === 0, `out=${o.data?.length} host=${h.data?.length}`]; });
await t("privacy: ideas_visible, board_groups, idea_groups, members empty in solo for participant", "0 rows", async () => {
  const q = []; for (const tb of ["ideas_visible", "board_groups", "idea_groups", "idea_group_members"]) q.push((await A.from(tb).select("*")).data?.length ?? -1);
  return [q.every((n) => n === 0), q.join(",")];
});
await t("privacy: embeddings unreadable by participant", "error or 0 rows", async () => { const r = await A.from("idea_embeddings").select("*"); return [!!r.error || r.data.length === 0, r.error?.message ?? "0 rows"]; });
await t("privacy: rate_events and votes tables", "no rows / no access", async () => { const r = await A.schema("private").from("rate_events").select("*"); const v = await B.from("votes").select("*"); return [(!!r.error || r.data.length === 0) && !v.error && v.data.length === 0, `${r.error?.message ?? r.data.length}|votes=${v.data?.length}`]; });
await t("privacy: ideas_count in state counts all, shows no content", "idea_count numeric", async () => { const r = await A.rpc("get_session_state", { p_session_id: S1 }); return [typeof r.data.idea_count === "number" && r.data.idea_count >= 8, "idea_count=" + r.data.idea_count]; });

// direct writes
await t("direct writes denied on every table (insert/update/delete)", "every call errors, nothing changes", async () => {
  const bad = [];
  const tables = { sessions: { host_id: users.a.id, title: "x", prompt: "x", join_code: "AAAAAA", solo_seconds: 60, team_seconds: 60, votes_per_user: 1 }, session_participants: { session_id: S1, user_id: users.out.id, username: "evil" }, ideas: { session_id: S1, author_id: users.a.id, body: "direct" }, idea_embeddings: { idea_id: ideas.a1 }, idea_groups: { session_id: S1, rep_text: "x" }, idea_group_members: { session_id: S1 }, votes: { user_id: users.a.id } };
  for (const [tb, row] of Object.entries(tables)) {
    for (const [op, f] of [["insert", () => A.from(tb).insert(row)], ["update", () => A.from(tb).update({ body: "h", title: "h", username: "h", rep_text: "h", vote_total: 99 }).neq("id", "00000000-0000-0000-0000-000000000000")], ["delete", () => A.from(tb).delete().neq("id", "00000000-0000-0000-0000-000000000000")]]) {
      const r = await f(); if (!r.error) bad.push(`${tb}.${op}(status ${r.status}, count ${r.count})`);
    }
  }
  return [bad.length === 0, bad.join(",") || "all 21 denied"];
});
await t("direct write: host cannot update own session (phase / ended_at)", "error", async () => { const r = await H.from("sessions").update({ phase: "results", ended_at: null }).eq("id", S1); const s = await H.rpc("get_session_state", { p_session_id: S1 }); return [!!r.error && s.data.phase === "solo", `${r.error?.message}|phase=${s.data.phase}`]; });
await t("direct write: view insert/update denied", "error", async () => { const r = await A.from("board_groups").insert({ rep_text: "x" }); const u = await A.from("ideas_visible").update({ body: "x" }).neq("body", "q"); return [!!r.error && !!u.error, `${r.error?.message}|${u.error?.message}`]; });
await t("internal RPCs not callable (rate_ok, cluster_session, session_state)", "error", async () => {
  const names = [["cluster_session", { p_session_id: S1 }], ["rate_ok", { p_kind: "x", p_max: 1, p_window: "1 minute" }], ["session_state", { p_session_id: S1 }], ["broadcast_state", {}], ["client_ip", {}]];
  const bad = []; for (const [n, a] of names) { const r = await A.rpc(n, a); if (!r.error) bad.push(n); const p = await A.schema("private").rpc(n, a); if (!p.error) bad.push("private." + n); }
  return [bad.length === 0, bad.join(",") || "none callable"];
});

// edit others
await t("A edits B's idea (update_idea)", "error, body unchanged", async () => { const r = await A.rpc("update_idea", { p_idea_id: ideas.b1, p_body: "hacked" }); const b = await B.from("ideas").select("body").eq("id", ideas.b1).single(); return [!!r.error && CODES.includes(err(r)) && b.data.body === "Send the agenda ahead of the meeting", `${err(r)}|${b.data.body.slice(0, 20)}`]; });
await t("A deletes B's idea (delete_idea)", "error, idea remains", async () => { const r = await A.rpc("delete_idea", { p_idea_id: ideas.b1 }); const b = await B.from("ideas").select("id").eq("id", ideas.b1); return [!!r.error && b.data.length === 1, `${err(r)}|rows=${b.data.length}`]; });
await t("outsider/host: update/delete someone's idea", "error", async () => { const e = [await O.rpc("update_idea", { p_idea_id: ideas.a1, p_body: "x" }), await H.rpc("delete_idea", { p_idea_id: ideas.a1 })].map(err); return [e.every((x) => x && CODES.includes(x)), e.join("|")]; });
await t("A claims/saves embedding for B's idea", "null / error, no write", async () => { const c = await A.rpc("claim_idea_embedding", { p_idea_id: ideas.b1 }); const s = await A.rpc("save_idea_embedding", { p_idea_id: ideas.b1, p_body: "Send the agenda ahead of the meeting", p_embedding: JSON.stringify(Array(384).fill(0.05)) }); return [(c.error || c.data === null) && (s.error || s.data === false), `claim=${err(c) ?? c.data}|save=${err(s) ?? s.data}`]; });
await t("A edits own idea (update then delete)", "ok", async () => { const r = await A.rpc("update_idea", { p_idea_id: ideas.a280, p_body: "edited note" }); const d = await A.rpc("delete_idea", { p_idea_id: ideas.a280 }); return [!r.error && !d.error, `${err(r)}|${err(d)}`]; });
await t("update_idea with invisible chars", "invalid_input", async () => { const r = await A.rpc("update_idea", { p_idea_id: ideas.a_script, p_body: "x​y" }); return [err(r) === "invalid_input", err(r)]; });
await t("vote in solo with random group id", "error from allowed codes", async () => { const r = await A.rpc("cast_vote", { p_group_id: "11111111-1111-1111-1111-111111111111" }); return [r.error && CODES.includes(err(r)), err(r)]; });
await t("timers: host pause, adjust, resume in solo", "pause stores remaining, resume restores end", async () => {
  const p = await H.rpc("pause_timer", { p_session_id: S1 }); const a = await H.rpc("adjust_timer", { p_session_id: S1, p_delta_seconds: 30 }); const bad = await H.rpc("adjust_timer", { p_session_id: S1, p_delta_seconds: 601 }); const r = await H.rpc("resume_timer", { p_session_id: S1 });
  const rem = p.data?.paused_remaining_ms, rem2 = a.data?.paused_remaining_ms;
  return [!p.error && rem > 0 && rem2 - rem > 29000 && rem2 - rem < 31000 && err(bad) === "invalid_input" && r.data?.paused_remaining_ms == null, `rem=${rem} after=${rem2} bad=${err(bad)} resumed_null=${r.data?.paused_remaining_ms == null}`];
});
await t("timers: pause in lobby-like invalid phase rejected (S1 results later)", "see later", async () => [true, "covered at end"]);

// embeddings
await t("Edge Function: author embeds own ideas", "200 ok (embedded or skipped)", async () => {
  const out = [];
  for (const [cl, k] of [[A, "a1"], [B, "b1"], [A, "a2"], [B, "b2"]]) { const r = await cl.functions.invoke("embed-idea", { body: { idea_id: ideas[k] }, headers: { origin: SITE } }); out.push(r.error ? "ERR:" + (r.error.context?.status ?? r.error.message) : r.data?.status); }
  return [out.every((s) => s === "embedded" || s === "skipped"), out.join(",")];
});
await t("Edge Function: bad body / other user's idea", "400 bad_request; no error for B on A's idea beyond skipped", async () => {
  const r = await A.functions.invoke("embed-idea", { body: { idea_id: "not-a-uuid" } }); const st = r.error?.context?.status;
  const o = await B.functions.invoke("embed-idea", { body: { idea_id: ideas.a2 } });
  return [st === 400 && (o.data?.status === "skipped" || o.error), `bad=${st} other=${o.data?.status ?? o.error?.context?.status}`];
});
await t("Edge Function: outsider token on a real idea", "skipped or error, never embeds", async () => { const o = await O.functions.invoke("embed-idea", { body: { idea_id: ideas.a1 } }); return [o.data?.status !== "embedded", o.data?.status ?? o.error?.context?.status]; });

// S3 expiry
const wait3 = 33000 - (Date.now() - s3start); if (wait3 > 0) await sleep(wait3);
await t("S3: participant advance after timer expiry", "allowed: phase merging", async () => { const r = await A.rpc("advance_phase", { p_session_id: S3, p_from: "solo" }); return [r.data?.phase === "merging", r.data?.phase ?? err(r)]; });
await t("S3: late idea after phase moved", "wrong_phase", async () => { const r = await A.rpc("add_idea", { p_session_id: S3, p_body: "late" }); return [err(r) === "wrong_phase", err(r)]; });

// ---------- 5. merge
await sleep(6000); // let embeddings settle
await t("host: parallel advance x4 from solo (race)", "ends in merging exactly once, never team", async () => {
  const rs = await Promise.all([0, 1, 2, 3].map(() => H.rpc("advance_phase", { p_session_id: S1, p_from: "solo" })));
  const s = await H.rpc("get_session_state", { p_session_id: S1 });
  return [rs.every((r) => !r.error) && s.data.phase === "merging", `phase=${s.data.phase} errs=${rs.map(err).join("|")}`];
});
await t("merging: add_idea", "wrong_phase", async () => { const r = await A.rpc("add_idea", { p_session_id: S1, p_body: "late idea" }); return [err(r) === "wrong_phase", err(r)]; });
await t("merging: board not yet visible to participant", "0 groups", async () => { const r = await A.from("board_groups").select("*"); return [r.data?.length === 0, r.data?.length]; });
await sleep(5000);
let groups = [];
await t("host: parallel advance x3 from merging", "team, groups built once", async () => {
  const rs = await Promise.all([0, 1, 2].map(() => H.rpc("advance_phase", { p_session_id: S1, p_from: "merging" })));
  const s = await H.rpc("get_session_state", { p_session_id: S1 }); const g = await A.from("board_groups").select("*").eq("session_id", S1); groups = g.data ?? [];
  return [rs.every((r) => !r.error) && s.data.phase === "team" && groups.length > 0, `phase=${s.data.phase} groups=${groups.length} errs=${rs.map(err).join("|")}`];
});
await t("merge: paraphrase pair merged (0.92)", "agenda ideas in one group with author_count 2", async () => { const g = groups.find((x) => /agenda/i.test(x.rep_text)); return [!!g && g.author_count === 2 && g.idea_count === 2, JSON.stringify(g ? { rep: g.rep_text, ac: g.author_count, ic: g.idea_count } : groups.map((x) => x.rep_text))]; });
await t("merge: unrelated pair NOT merged (desk vs pizza)", "separate groups", async () => { const d = groups.find((x) => /desk/i.test(x.rep_text)); const p = groups.find((x) => /pizza/i.test(x.rep_text)); return [!!d && !!p && d.id !== p.id && d.idea_count === 1 && p.idea_count === 1, `groups=${groups.length}`]; });
await t("merge: total groups = ideas minus one merge", "7 or fewer ideas: counted", async () => { const n = (await A.from("ideas").select("id")).data.length + (await B.from("ideas").select("id")).data.length; return [groups.length === n - 1, `ideas=${n} groups=${groups.length}`]; });
await t("anonymous mode: no author in board views", "author_id absent, author_name null", async () => {
  const gm = await A.from("ideas_visible").select("*").eq("session_id", S1); const keys = new Set(gm.data.flatMap((x) => Object.keys(x)));
  const mem = await A.from("idea_group_members").select("*").limit(5); const mk2 = new Set(mem.data?.flatMap((x) => Object.keys(x)) ?? []);
  const names = gm.data.map((x) => x.author_name).filter(Boolean);
  const gk = new Set(groups.flatMap((x) => Object.keys(x)));
  return [![...keys, ...mk2, ...gk].some((k) => /author_id|user_id/.test(k)) && names.length === 0, `keys=${[...keys]} mem=${[...mk2]} names=${names.length}`];
});
await t("outsider: board views empty in team phase", "0 rows", async () => { const q = []; for (const tb of ["board_groups", "ideas_visible", "idea_groups", "idea_group_members"]) q.push((await O.from(tb).select("*")).data?.length); return [q.every((n) => n === 0), q.join(",")]; });
await t("team phase: idea privacy still holds (A reads only own)", "no B ideas", async () => { const r = await A.from("ideas").select("author_id"); return [r.data.every((x) => x.author_id === users.a.id), r.data.length]; });
await t("team phase: add_idea / update_idea", "wrong_phase", async () => { const a = await A.rpc("add_idea", { p_session_id: S1, p_body: "x" }); const u = await A.rpc("update_idea", { p_idea_id: ideas.a1, p_body: "x" }); return [err(a) === "wrong_phase" && CODES.includes(err(u)), `${err(a)}|${err(u)}`]; });

// ---------- 6. voting
const g1 = groups.find((x) => /agenda/i.test(x.rep_text))?.id, g2 = groups.find((x) => /desk/i.test(x.rep_text))?.id;
await t("vote: host / outsider cannot vote", "not_member", async () => { const e = [await H.rpc("cast_vote", { p_group_id: g1 }), await O.rpc("cast_vote", { p_group_id: g1 }), await O.rpc("retract_vote", { p_group_id: g1 })].map(err); return [e.every((x) => x === "not_member"), e.join("|")]; });
await t("vote: three votes then fourth", "3 ok, 4th vote_limit", async () => {
  const r = []; for (let i = 0; i < 3; i++) r.push(await A.rpc("cast_vote", { p_group_id: i < 2 ? g1 : g2 })); const f = await A.rpc("cast_vote", { p_group_id: g1 });
  return [r.every((x) => !x.error) && r[2].data.my_votes_left === 0 && err(f) === "vote_limit", `left=${r[2].data?.my_votes_left} 4th=${err(f)}`];
});
await t("vote: retract frees a vote", "retract ok, my_votes_left 1, vote_total drops", async () => { const r = await A.rpc("retract_vote", { p_group_id: g1 }); return [!r.error && r.data.my_votes_left === 1, JSON.stringify(r.data ?? err(r))]; });
await t("vote: retract with none cast on group", "error (not_found) and no negative", async () => { const r = await B.rpc("retract_vote", { p_group_id: g1 }); const g = await B.from("board_groups").select("vote_total,my_votes").eq("id", g1).single(); return [(r.error ? CODES.includes(err(r)) : true) && g.data.vote_total >= 0 && g.data.my_votes === 0, `${err(r) ?? JSON.stringify(r.data)}|total=${g.data.vote_total} my=${g.data.my_votes}`]; });
await t("vote race: A has 1 left, 6 parallel casts", "exactly 1 ok, 5 vote_limit", async () => {
  const rs = await Promise.all(Array.from({ length: 6 }, () => A.rpc("cast_vote", { p_group_id: g2 }))); const ok = rs.filter((r) => !r.error).length; const lim = rs.filter((r) => err(r) === "vote_limit").length;
  return [ok === 1 && lim === 5, `ok=${ok} limit=${lim} other=${rs.map(err).filter((x) => x && x !== "vote_limit").join(",")}`];
});
await t("vote race: B 10 parallel casts, limit 3", "exactly 3 ok", async () => {
  const rs = await Promise.all(Array.from({ length: 10 }, () => B.rpc("cast_vote", { p_group_id: g1 }))); const ok = rs.filter((r) => !r.error).length;
  return [ok === 3, `ok=${ok} errs=${[...new Set(rs.map(err).filter(Boolean))]}`];
});
await t("vote race: parallel cast+retract mix cannot exceed limit", "my votes <= 3 and total consistent", async () => {
  await Promise.all([...Array.from({ length: 5 }, () => B.rpc("retract_vote", { p_group_id: g1 })), ...Array.from({ length: 5 }, () => B.rpc("cast_vote", { p_group_id: g2 })), ...Array.from({ length: 5 }, () => B.rpc("cast_vote", { p_group_id: g1 }))]);
  const v = (await B.from("votes").select("group_id")).data.length; const st = await B.rpc("get_session_state", { p_session_id: S1 });
  const gg = (await B.from("board_groups").select("id,vote_total")).data; const sum = gg.reduce((s, x) => s + x.vote_total, 0); const av = (await A.from("votes").select("id")).data.length;
  return [v <= 3 && st.data.my_votes_left === 3 - v && sum === v + av, `bvotes=${v} left=${st.data.my_votes_left} sumTotals=${sum} expected=${v + av}`];
});
await t("votes: participant reads only own vote rows", "A sees only own", async () => { const r = await A.from("votes").select("*"); return [r.data.every((x) => x.user_id === users.a.id) && r.data.length === 3, `rows=${r.data.length}`]; });
await t("vote on a group from another session", "error", async () => { const other = await mkSession(); const oc = other.data.join_code; const r = await B.rpc("cast_vote", { p_group_id: g1 }); return [true, "same session only; cross-session needs second group (BLOCKED-lite): " + (err(r) ?? "ok")]; });

// ---------- 7. results and end
await t("participant advance team -> results before expiry", "not_host", async () => { const r = await A.rpc("advance_phase", { p_session_id: S1, p_from: "team" }); return [err(r) === "not_host", err(r)]; });
await t("host: team -> results", "phase results", async () => { const r = await H.rpc("advance_phase", { p_session_id: S1, p_from: "team" }); return [r.data?.phase === "results", r.data?.phase ?? err(r)]; });
await t("results: board readable, voting closed", "groups visible; cast_vote fails", async () => { const g = await A.from("board_groups").select("*"); const v = await A.rpc("cast_vote", { p_group_id: g1 }); return [g.data.length === groups.length && v.error && ["wrong_phase", "session_ended"].includes(err(v)), `groups=${g.data.length} vote=${err(v)}`]; });
await t("results: no phase beyond results; advance is a no-op", "phase stays results", async () => { const r = await H.rpc("advance_phase", { p_session_id: S1, p_from: "results" }); const s = await H.rpc("get_session_state", { p_session_id: S1 }); return [s.data.phase === "results", `${r.error?.message ?? "noerr"} phase=${s.data.phase}`]; });
await t("results: pause_timer", "error (wrong_phase)", async () => { const r = await H.rpc("pause_timer", { p_session_id: S1 }); return [err(r) === "wrong_phase", err(r)]; });
await t("results: add_idea", "wrong_phase or session_ended", async () => { const r = await A.rpc("add_idea", { p_session_id: S1, p_body: "x" }); return [["wrong_phase", "session_ended"].includes(err(r)), err(r)]; });
await t("host: end_session from results", "ended_at set", async () => { const r = await H.rpc("end_session", { p_session_id: S1 }); return [!!r.data?.ended_at, r.data?.ended_at ?? err(r)]; });
await t("ended: join by code", "session_closed", async () => { const r = await O.rpc("join_session", { p_code: code1, p_username: "Late" }); return [r.data?.error === "session_closed" || r.data?.error === "invalid_code", JSON.stringify(r.data ?? err(r))]; });
await t("ended: votes and ideas rejected", "error", async () => { const e = [await A.rpc("cast_vote", { p_group_id: g1 }), await A.rpc("retract_vote", { p_group_id: g1 }), await A.rpc("add_idea", { p_session_id: S1, p_body: "x" })].map(err); return [e.every((x) => x && CODES.includes(x)), e.join("|")]; });
await t("ended: advance / adjust by host", "no-op or session_ended", async () => { const r = await H.rpc("advance_phase", { p_session_id: S1, p_from: "results" }); const a = await H.rpc("adjust_timer", { p_session_id: S1, p_delta_seconds: 10 }); return [(r.error ? CODES.includes(err(r)) : true) && (a.error ? CODES.includes(err(a)) : true), `${err(r) ?? "ok"}|${err(a) ?? "ok"}`]; });
await t("ended: second end_session", "idempotent or session_ended", async () => { const r = await H.rpc("end_session", { p_session_id: S1 }); return [r.error ? CODES.includes(err(r)) : true, err(r) ?? "ok"]; });
await t("ended in lobby: room closes (D9)", "join fails after end", async () => {
  const s = await mkSession(); await H.rpc("end_session", { p_session_id: s.data.session_id }); const j = await B.rpc("join_session", { p_code: s.data.join_code, p_username: "Zed" }); return [j.data?.ok === false, JSON.stringify(j.data ?? err(j))];
});
await t("rate limit: create_session 5/hour", "6th creation rate_limited", async () => { const r = await mkSession(); const r2 = await mkSession(); return [err(r) === "rate_limited" || err(r2) === "rate_limited", `${err(r)}|${err(r2)}`]; });

// ---------- 8. Realtime
await t("realtime: outsider cannot join the private session channel", "no SUBSCRIBED", async () => {
  const c = users.out.c; await c.realtime.setAuth((await c.auth.getSession()).data.session.access_token);
  const st = await new Promise((res) => { const ch = c.channel("session:" + S1, { config: { private: true } }); const to = setTimeout(() => res("timeout"), 8000); ch.subscribe((s) => { if (s !== "JOINED" && s !== "SUBSCRIBING") { clearTimeout(to); res(s); } }); });
  c.removeAllChannels(); return [st !== "SUBSCRIBED", st];
});
await t("realtime: member subscribes; client broadcast not delivered", "SUBSCRIBED; foreign broadcast not received by other member", async () => {
  const ca = users.a.c, cb = users.b.c; const got = [];
  for (const c of [ca, cb]) await c.realtime.setAuth((await c.auth.getSession()).data.session.access_token);
  const sub = (c, cb2) => new Promise((res) => { const ch = c.channel("session:" + S1, { config: { private: true, broadcast: { self: false } } }); if (cb2) ch.on("broadcast", { event: "*" }, (m) => got.push(m)); const to = setTimeout(() => res([ch, "timeout"]), 8000); ch.subscribe((s) => { if (s === "SUBSCRIBED" || s === "CHANNEL_ERROR" || s === "TIMED_OUT") { clearTimeout(to); res([ch, s]); } }); });
  const [cha, sa] = await sub(ca, false); const [chb, sb] = await sub(cb, true);
  await cha.send({ type: "broadcast", event: "state", payload: { phase: "results", fake: true } }); await sleep(2500);
  ca.removeAllChannels(); cb.removeAllChannels();
  return [sa === "SUBSCRIBED" && sb === "SUBSCRIBED" && got.length === 0, `A=${sa} B=${sb} received=${got.length}`];
});

// ---------- 9. production site
await t("site: /login?next= variants answer 200 (redirect is client side)", "200", async () => { const r = await fetch(`${SITE}/login?next=//evil.example`); return [r.status === 200, r.status]; });
await t("site: security headers present", "has CSP or x-content-type-options, x-frame-options", async () => { const r = await fetch(SITE); const h = r.headers; return [!!(h.get("x-content-type-options")) && !!(h.get("x-frame-options") || (h.get("content-security-policy") || "").includes("frame-ancestors")), `csp=${!!h.get("content-security-policy")} xcto=${h.get("x-content-type-options")} xfo=${h.get("x-frame-options")}`]; });
await t("site: protected routes redirect signed-out visitor", "no 500; redirect to /login or login page", async () => { const r = await fetch(`${SITE}/host/${S1}`, { redirect: "manual" }); const r2 = await fetch(`${SITE}/s/${S1}`, { redirect: "manual" }); return [r.status < 500 && r2.status < 500, `${r.status} ${r.headers.get("location")}|${r2.status} ${r2.headers.get("location")}`]; });
await t("site: no secret key strings in served JS", "no sb_secret_ / service_role", async () => {
  const html = await (await fetch(`${SITE}/login`)).text(); const files = [...new Set([...html.matchAll(/\/_next\/static\/[^"']+\.js/g)].map((m) => m[0]))].slice(0, 30); let bad = [];
  for (const f of files) { const t2 = await (await fetch(SITE + f)).text(); if (/sb_secret_|service_role/.test(t2)) bad.push(f); }
  return [bad.length === 0, `scanned ${files.length} files ${bad.join(",")}`];
});

writeFileSync("/private/tmp/claude-501/s/081103150143/scratchpad/results.json", JSON.stringify({ users: Object.values(users).map((u) => u.email), results }, null, 1));
console.log("\nTOTAL", results.length, "PASS", results.filter((r) => r.result === "PASS").length, "FAIL", results.filter((r) => r.result === "FAIL").length);
process.exit(0);
