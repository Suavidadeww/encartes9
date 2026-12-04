/// <reference lib="webworker" />
import { matchPrecache, precacheAndRoute } from 'workbox-precaching'
import { registerRoute } from 'workbox-routing'
import { CacheFirst } from 'workbox-strategies'
import { ExpirationPlugin } from 'workbox-expiration'

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: (string | { url: string; revision?: string })[] }

const apiCache = 'encarte-public-catalog-v1'
const mediaCache = 'encarte-public-media-v1'
const runtimeCache = 'encarte-public-reader-v1'
const cachesUsed = new Set([apiCache, mediaCache, runtimeCache])
const apiOrigin = import.meta.env.VITE_SUPABASE_URL ? new URL(import.meta.env.VITE_SUPABASE_URL).origin : ''
const publicKey = import.meta.env.VITE_SUPABASE_ANON_KEY || ''
const savedAt = 'X-Encarte-Saved-At'
const validUntil = 'X-Encarte-Valid-Until'
const maxMedia = 80 * 1024 * 1024
const maxOriginal = 50 * 1024 * 1024
const week = 7 * 86_400_000
const knownViews = new Set([
  'cities', 'categories', 'rpc/flyer_catalog_page', 'public_supermarkets_v', 'public_flyers_v', 'public_flyer_page_assets_v',
  'rpc/public_market_commercial',
])

precacheAndRoute(self.__WB_MANIFEST, { cleanURLs: false, directoryIndex: '' })

self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') event.waitUntil(self.skipWaiting())
})
self.addEventListener('activate', event => {
  event.waitUntil(Promise.all([
    self.clients.claim(),
    caches.keys().then(keys => Promise.all(keys.filter(key =>
      (key.startsWith('encarte-public-') && !cachesUsed.has(key)) ||
      (key.startsWith('workbox-precache-') && !key.includes(self.registration.scope)),
    ).map(key => caches.delete(key)))),
  ]))
})

function publicEndpoint({ request, url }: { request: Request; url: URL }) {
  if (url.origin !== apiOrigin || !url.pathname.startsWith('/rest/v1/') || !publicKey) return false
  const auth = request.headers.get('Authorization')
  return request.headers.get('apikey') === publicKey &&
    (!auth || auth === 'Bearer ' + publicKey) && knownViews.has(url.pathname.slice(9))
}

function fresh(response: Response, age: number) {
  return Date.now() - Number(response.headers.get(savedAt) || 0) < age
}
function alive(response: Response) { return Date.parse(response.headers.get(validUntil) || '') > Date.now() }

async function invalidateApiDetail(cache: Cache, entry: Request) {
  const previous = await cache.match(entry)
  if (!previous) return
  const details: { id: string }[] = await previous.json().catch(() => [])
  const flyer = Array.isArray(details) ? details[0]?.id : undefined
  await cache.delete(entry)
  if (!flyer) return
  const media = await caches.open(mediaCache)
  for (const request of await cache.keys()) {
    const url = new URL(request.url)
    if (!url.pathname.endsWith('/public_flyer_page_assets_v') || url.searchParams.get('flyer_id') !== 'eq.' + flyer) continue
    const response = await cache.match(request)
    const assets: { id: string }[] = response ? await response.json().catch(() => []) : []
    await cache.delete(request)
    const ids = new Set(Array.isArray(assets) ? assets.map(asset => asset.id) : [])
    for (const saved of await media.keys()) {
      if (ids.has(new URL(saved.url).searchParams.get('file') || '')) await media.delete(saved)
    }
  }
}

async function invalidatePath(path: string) {
  const [, city, , slug] = path.replace(/\/+$/, '').split('/')
  const cache = await caches.open(apiCache)
  for (const entry of await cache.keys()) {
    const url = new URL(entry.url)
    if (url.pathname.endsWith('/public_flyers_v') && url.searchParams.get('city_slug') === 'eq.' + city &&
      url.searchParams.get('slug') === 'eq.' + slug) await invalidateApiDetail(cache, entry)
  }
}

