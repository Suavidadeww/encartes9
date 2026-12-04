import { z } from 'npm:zod@4.6.7'
import { readJson, RequestError } from '../_shared/http.ts'
import { cleanSource, digest, localDay, rateBucket, signingKey } from '../_shared/stat-privacy.ts'

const requestBody = z.object({
  path: z.string().min(1).max(320).regex(/^\/(?:[a-z0-9/-]+)?$/),
  flyer: z.uuid().optional(),
  session: z.uuid(),
  source: z.string().max(64).optional(),
  referrer: z.string().max(64).optional(),
})
export type Stat = {
  event_path: string; flyer: string | null; session_today: string; session_yesterday: string
  session_lock: string; bucket: string; event_source: string | null; referrer_host: string | null
}

export function publicStatHandler({ write, secret, origins, clock = Date.now }: {
  write: (values: Stat) => Promise<string>
  secret: () => string | undefined
  origins: () => string | undefined
  clock?: () => number
}) {
  return async (request: Request) => {
    const headers = { 'Cache-Control': 'no-store', Vary: 'Origin' }
    const reply = (status: number) => new Response(null, { status, headers })
    const origin = request.headers.get('Origin')
    const allowed = origins()?.split(',').map(value => value.trim()).filter(Boolean)
    if (allowed?.length && (!origin || !allowed.includes(origin))) return reply(403)
    if (origin) Object.assign(headers, {
      'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    })
    if (request.method === 'OPTIONS') return reply(204)
    if (request.method !== 'POST') return reply(405)
    const configured = secret()
    if (!configured || configured.length < 32) return reply(503)
    try {
      const parsed = requestBody.safeParse(await readJson(request, 2048))
      if (!parsed.success) return reply(400)
      const { path, session, source, referrer, flyer } = parsed.data
      const key = await signingKey(configured)
      const now = clock()
      const [today, yesterday, lock, bucket] = await Promise.all([
        digest(key, 'session', localDay(now), session),
        digest(key, 'session', localDay(now - 86_400_000), session),
        digest(key, 'lock', session),
        rateBucket(key, request, session, now),
      ])
      const result = await write({
        event_path: path, flyer: flyer ?? null, session_today: today, session_yesterday: yesterday,
        session_lock: lock, bucket, event_source: cleanSource(source), referrer_host: cleanSource(referrer),
      })
      return reply(result === 'limited' ? 429 : 204)
    } catch (error) {
      return reply(error instanceof RequestError ? error.status : 503)
    }
  }
}

