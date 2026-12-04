import { publicStatHandler } from './serve.ts'
import type { Stat } from './serve.ts'

const session = 'a0000000-0000-4000-8000-000000000002'
const target = 'https://example.test/public-stat'
const origin = 'https://encarte.example'
const secret = () => 'temporary test secret with thirty-two characters'
const request = (data: unknown, from = origin, forwarded?: string) => new Request(target, {
  method: 'POST', body: JSON.stringify(data), headers: {
    Origin: from, ...(forwarded ? { 'X-Forwarded-For': forwarded } : {}),
  },
})

Deno.test('validates origin and body, rotates session digests and never forwards raw identifiers', async () => {
  const written: Stat[] = []
  let now = Date.parse('2026-12-04T02:59:00Z')
  const handler = publicStatHandler({
    secret, origins: () => origin, clock: () => now,
    write: (value) => { written.push(value); return Promise.resolve('accepted') },
  })
  const data = { path: '/castro', session, source: ' WhatsApp ', referrer: '192.0.2.10' }
  if ((await handler(request(data, 'https://unlisted.example'))).status !== 403 ||
    (await handler(request({ path: '/castro', session: 'invalid' }))).status !== 400) throw new Error('Validation failed')
  const first = await handler(request(data, origin, '198.51.100.2, 192.0.2.10'))
  now += 120_000
  await handler(request(data, origin, '198.51.100.2, 192.0.2.10'))
  const [before, after] = written
  if (first.status !== 204 || first.headers.get('Access-Control-Allow-Origin') !== origin ||
    before.session_today !== after.session_yesterday || before.session_today === after.session_today ||
    before.session_lock !== after.session_lock || before.bucket === after.bucket ||
    before.event_source !== 'whatsapp' || before.referrer_host !== null ||
    JSON.stringify(written).includes(session) || JSON.stringify(written).includes('192.0.2.10')) {
    throw new Error('Signed identifiers or source privacy did not match expectations')
  }
})

Deno.test('reports throttling and shuts down if the hashing secret is absent', async () => {
  const data = { path: '/', session }
  const handler = publicStatHandler({ secret, origins: () => undefined, write: () => Promise.resolve('limited') })
  if ((await handler(request(data))).status !== 429) throw new Error('A quota refusal was hidden')
  const unconfigured = publicStatHandler({ secret: () => undefined, origins: () => undefined, write: () => Promise.resolve('accepted') })
  if ((await unconfigured(request(data))).status !== 503) throw new Error('The endpoint accepted an event without hashing')
})

