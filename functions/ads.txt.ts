type AdsEnv = { VITE_SUPABASE_URL?: string; VITE_SUPABASE_ANON_KEY?: string }

export async function onRequest({ request, env }: { request: Request; env: AdsEnv }) {
  const headers = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
  const respond = (status: number, body: string | null = null) =>
    new Response(request.method === 'HEAD' ? null : body, { status, headers })
  if (!['GET', 'HEAD'].includes(request.method)) return respond(405)
  const { VITE_SUPABASE_URL: base, VITE_SUPABASE_ANON_KEY: key } = env
  if (!base || !key) return respond(404)
  try {
    const rpcHeaders: Record<string, string> = { apikey: key, Accept: 'application/json' }
    if (!key.startsWith('sb_publishable_')) rpcHeaders.Authorization = 'Bearer ' + key
    const response = await fetch(new URL('/rest/v1/rpc/public_adsense', base), {
      headers: rpcHeaders, signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) return respond(503)
    const config: { publisher_id?: unknown } | null = await response.json()
    const id = config?.publisher_id
    if (typeof id !== 'string' || !/^pub-\d{16}$/.test(id)) return respond(404)
    return respond(200, 'google.com, ' + id + ', DIRECT, f08c47fec0942fa0\n')
  } catch {
    return respond(503)
  }
}

