import { expect, test } from '@playwright/test'
import sharp from 'sharp'

const instant = '2026-12-03T12:00:00.000Z'
const expiry = '2099-12-03T15:00:00.000Z'
const expired = '2000-12-03T15:00:00.000Z'
const url = '/castro/encarte/feira'
const city = { id: '10000000-0000-4000-8000-000000000091', name: 'Castro', slug: 'castro', state: 'PR', is_default: true }
const flyer = { id: '20000000-0000-4000-8000-000000000091', slug: 'feira', city_slug: 'castro', title: 'Feira offline',
  description: null, valid_until: expiry, supermarket_name: 'Mercado Castro', supermarket_slug: 'mercado-castro' }
const file = { id: '30000000-0000-4000-8000-000000000091', mime_type: 'image/jpeg', page_count: 1,
  width: 320, height: 640, thumbnail_480: true, thumbnail_960: false }

test('warms a verified original and reopens it offline without serving it after expiry', async ({ page, context }) => {
  const image = await sharp({ create: { width: 320, height: 640, channels: 3, background: '#f0be38' } }).jpeg().toBuffer()
  await page.clock.setFixedTime(new Date(instant))
  let offline = false
  await context.route('https://encarte-test.supabase.co/**', async route => {
    if (offline) { await route.abort('internetdisconnected'); return }
    const request = route.request()
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*',
      'access-control-expose-headers': 'X-Encarte-Valid-Until, Content-Length' }
    const send = (json: unknown) => route.fulfill({ headers, json })
    if (request.method() === 'OPTIONS') { await route.fulfill({ status: 204, headers }); return }
    switch (new URL(request.url()).pathname.split('/').at(-1)) {
      case 'cities': await send([city]); return
      case 'public_adsense': await send(null); return
      case 'public_flyers_v': await send([flyer]); return
      case 'public_flyer_page_assets_v': await send([file]); return
      case 'public-flyer-media':
        await route.fulfill({ headers: { ...headers, 'x-encarte-valid-until': expiry, 'content-length': String(image.length) },
          contentType: 'image/jpeg', body: image })
        return
      default: await send([])
    }
  })
  await page.goto('/')
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true)
  await page.goto(url)
  await expect(page.getByRole('img', { name: 'Página 1 de 1' })).toBeVisible()
  const name = 'encarte-public-media-v1'
  await expect.poll(() => page.evaluate(async cache => (
    await (await caches.open(cache)).keys()).some(entry => entry.url.includes('variant=original&reader=1')), name)).toBe(true)
  const cached = await page.evaluate(async cache => {
    const storage = await caches.open(cache)
    const requests = await storage.keys()
    const original = requests.find(entry => entry.url.includes('variant=original&reader=1'))
    if (!original) return null
    return { url: original.url, bytes: (await (await storage.match(original))?.arrayBuffer())?.byteLength }
  }, name)
  expect(cached?.bytes).toBe(image.length)

  offline = true
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByText('Você está offline — encartes podem estar desatualizados')).toBeVisible()
  await expect(page.getByRole('img', { name: 'Página 1 de 1' })).toBeVisible()
  const ranged = await page.evaluate(async original => {
    const response = await fetch(original, { headers: { Range: 'bytes=2-5' } })
    return [response.status, (await response.arrayBuffer()).byteLength]
  }, cached!.url)
  expect(ranged).toEqual([206, 4])
  const response = await page.evaluate(async ({ cache, original, deadline }) => {
    const storage = await caches.open(cache)
    const old = (await storage.match(original))!
    const headers = new Headers(old.headers)
    headers.set('X-Encarte-Valid-Until', deadline)
    await storage.put(original, new Response(await old.blob(), { headers }))
    return (await fetch(original)).status
  }, { cache: name, original: cached!.url, deadline: expired })
  expect(response).toBe(503)
  await page.goto('/rota/sem/cache')
  await expect(page).toHaveURL(/\/offline$/)
  await expect(page.getByRole('heading', { name: 'Você está offline' })).toBeVisible()
})


test('waits for the reader to be opened before offering installation and remembers dismissal', async ({ page, context }) => {
  await context.route('https://encarte-test.supabase.co/**', async route => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }
    if (route.request().method() === 'OPTIONS') { await route.fulfill({ status: 204, headers }); return }
    const base = new URL(route.request().url()).pathname.split('/').at(-1)
    if (base === 'public-flyer-media') { await route.fulfill({ status: 404, headers }); return }
    await route.fulfill({ headers, json: base === 'cities' ? [city] : base === 'public_flyers_v' ? [flyer] :
      base === 'public_flyer_page_assets_v' ? [file] : base === 'public_adsense' ? null : [] })
  })
  async function offer() {
    await page.evaluate(() => {
      const event = new Event('beforeinstallprompt', { cancelable: true })
      Object.assign(event, { prompt: async () => undefined, userChoice: Promise.resolve({ outcome: 'accepted' }) })
      window.dispatchEvent(event)
    })
  }
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Todos os encartes de todos os mercados' })).toBeVisible()
  await offer()
  await expect(page.getByRole('button', { name: 'Instalar', exact: true })).toHaveCount(0)
  await page.goto(url)
  await expect(page.getByRole('heading', { name: 'Feira offline' })).toBeVisible()
  await offer()
  await expect(page.getByRole('button', { name: 'Instalar', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Agora não' }).click()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Feira offline' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Instalar', exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => Number(localStorage.getItem('encarte.install.deferUntil')) - Date.now())).toBeGreaterThan(13 * 86_400_000)
})

test('offers an installed worker update and waits for explicit reload', async ({ context, page, request }) => {
  const worker = await (await request.get('/sw.js')).text()
  let revision = 1
  await context.route('**/sw.js', route => route.fulfill({ contentType: 'application/javascript', body: worker + '\n// Revision ' + revision }))
  await context.route('https://encarte-test.supabase.co/**', route => route.fulfill({
    headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, json: [],
  }))
  await page.goto('/')
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true)
  const other = await context.newPage()
  await other.goto('/')
  await expect.poll(() => other.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true)
  revision = 2
  await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())?.update() })
  const banner = page.getByText('Nova versão disponível')
  await expect(banner).toBeVisible()
  const otherBanner = other.getByText('Nova versão disponível')
  await expect(otherBanner).toBeVisible()
  await other.getByRole('button', { name: 'Depois', exact: true }).click()
  await other.reload()
  await expect(otherBanner).toHaveCount(0)
  const reload = page.waitForEvent('load')
  await page.getByRole('button', { name: 'Atualizar', exact: true }).click()
  await reload
  await expect(banner).toHaveCount(0)
  await expect.poll(() => other.evaluate(() => sessionStorage.getItem('encarte.update.dismissed'))).toBeNull()
  await expect(otherBanner).toHaveCount(0)
})