registerRoute(publicEndpoint, async ({ request, url, event }) => {
  const cache = await caches.open(apiCache)
  const detail = url.pathname.endsWith('/public_flyers_v')
  const files = url.pathname.endsWith('/public_flyer_page_assets_v')
  const fallback = async () => {
    const entry = await cache.match(request)
    if (!entry || !fresh(entry, detail || files ? week : 15 * 60_000)) return
    return entry
  }
  const network = fetch(request).then(response => {
    if (response.ok) {
      const copy = response.clone()
      event.waitUntil((async () => {
        const value: unknown = await copy.json().catch(() => null)
        if (detail && Array.isArray(value) && !value.length) await invalidateApiDetail(cache, request)
        if (value === null) return
        const headers = new Headers(copy.headers)
        headers.set(savedAt, String(Date.now()))
        headers.delete('Content-Encoding')
        headers.delete('Content-Length')
        await cache.put(request, new Response(JSON.stringify(value), { status: 200, headers }))
        const entries = await cache.keys()
        for (const item of entries.slice(0, Math.max(0, entries.length - 220))) await cache.delete(item)
      })().catch(() => undefined))
    }
    return response
  })
  event.waitUntil(network.catch(() => undefined))
  let timer: number | undefined
  try {
    const notReady = new Promise<undefined>(resolve => { timer = setTimeout(resolve, 2500) })
    const response = await Promise.race([network, notReady])
    if (response && response.status < 500) return response
    return await fallback() ?? response ?? await network
  } catch {
    return await fallback() ?? new Response(null, { status: 503 })
  } finally { clearTimeout(timer) }
})

const cachedAsset = ({ request, url }: { request: Request; url: URL }) =>
  request.mode !== 'navigate' && url.origin === self.location.origin &&
  (/^\/(pdf|icons)\//.test(url.pathname) || /^\/assets\/(?:chunk-(?:FlyerReader|pdf)|FlyerReader-|pdf\.worker)/.test(url.pathname))
registerRoute(cachedAsset, new CacheFirst({
  cacheName: runtimeCache, plugins: [new ExpirationPlugin({ maxEntries: 160, maxAgeSeconds: week / 1000, purgeOnQuotaError: true })],
}))

const isMedia = ({ request, url }: { request: Request; url: URL }) =>
  request.mode === 'cors' && url.origin === apiOrigin && url.pathname === '/functions/v1/public-flyer-media' &&
  (/^(480|960)$/.test(url.searchParams.get('variant') || '') ||
    (url.searchParams.get('variant') === 'original' && url.searchParams.get('reader') === '1'))

let writes = Promise.resolve()

async function trimMedia(cache: Cache) {
  const entries: { key: Request; bytes: number; thumbnail: boolean; saved: number }[] = []
  for (const key of await cache.keys()) {
    const response = await cache.match(key)
    if (!response || !alive(response) || !fresh(response, week)) { await cache.delete(key); continue }
    entries.push({
      key, thumbnail: new URL(key.url).searchParams.get('variant') !== 'original',
      bytes: Number(response.headers.get('Content-Length') || 0), saved: Number(response.headers.get(savedAt) || 0),
    })
  }
  let used = 0
  let thumbnails = 0
  for (const item of entries.sort((a, b) => b.saved - a.saved)) {
    if (item.thumbnail) thumbnails++
    else used += item.bytes
    if (item.thumbnail ? thumbnails > 150 : used > maxMedia) await cache.delete(item.key)
  }
}

function storeMedia(cache: Cache, key: string, response: Response, thumbnail: boolean) {
  const limit = thumbnail ? 1024 * 1024 : maxOriginal
  const expected = Number(response.headers.get('Content-Length') || 0)
  if (expected > limit || !response.body) return Promise.resolve()
  const stream = response.body.getReader()
  const write = writes.then(async () => {
    const chunks: Uint8Array<ArrayBuffer>[] = []
    let length = 0
    for (;;) {
      const { done, value } = await stream.read()
      if (done) break
      length += value.byteLength
      if (length > limit) { void stream.cancel().catch(() => undefined); return }
      chunks.push(Uint8Array.from(value))
    }
    const headers = new Headers(response.headers)
    headers.set(savedAt, String(Date.now()))
    headers.set('Content-Length', String(length))
    headers.delete('Content-Encoding')
    await cache.put(key, new Response(new Blob(chunks), { headers }))
    await trimMedia(cache)
  })
  writes = write.catch(() => undefined)
  return writes
}

async function offlineMedia(cache: Cache, key: string, range: string | null) {
  const result = await cache.match(key)
  if (!result) return
  if (!alive(result) || !fresh(result, week)) { await cache.delete(key); return }
  if (!range) return result
  const match = /^bytes=(\d{0,15})-(\d{0,15})$/.exec(range)
  const bytes = Number(result.headers.get('Content-Length') || 0)
  if (!match || (!match[1] && !match[2]) || !bytes) return new Response(null, { status: 416 })
  const from = match[1] ? Number(match[1]) : Math.max(0, bytes - Number(match[2]))
  const to = match[1] && match[2] ? Math.min(bytes - 1, Number(match[2])) : bytes - 1
  if (from >= bytes || from > to) return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + bytes } })
  const headers = new Headers(result.headers)
  headers.set('Content-Range', 'bytes ' + from + '-' + to + '/' + bytes)
  headers.set('Content-Length', String(to - from + 1))
  return new Response((await result.blob()).slice(from, to + 1), { status: 206, headers })
}

