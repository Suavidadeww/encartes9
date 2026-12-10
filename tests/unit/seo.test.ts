import { readFile } from 'node:fs/promises'
import { afterEach, expect, it, vi } from 'vitest'
import { onRequestGet as flyerPage } from '../../functions/[cidade]/encarte/[slug]'
import { onRequestGet as sitemap } from '../../functions/sitemap.xml'
import { onRequestGet as robots } from '../../functions/robots.txt'
import { cityMetadata, homepage, htmlPage, marketMetadata, staticBody, webRoot } from '../../functions/_shared/seo'

const origin = 'https://encarte.example'
const template = await readFile('index.html', 'utf8')
const env = {
  VITE_SITE_URL: origin, VITE_SUPABASE_URL: 'https://catalog.example', VITE_SUPABASE_ANON_KEY: 'sb_publishable_test',
  ASSETS: { fetch: async () => new Response(template) },
}
const request = new Request(origin + '/castro/encarte/feira')
const flyer = {
  id: '10000000-0000-4000-8000-000000000001', title: 'Feira <Castro>', description: 'Leite & frutas',
  supermarket_name: 'Mercado', supermarket_slug: 'mercado', valid_until: '2099-12-10T00:00:00Z',
}
afterEach(() => vi.unstubAllGlobals())

it('prerenders a canonical home and an actual market profile with escaped content', () => {
  const home = homepage(origin)
  const market = marketMetadata(origin, { name: 'A <B>', slug: 'mercado', city_slug: 'castro', city_name: 'Castro',
    state: 'PR', description: 'Frutas < da feira', phone: null, address: null })
  expect(htmlPage(template, origin, home, staticBody(home.title, home.description))).toContain('"@type":"WebSite"')
  const output = htmlPage(template, origin, market, staticBody('A <B>', market.description))
  expect(output).toContain('href="https://encarte.example/castro/mercado/mercado"')
  expect(output).toContain('"@type":"GroceryStore"')
  expect(output).toContain('A &lt;B&gt;')
  expect(output).toContain('Frutas &lt; da feira')
})

it('gives Castro a distinct title and canonical URL on the public hostname', () => {
  const publicOrigin = webRoot({}, 'https://deployment-id.encartes9.pages.dev')
  const meta = cityMetadata(publicOrigin, { name: 'Castro', state: 'PR', slug: 'castro' })
  const output = htmlPage(template, publicOrigin, meta, staticBody(meta.heading, meta.description))
  expect(output).toContain('<title>Encartes e ofertas de supermercados em Castro, PR — ENCARTE</title>')
  expect(output).toContain('rel="canonical" href="https://encartes9.pages.dev/castro"')
  expect(output).toContain('<h1 class="public-title">Encartes de supermercados em Castro, PR</h1>')
  expect(output).toContain('"@type":"BreadcrumbList"')
  expect(webRoot({ VITE_SITE_URL: origin }, 'https://deployment-id.encartes9.pages.dev')).toBe(origin)
})

it('renders the flyer metadata and proxied thumbnail for crawlers', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: URL) => Response.json(url.pathname.includes('page_assets') ? [
    { id: '20000000-0000-4000-8000-000000000001', thumbnail_480: true, thumbnail_960: true },
  ] : [flyer])))
  const response = await flyerPage({ request, env, params: { cidade: 'castro', slug: 'feira' } })
  const output = await response.text()
  expect(response.status).toBe(200)
  expect(output).toContain('<title>Feira &lt;Castro&gt; — ENCARTE</title>')
  expect(output).toContain('property="og:image" content="https://catalog.example/functions/v1/public-flyer-media?file=')
  expect(output).toContain('name="twitter:card" content="summary_large_image"')
  expect(output).toContain('"@type":"BreadcrumbList"')
})

it('serves a direct flyer and permits opening the checkout from the reader', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: URL) => Response.json(url.pathname.includes('page_assets') ? [] : [
    { ...flyer, description: null, supermarket_name: null, supermarket_slug: null },
  ])))
  const response = await flyerPage({ request, env, params: { cidade: 'castro', slug: 'feira' } })
  const output = await response.text()
  expect(response.status).toBe(200)
  expect(output).toContain('href="/castro">Ver encartes')
  expect(output).not.toContain('/mercado/null')
  expect(response.headers.get('Permissions-Policy')).toContain('camera=(self)')
  expect(response.headers.get('Content-Security-Policy')).toContain('https://world.openfoodfacts.org')
})

it('preserves the 410 status with a link to the supermarket', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: URL) => Response.json(url.pathname.endsWith('flyer_gone') ? true :
    url.pathname.endsWith('flyer_tombstone_market') ? 'mercado' : [])))
  const response = await flyerPage({ request, env, params: { cidade: 'castro', slug: 'feira' } })
  expect(response.status).toBe(410)
  expect(response.headers.get('X-Robots-Tag')).toContain('noindex')
  expect(await response.text()).toContain('href="/castro/mercado/mercado"')
})

it('lists only valid public entries and points robots at the sitemap', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: URL) => Response.json(url.pathname.endsWith('public_flyers_v') ? [
    { city_slug: 'castro', slug: 'vigente', valid_until: '2099-01-01T00:00:00Z' },
    { city_slug: 'castro', slug: 'vencido', valid_until: '2000-01-01T00:00:00Z' },
  ] : [])))
  const response = await sitemap({ request, env })
  expect(response.status).toBe(200)
  const xml = await response.text()
  expect(xml).toContain(origin + '/castro/encarte/vigente')
  expect(xml).not.toContain('vencido')
  expect(await robots({ request, env }).text()).toContain(origin + '/sitemap.xml')
})

