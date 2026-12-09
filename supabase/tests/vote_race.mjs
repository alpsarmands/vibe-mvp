// vote_race.mjs: live checks that only a real client can make: parallel requests, JWTs, Realtime.
// Run from the project folder, AFTER the three migrations are applied:
//   node --env-file=.env.local supabase/tests/vote_race.mjs            (database checks)
//   node --env-file=.env.local supabase/tests/vote_race.mjs --embed    (also the embed-idea Edge Function)
// It prints PASS or FAIL per check and exits with code 1 if any check failed (2 if it could not start).
//
// What it uses: only NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, the same two
// values the app uses in the browser. No secret key, no database password. Neither value is printed.
// What it leaves behind: 3 test users (vote-race-<random>@example.com, random passwords that live only in
// this process) and one finished session. Delete the users in the dashboard, Authentication > Users;
// the session and everything in it goes with them (on delete cascade).

import { randomBytes, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const withEmbed = process.argv.includes("--embed");
const origin = process.env.VOTE_RACE_ORIGIN || "https://vibe-mvp-five.vercel.app";

if (!url || !key) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.");
  console.error("Run it like this: node --env-file=.env.local supabase/tests/vote_race.mjs");
  process.exit(2);
}
if (key.startsWith("sb_secret_") || key.includes("service_role")) {
  console.error("Refusing to run: this looks like a secret key. Only the publishable key may be used.");
  process.exit(2);
}