registerRoute(isMedia, async ({ request, url, event }) => {
  const cache = await caches.open(mediaCache)
  const thumbnail = url.searchParams.get('variant') !== 'original'
  const range = request.headers.get('Range')
  const key = url.href
  const network = fetch(request).then(response => {
    if (response.status === 200 && alive(response) && !response.redirected) {
      event.waitUntil(storeMedia(cache, key, response.clone(), thumbnail))
    } else if ([404, 410].includes(response.status)) {
      event.waitUntil(cache.delete(key))
    }
    return response
  })
  event.waitUntil(network.catch(() => undefined))
  const local = () => offlineMedia(cache, key, range)
  try {
    if (thumbnail) {
      const stored = await local()
      if (stored) return stored
    }
    const response = await network
    return response.status < 500 ? response : (await local()) ?? response
  } catch { return (await local()) ?? new Response(null, { status: 503 }) }
})

const publicNavigation = ({ request, url }: { request: Request; url: URL }) =>
  request.mode === 'navigate' && url.origin === self.location.origin && !url.searchParams.has('token') &&
  !/^\/(?:admin|api|auth|storage|functions)(?:\/|$)/.test(url.pathname) &&
  (!url.pathname.includes('.') || url.pathname === '/offline')
registerRoute(publicNavigation, async ({ request, url, event }) => {
  try {
    const response = await fetch(request)
    if ([404, 410].includes(response.status) && /^\/[^/]+\/encarte\/[^/]+\/?$/.test(url.pathname)) {
      event.waitUntil(invalidatePath(url.pathname).catch(() => undefined))
    }
    return response
  } catch {
    if (url.pathname === '/offline' || url.pathname === '/offline/') {
      return (await matchPrecache('/offline/index.html')) ?? (await matchPrecache('/index.html')) ?? Response.error()
    }
    if (/^\/(?:[^/.]+\/?)(?:(?:mercado|encarte)\/[^/.]+\/?)?$/.test(url.pathname) || url.pathname === '/') {
      const shell = await matchPrecache('/index.html')
      if (shell) return shell
    }
    return Response.redirect(new URL('/offline', self.location.origin), 302)
  }
})

