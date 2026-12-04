import { publicMediaHandler } from './serve.ts'

const file = '50000000-0000-4000-8000-000000000071'
const publicUrl = `https://catalog.test/public-flyer-media?file=${file}&variant=original`
const validity = '2099-12-08T23:59:00Z'
const privateUrl = 'https://storage.test/private/read?token=fake'

Deno.test('serves the original range without leaking the Storage redirect or enabling caching', async () => {
  const handler = publicMediaHandler(async (id, variant) => {
    if (id !== file || variant !== 'original') throw new Error('Wrong asset')
    return await Promise.resolve({ url: privateUrl, mime: 'application/pdf', validUntil: validity })
  }, async (input, init) => {
    if (input !== privateUrl || new Headers(init?.headers).get('Range') !== 'bytes=0-3') {
      throw new Error('Wrong upstream request')
    }
    return await Promise.resolve(new Response('%PDF', {
      status: 206,
      headers: { 'Content-Range': 'bytes 0-3/20', 'Content-Length': '4', Location: privateUrl, 'Cache-Control': 'max-age=4000' },
    }))
  })
  const result = await handler(new Request(publicUrl, { headers: { Range: 'bytes=0-3' } }))
  if (result.status !== 206 || await result.text() !== '%PDF' || result.headers.get('Content-Range') !== 'bytes 0-3/20' ||
    result.headers.get('X-Encarte-Valid-Until') !== validity || result.headers.get('Cache-Control') !== 'no-store' || result.headers.has('Location') || result.headers.get('Content-Type') !== 'application/pdf') {
    throw new Error('The response changed original bytes, range or privacy headers')
  }
})

Deno.test('rejects invalid media requests and rechecks availability before requesting Storage', async () => {
  let resolutions = 0
  const handler = publicMediaHandler(() => {
    resolutions++
    return Promise.resolve(null)
  }, () => { throw new Error('Unavailable assets must not reach Storage') })

  const unauthorizedVariant = await handler(new Request(publicUrl.replace('original', 'other')))
  const wrongRange = await handler(new Request(publicUrl, { headers: { Range: 'bytes=0-1,2-5' } }))
  if (unauthorizedVariant.status !== 400 || wrongRange.status !== 416 || resolutions !== 0) throw new Error('Invalid request reached the resolver')
  const missing = await handler(new Request(publicUrl, { method: 'HEAD' }))
  if (missing.status !== 404 || missing.headers.get('Cache-Control') !== 'no-store' || Number(resolutions) !== 1) {
    throw new Error('The handler served an unavailable asset')
  }
})