let failures = 0;
function check(name, cond, detail = "") {
  if (cond) {
    console.log(`PASS  ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL  ${name}${detail ? `  [${detail}]` : ""}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const msg = (error) => (error ? error.message : null);

function newClient() {
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

async function signUp(client, label) {
  const email = `vote-race-${randomBytes(6).toString("hex")}@example.com`;
  const password = randomBytes(18).toString("base64url");   // never printed, never written
  const { data, error } = await client.auth.signUp({ email, password });
  if (error || !data.session) {
    throw new Error(
      `sign-up of ${label} failed: ${error ? error.message : "no session returned (is Confirm email still ON?)"}`,
    );
  }
  return data.user.id;
}

// Fire n calls at once. Returns { ok: [data], errs: { message: count } }.
async function parallel(n, make) {
  const results = await Promise.all(Array.from({ length: n }, (_, i) => make(i)));
  const ok = [];
  const errs = {};
  for (const r of results) {
    if (r.error) {
      errs[r.error.message] = (errs[r.error.message] || 0) + 1;
    } else {
      ok.push(r.data);
    }
  }
  return { ok, errs };
}

// Subscribe to the private channel of a session and collect what happens.
async function listen(client, sessionId, { waitMs, stopOnSubscribed }) {
  await client.realtime.setAuth();
  const channel = client.channel(`session:${sessionId}`, { config: { private: true } });
  const statuses = [];
  const events = [];
  for (const name of ["state", "idea_count", "participants", "votes"]) {
    channel.on("broadcast", { event: name }, (m) => events.push({ name, payload: m.payload }));
  }
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, waitMs);
    channel.subscribe((status) => {
      statuses.push(status);
      if (status === "SUBSCRIBED" && stopOnSubscribed) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  return { channel, statuses, events };
}

async function waitFor(predicate, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (predicate()) return true;
    await sleep(100);
  }
  return predicate();
}

const AUTHOR_KEYS = /author|user_id|host_id|email/i;

async function main() {
  const H = newClient();   // host
  const V = newClient();   // voter, a participant
  const X = newClient();   // outsider
  const N = newClient();   // never signs in: role anon

  await signUp(H, "host");
  await signUp(V, "voter");
  await signUp(X, "outsider");

  // ---- create and join -----------------------------------------------------------------------------
  const created = await H.rpc("create_session", {
    p_title: "Vote race",
    p_prompt: "Race test",
    p_solo_seconds: 60,
    p_team_seconds: 60,
    p_votes_per_user: 3,
    p_anonymous: true,
  });
  check("host creates a session", !created.error && !!created.data?.session_id, msg(created.error));
  if (created.error) throw new Error("cannot continue without a session");
  const sid = created.data.session_id;
  const code = created.data.join_code;
  check("join code has 6 characters of the allowed alphabet", /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/.test(code));

  const joined = await V.rpc("join_session", { p_code: code.toLowerCase(), p_username: "Voter" });
  check("voter joins with the code in lower case", joined.data?.ok === true && joined.data?.session_id === sid, JSON.stringify(joined.data));

  // ---- outsider ------------------------------------------------------------------------------------
  const xState = await X.rpc("get_session_state", { p_session_id: sid });
  check("outsider: get_session_state is not_member", msg(xState.error) === "not_member", msg(xState.error));
  const xVote = await X.rpc("cast_vote", { p_group_id: randomUUID() });
  check("outsider: cast_vote on an unknown group is not_found (nothing is revealed)", msg(xVote.error) === "not_found", msg(xVote.error));
  const xSessions = await X.from("sessions").select("id");
  check("outsider: reads no sessions", !xSessions.error && xSessions.data.length === 0, msg(xSessions.error));

  // ---- private Realtime channel --------------------------------------------------------------------
  const vL = await listen(V, sid, { waitMs: 10000, stopOnSubscribed: true });
  check("member: subscribe to the private channel reaches SUBSCRIBED", vL.statuses.includes("SUBSCRIBED"), vL.statuses.join(","));
  const xL = await listen(X, sid, { waitMs: 6000, stopOnSubscribed: true });
  check("outsider: subscribe to the private channel never reaches SUBSCRIBED", !xL.statuses.includes("SUBSCRIBED"), xL.statuses.join(","));

  // ---- phases, and what the channel carries --------------------------------------------------------
  const toSolo = await H.rpc("advance_phase", { p_session_id: sid, p_from: "lobby" });
  check("host: lobby to solo", toSolo.data?.phase === "solo", msg(toSolo.error));
  const gotState = await waitFor(() => vL.events.some((e) => e.name === "state" && e.payload?.phase === "solo"), 8000);
  check("member receives the state broadcast of the phase change", gotState, `events: ${vL.events.map((e) => e.name).join(",")}`);
  check("outsider receives no broadcast", xL.events.length === 0, `got ${xL.events.length}`);
  const sPayload = vL.events.find((e) => e.name === "state")?.payload ?? {};
  check("state broadcast carries no author or user id", !Object.keys(sPayload).some((k) => AUTHOR_KEYS.test(k)), Object.keys(sPayload).join(","));

  const bodies = ["Solar roof tiles", "Free bus tickets", "Night market on Fridays", "Library with a cafe"];
  for (const b of bodies) {
    const r = await V.rpc("add_idea", { p_session_id: sid, p_body: b });
    if (r.error) check(`voter adds "${b}"`, false, msg(r.error));
  }
  const gotCount = await waitFor(() => vL.events.some((e) => e.name === "idea_count" && e.payload?.count === 4), 8000);
  check("member receives the idea_count broadcast (4)", gotCount, `events: ${vL.events.map((e) => e.name).join(",")}`);

  const mine = await V.from("ideas").select("id, author_id");
  check("voter reads exactly her own 4 ideas", !mine.error && mine.data.length === 4, msg(mine.error));
  const hostIdeas = await H.from("ideas").select("id");
  check("host reads no raw ideas", !hostIdeas.error && hostIdeas.data.length === 0, msg(hostIdeas.error));
  const earlyBoard = await V.from("board_groups").select("id");
  check("voter sees no groups in solo", !earlyBoard.error && earlyBoard.data.length === 0, msg(earlyBoard.error));

  if (withEmbed) await embedChecks(V, N, sid, mine.data ?? []);

  const toMerging = await H.rpc("advance_phase", { p_session_id: sid, p_from: "solo" });
  check("host: solo to merging", toMerging.data?.phase === "merging", msg(toMerging.error));
  const toTeam = await H.rpc("advance_phase", { p_session_id: sid, p_from: "merging" });
  check("host: merging to team", toTeam.data?.phase === "team", msg(toTeam.error));

  const board = await V.from("board_groups").select("id, vote_total, my_votes").order("id");
  check("voter sees the groups in team", !board.error && board.data.length >= 1, msg(board.error));
  const groups = board.data ?? [];
  if (groups.length < 2) throw new Error("need at least 2 groups for the race");
  const g0 = groups[0].id;

  // ---- the races -----------------------------------------------------------------------------------
  const vote1 = await parallel(20, () => V.rpc("cast_vote", { p_group_id: g0 }));
  check("20 parallel cast_vote on one group: exactly 3 succeed", vote1.ok.length === 3, JSON.stringify({ ok: vote1.ok.length, errs: vote1.errs }));
  check("20 parallel cast_vote: all the others are vote_limit", vote1.errs.vote_limit === 17 && Object.keys(vote1.errs).length === 1, JSON.stringify(vote1.errs));
  const after1 = await V.from("board_groups").select("id, vote_total, my_votes").eq("id", g0).single();
  check("vote_total of the group is exactly 3", after1.data?.vote_total === 3 && after1.data?.my_votes === 3, JSON.stringify(after1.data));
  const rows1 = await V.from("votes").select("id");
  check("exactly 3 vote rows exist", !rows1.error && rows1.data.length === 3, msg(rows1.error));
  const left1 = await V.rpc("get_session_state", { p_session_id: sid });
  check("my_votes_left is 0", left1.data?.my_votes_left === 0, JSON.stringify(left1.data?.my_votes_left));

  const retract = await parallel(20, () => V.rpc("retract_vote", { p_group_id: g0 }));
  check("20 parallel retract_vote: exactly 3 succeed", retract.ok.length === 3, JSON.stringify({ ok: retract.ok.length, errs: retract.errs }));
  check("20 parallel retract_vote: all the others are not_found", retract.errs.not_found === 17 && Object.keys(retract.errs).length === 1, JSON.stringify(retract.errs));
  const after2 = await V.from("board_groups").select("vote_total").eq("id", g0).single();
  check("vote_total is back to 0, never negative", after2.data?.vote_total === 0, JSON.stringify(after2.data));

  const spread = await parallel(20, (i) => V.rpc("cast_vote", { p_group_id: groups[i % groups.length].id }));
  check("20 parallel cast_vote over all groups: exactly 3 succeed", spread.ok.length === 3, JSON.stringify({ ok: spread.ok.length, errs: spread.errs }));
  const after3 = await V.from("board_groups").select("vote_total, my_votes");
  const sumTotal = (after3.data ?? []).reduce((a, g) => a + g.vote_total, 0);
  const sumMine = (after3.data ?? []).reduce((a, g) => a + g.my_votes, 0);
  check("the vote_total of all groups adds up to 3", sumTotal === 3, `sum ${sumTotal}`);
  check("my_votes of all groups adds up to 3", sumMine === 3, `sum ${sumMine}`);
  const hostVotes = await H.from("votes").select("id");
  check("host reads none of the voter's vote rows", !hostVotes.error && hostVotes.data.length === 0, msg(hostVotes.error));

  // ---- more attacks from a real client -------------------------------------------------------------
  const xCast = await X.rpc("cast_vote", { p_group_id: g0 });
  check("outsider: cast_vote is not_member", msg(xCast.error) === "not_member", msg(xCast.error));
  const xBoard = await X.from("board_groups").select("id");
  check("outsider: reads no groups", !xBoard.error && xBoard.data.length === 0, msg(xBoard.error));
  const vPause = await V.rpc("pause_timer", { p_session_id: sid });
  check("participant: pause_timer is not_host", msg(vPause.error) === "not_host", msg(vPause.error));
  const vEnd = await V.rpc("end_session", { p_session_id: sid });
  check("participant: end_session is not_host", msg(vEnd.error) === "not_host", msg(vEnd.error));
  const vPhase = await V.from("sessions").update({ phase: "results" }).eq("id", sid);
  check("participant: direct update of sessions is permission denied", vPhase.error?.code === "42501", JSON.stringify(vPhase.error));
  const vIdea = await V.from("ideas").insert({ session_id: sid, author_id: randomUUID(), body: "x" });
  check("participant: direct insert into ideas is permission denied", vIdea.error?.code === "42501", JSON.stringify(vIdea.error));
  const vVote = await V.from("votes").insert({ session_id: sid, group_id: g0, user_id: randomUUID() });
  check("participant: direct insert into votes is permission denied", vVote.error?.code === "42501", JSON.stringify(vVote.error));
  const vEmb = await V.from("idea_embeddings").select("idea_id");
  check("participant: idea_embeddings is permission denied", vEmb.error?.code === "42501", JSON.stringify(vEmb.error));
  const vRate = await V.schema("private").from("rate_events").select("id");
  check("participant: the private schema is not reachable through the API", !!vRate.error, JSON.stringify(vRate.error));

  const anonRpc = await N.rpc("get_session_state", { p_session_id: sid });
  check("anon (no sign-in): rpc is permission denied", anonRpc.error?.code === "42501", JSON.stringify(anonRpc.error));
  const anonJoin = await N.rpc("join_session", { p_code: code, p_username: "Ghost" });
  check("anon (no sign-in): join_session is permission denied", anonJoin.error?.code === "42501", JSON.stringify(anonJoin.error));
  const anonSel = await N.from("sessions").select("id");
  check("anon (no sign-in): select is permission denied", anonSel.error?.code === "42501", JSON.stringify(anonSel.error));
  const anonView = await N.from("board_groups").select("id");
  check("anon (no sign-in): the views are permission denied", anonView.error?.code === "42501", JSON.stringify(anonView.error));

  // ---- the phase moves exactly once ----------------------------------------------------------------
  const adv = await parallel(5, () => H.rpc("advance_phase", { p_session_id: sid, p_from: "team" }));
  check("5 parallel advance_phase(team): no errors", Object.keys(adv.errs).length === 0, JSON.stringify(adv.errs));
  check("5 parallel advance_phase(team): all see phase results", adv.ok.length === 5 && adv.ok.every((s) => s.phase === "results"), adv.ok.map((s) => s.phase).join(","));
  check("5 parallel advance_phase(team): one single transition", new Set(adv.ok.map((s) => s.phase_started_at)).size === 1);
  const late = await V.rpc("cast_vote", { p_group_id: g0 });
  check("vote after results is wrong_phase", msg(late.error) === "wrong_phase", msg(late.error));
  const sResults = await V.rpc("get_session_state", { p_session_id: sid });
  check("session state has no author or user id key", sResults.data && !Object.keys(sResults.data).some((k) => AUTHOR_KEYS.test(k)), Object.keys(sResults.data ?? {}).join(","));
  const names = await V.from("ideas_visible").select("author_name");
  check("anonymous session: every author_name is null", !names.error && names.data.length > 0 && names.data.every((r) => r.author_name === null), msg(names.error));

  const ended = await H.rpc("end_session", { p_session_id: sid });
  check("host: end_session", !ended.error && !!ended.data?.ended_at, msg(ended.error));
  const lateJoin = await X.rpc("join_session", { p_code: code, p_username: "Late" });
  check("join after the end is session_closed", lateJoin.data?.ok === false && lateJoin.data?.error === "session_closed", JSON.stringify(lateJoin.data));

  for (const l of [vL, xL]) await l.channel.unsubscribe();
  for (const c of [H, V, X, N]) {
    await c.realtime.disconnect();
    await c.auth.signOut({ scope: "local" });
  }
}

// Optional: the embed-idea Edge Function, after it is deployed. Costs nothing (the model runs inside Supabase).
async function embedChecks(V, N, sid, ideas) {
  const fn = `${url}/functions/v1/embed-idea`;
  const one = ideas[0]?.id;
  if (!one) {
    check("embed-idea: has an idea to embed", false);
    return;
  }
  const r1 = await V.functions.invoke("embed-idea", { body: { idea_id: one } });
  check("embed-idea: signed-in author gets ok", r1.data?.ok === true && ["embedded", "skipped"].includes(r1.data?.status), JSON.stringify(r1.data ?? r1.error?.message));
  const r2 = await V.functions.invoke("embed-idea", { body: { idea_id: one } });
  check("embed-idea: a second call is skipped (claimed or stored)", r2.data?.ok === true && r2.data?.status === "skipped", JSON.stringify(r2.data ?? r2.error?.message));
  const r3 = await V.functions.invoke("embed-idea", { body: { idea_id: "not-a-uuid" } });
  check("embed-idea: a bad idea id is refused", !!r3.error, "no error returned");
  const noAuth = await fetch(fn, { method: "POST", headers: { apikey: key, "content-type": "application/json" }, body: JSON.stringify({ idea_id: one }) });
  check("embed-idea: a call without a user token is refused (401)", noAuth.status === 401, `status ${noAuth.status}`);
  const pre = await fetch(fn, { method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization, apikey, content-type" } });
  check("embed-idea: preflight from the app origin answers with that origin", (pre.status === 204 || pre.status === 200) && pre.headers.get("access-control-allow-origin") === origin, `status ${pre.status}, origin ${pre.headers.get("access-control-allow-origin")}`);
  const bad = await fetch(fn, { method: "OPTIONS", headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "POST" } });
  check("embed-idea: preflight from another origin gets no allow-origin", bad.headers.get("access-control-allow-origin") === null, `got ${bad.headers.get("access-control-allow-origin")}`);
  const token = (await V.auth.getSession()).data.session?.access_token ?? "";   // used in a header only, never printed
  const big = await fetch(fn, { method: "POST", headers: { apikey: key, authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ idea_id: one, pad: "x".repeat(5000) }) });
  check("embed-idea: an oversized body from a signed-in user is refused (400)", big.status === 400, `status ${big.status}`);
}

try {
  await main();
} catch (e) {
  failures += 1;
  console.log(`FAIL  the run stopped: ${e instanceof Error ? e.message : "unknown error"}`);
}

console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
