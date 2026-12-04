import { afterEach, expect, it, vi } from 'vitest'
import { onRequest } from '../../functions/ads.txt'

afterEach(() => vi.unstubAllGlobals())
const env = { VITE_SUPABASE_URL: 'https://example.test', VITE_SUPABASE_ANON_KEY: 'sb_publishable_test' }

it('generates the root ads.txt directly from the current publisher ID', async () => {
  const rpc = vi.fn().mockResolvedValue(Response.json({ publisher_id: 'pub-0000000000000001' }))
  vi.stubGlobal('fetch', rpc)
  const response = await onRequest({ request: new Request('https://site.test/ads.txt'), env })
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(await response.text()).toBe('google.com, pub-0000000000000001, DIRECT, f08c47fec0942fa0\n')
  expect(rpc).toHaveBeenCalledWith(new URL('https://example.test/rest/v1/rpc/public_adsense'),
    expect.objectContaining({ headers: { apikey: 'sb_publishable_test', Accept: 'application/json' } }))
})

it('withholds ads.txt for an invalid configuration and keeps HEAD bodyless', async () => {
  const rpc = vi.fn().mockResolvedValueOnce(Response.json({ publisher_id: 'pub-invalid' }))
    .mockResolvedValueOnce(Response.json({ publisher_id: 'pub-0000000000000001' }))
  vi.stubGlobal('fetch', rpc)
  const request = new Request('https://site.test/ads.txt')
  expect((await onRequest({ request, env })).status).toBe(404)
  const head = await onRequest({ request: new Request(request.url, { method: 'HEAD' }), env })
  expect(head.status).toBe(200)
  expect(await head.text()).toBe('')
})

