// Edge Function embed-idea (spec 2.6). Deploy in the Supabase dashboard with "Verify JWT" OFF, on purpose:
// the function checks the user token itself with withSupabase({ auth: 'user' }).
//
// In:  POST {"idea_id": "<uuid>"} with the signed-in user's JWT (supabase-js functions.invoke adds it).
// Out: 200 {ok:true,  status:"embedded"|"skipped"}
//      400 {ok:false, error:"bad_request"}
//      500 {ok:false, error:"server_error"}
//
// Only the RLS-scoped client of the caller is used, so no secret key exists anywhere in this function.
// What it may do is decided in Postgres: claim_idea_embedding and save_idea_embedding check that the
// caller is the idea's author, the phase and the 30 s claim window.
// Secret to set in the dashboard: ALLOWED_ORIGINS, a comma list, for example
//   https://vibe-mvp-five.vercel.app,http://localhost:3000
// Nothing the user typed, no token and no stack trace is ever echoed or logged.

import { withSupabase } from 'npm:@supabase/server@1'

// The Edge Runtime provides this global. Declared here so the file also type-checks outside the runtime.
declare const Supabase: {
  ai: {
    Session: new (model: string) => {
      run(
        input: string,
        options: { mean_pool: boolean; normalize: boolean },
      ): Promise<ArrayLike<number>>
    }
  }
}

// Created once per worker, not per request. gte-small gives 384 numbers (English text only).
const model = new Supabase.ai.Session('gte-small')

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_BODY_BYTES = 1024
const EMBEDDING_DIMENSIONS = 384

const allowedOrigins = new Set(
  (Deno.env.get('ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0),
)

// The origin header is echoed back only when it is on the list: never "*", never an unknown site.
function corsHeaders(req: Request): Record<string, string> {
  const headers: Record<string, string> = { Vary: 'Origin' }
  const origin = req.headers.get('origin')
  if (origin !== null && allowedOrigins.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin
  }
  return headers
}

function preflight(req: Request): Response {
  return new Response(null, {
    status: 204,
    headers: {
      ...corsHeaders(req),
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
      'Access-Control-Max-Age': '86400',
    },
  })
}

function reply(body: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const handler = withSupabase(
  // cors: 'disabled' because this file answers preflight itself and adds the allowed origin below.
  { auth: 'user', cors: 'disabled' },
  async (req, ctx) => {
    try {
      if (req.method !== 'POST') {
        return reply({ ok: false, error: 'bad_request' }, 400)
      }

      const declared = Number(req.headers.get('content-length') ?? '0')
      if (!Number.isFinite(declared) || declared > MAX_BODY_BYTES) {
        return reply({ ok: false, error: 'bad_request' }, 400)
      }

      let ideaId: unknown
      try {
        // Read as text first: a request without a content-length header is still capped.
        const raw = await req.text()
        if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) {
          return reply({ ok: false, error: 'bad_request' }, 400)
        }
        const parsed: unknown = JSON.parse(raw)
        ideaId =
          typeof parsed === 'object' && parsed !== null
            ? (parsed as Record<string, unknown>).idea_id
            : undefined
      } catch {
        return reply({ ok: false, error: 'bad_request' }, 400)
      }
      if (typeof ideaId !== 'string' || !UUID_RE.test(ideaId)) {
        return reply({ ok: false, error: 'bad_request' }, 400)
      }

      // 1. Claim. Returns the body to embed, or null: not the author, wrong phase, already embedded,
      //    or somebody (an earlier call) claimed it in the last 30 s. null is not an error.
      const claim = await ctx.supabase.rpc('claim_idea_embedding', { p_idea_id: ideaId })
      if (claim.error) {
        console.error('embed-idea: claim failed', claim.error.code ?? 'no_code')
        return reply({ ok: false, error: 'server_error' }, 500)
      }
      if (typeof claim.data !== 'string' || claim.data.length === 0) {
        return reply({ ok: true, status: 'skipped' }, 200)
      }
      const body: string = claim.data

      // 2. Embed.
      const output = await model.run(body, { mean_pool: true, normalize: true })
      const vector = Array.from(output)
      if (vector.length !== EMBEDDING_DIMENSIONS || !vector.every((n) => Number.isFinite(n))) {
        console.error('embed-idea: unexpected model output', vector.length)
        return reply({ ok: false, error: 'server_error' }, 500)
      }

      // 3. Save. The RPC compares p_body with the idea's current body: if the author edited the idea
      //    meanwhile it stores nothing and returns false, which is a "skipped".
      const save = await ctx.supabase.rpc('save_idea_embedding', {
        p_idea_id: ideaId,
        p_body: body,
        p_embedding: JSON.stringify(vector),
      })
      if (save.error) {
        console.error('embed-idea: save failed', save.error.code ?? 'no_code')
        return reply({ ok: false, error: 'server_error' }, 500)
      }
      return reply({ ok: true, status: save.data === true ? 'embedded' : 'skipped' }, 200)
    } catch (err) {
      // Class name only: the message could contain user text.
      console.error('embed-idea: unexpected error', err instanceof Error ? err.name : typeof err)
      return reply({ ok: false, error: 'server_error' }, 500)
    }
  },
)

export default {
  async fetch(req: Request): Promise<Response> {
    if (req.method === 'OPTIONS') {
      return preflight(req)
    }
    const res = await handler(req)
    // Every answer, including the wrapper's own 401, carries the allowed origin so the browser can read it.
    const headers = new Headers(res.headers)
    for (const [name, value] of Object.entries(corsHeaders(req))) {
      headers.set(name, value)
    }
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
  },
}
