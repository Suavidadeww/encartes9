import { publicAdHandler } from './serve.ts'

const id = '60000000-0000-4000-8000-000000000001'
const session = '60000000-0000-4000-8000-000000000002'
const base = 'https://example.test/public-ad?campaign=' + id + '&action='
const campaign = {
  destination_url: 'https://destination.test/promocao',
  mobile_banner_path: 'mobile.png',
  desktop_banner_path: 'desktop.webp',
}

Deno.test('redirects without storing any identifier unless a consent token accompanies a user navigation', async () => {
  const saved: { key: string; source: string | null }[] = []
  let clock = Date.UTC(2026, 11, 3)
  const handler = publicAdHandler({
    resolve: () => Promise.resolve(campaign), read: () => Promise.resolve(null),
    record: (_id, key, source) => { saved.push({ key, source }); return Promise.resolve() },
    secret: () => 'a long test-only HMAC secret', now: () => clock,
  })
  const click = (suffix = '', navigate = true) => handler(new Request(base + 'click' + suffix,
    { headers: navigate ? { 'Sec-Fetch-Mode': 'navigate' } : { 'Sec-Purpose': 'prefetch' } }))
  const anonymous = await click()
  if (anonymous.status !== 302 || anonymous.headers.get('Location') !== campaign.destination_url) throw new Error('Invalid redirect')
  await click('&session=' + session, false)
  if (saved.length) throw new Error('Recorded a visit without consent and user activation')
  await click('&session=' + session + '&source=campanha-local')
  await click('&session=' + session + '&source=https://bad.test')
  clock += 30 * 60_000
  await click('&session=' + session)
  if (!/^[a-f0-9]{64}$/.test(saved[0]?.key) || saved[0].key !== saved[1]?.key || saved[0].key === saved[2]?.key ||
    saved[0].source !== 'campanha-local' || saved[1].source !== null) throw new Error('Invalid deduplication token or source')
})

Deno.test('uses the responsive private asset and withholds campaigns unavailable to the public', async () => {
  let visible = true
  const reads: string[] = []
  const handler = publicAdHandler({
    resolve: () => Promise.resolve(visible ? campaign : null),
    read: (path) => {
      reads.push(path)
      const file = new Response(new Uint8Array([1, 2, 3]))
      return Promise.resolve({ body: file.body!, mime: 'image/png' })
    },
    record: () => Promise.resolve(), secret: () => undefined,
  })
  const mobile = await handler(new Request(base + 'mobile'))
  const bytes = new Uint8Array(await mobile.arrayBuffer())
  if (mobile.status !== 200 || mobile.headers.get('Cache-Control') !== 'no-store' ||
    mobile.headers.get('Content-Type') !== 'image/png' || bytes.join() !== '1,2,3') throw new Error('Invalid banner')
  await (await handler(new Request(base + 'desktop'))).body?.cancel()
  visible = false
  const hidden = await handler(new Request(base + 'click'))
  if (reads.join() !== 'mobile.png,desktop.webp' || hidden.status !== 404 || hidden.headers.has('Location')) {
    throw new Error('An unavailable campaign or the wrong storage path was used')
  }
})

