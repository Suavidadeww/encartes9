import { z } from 'zod'
import { cityCatalogCopy } from '../../src/features/public/city-catalog-copy.ts'

export type PublicEnv = { VITE_SUPABASE_URL?: string; VITE_SUPABASE_ANON_KEY?: string; VITE_SITE_URL?: string }
export type PagesContext = { request: Request; env: PublicEnv & { ASSETS: { fetch(request: Request): Promise<Response> } } }

export const slug = (value: string) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && value.length <= 180
export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]!
))
const text = (value: string, limit = 160) => value.replace(/\s+/g, ' ').trim().slice(0, limit)
const pagesHost = 'encartes9.pages.dev'
export function webRoot(env: PublicEnv, fallback: string) {
  const url = new URL(env.VITE_SITE_URL || fallback)
  return url.hostname.endsWith('.' + pagesHost) ? 'https://' + pagesHost : url.origin
}

export async function publicData<T>(env: PublicEnv, path: string, query: Record<string, string>, schema: z.ZodType<T>) {
  const { VITE_SUPABASE_URL: base, VITE_SUPABASE_ANON_KEY: key } = env
  if (!base || !key) throw new Error('Public catalog unavailable.')
  const url = new URL('/rest/v1/' + path, base)
  url.search = new URLSearchParams(query).toString()
  const headers: Record<string, string> = { apikey: key, Accept: 'application/json' }
  if (!key.startsWith('sb_publishable_')) headers.Authorization = 'Bearer ' + key
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(4500) })
  if (!response.ok) throw new Error('Public catalog unavailable.')
  return schema.parse(await response.json())
}

const market = z.object({
  name: z.string(), slug: z.string(), city_slug: z.string(), city_name: z.string(), state: z.string(),
  description: z.string().nullable(), phone: z.string().nullable(), address: z.string().nullable(),
})
export async function publicMarkets(env: PublicEnv) {
  return pages(env, 'public_supermarkets_v', 'name,slug,city_slug,city_name,state,description,phone,address', market, 'city_slug,slug')
}

export async function pages<T>(env: PublicEnv, table: string, select: string, schema: z.ZodType<T>, order: string) {
  const rows: T[] = []
  const batchSize = 250
  for (let offset = 0; offset < 50000; offset += batchSize) {
    const batch = await publicData(env, table, { select, order, offset: String(offset), limit: String(batchSize) }, z.array(schema))
    rows.push(...batch)
    if (batch.length < batchSize) break
  }
  return rows
}

type Meta = { title: string; description: string; path: string; image?: string; noindex?: boolean; structured?: object[]; preload?: { src: string; sourceSet: string } }
const head = '<!--encarte-seo-->'
export const flyerCoverSizes = '(min-width: 1280px) 285px, (min-width: 1024px) 23vw, (min-width: 768px) 31vw, 47vw'
const root = '<!--encarte-content-->'
const absolute = (origin: string, path: string) => new URL(path, origin).href
const jsonLd = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c')

export function htmlPage(template: string, origin: string, meta: Meta, body?: string) {
  const canonical = absolute(origin, meta.path)
  const description = text(meta.description)
  const image = meta.image ?? absolute(origin, '/og-image.png')
  const tag = (name: string, value: string, property = false) =>
    '<meta ' + (property ? 'property' : 'name') + '="' + name + '" content="' + escapeHtml(value) + '">'
  const lines = [
    '<title>' + escapeHtml(meta.title) + '</title>', tag('description', description),
    '<link rel="canonical" href="' + escapeHtml(canonical) + '">',
    ...Object.entries({ 'og:type': 'website', 'og:locale': 'pt_BR', 'og:site_name': 'ENCARTE', 'og:title': meta.title,
      'og:description': description, 'og:url': canonical, 'og:image': image }).map(([name, value]) => tag(name, value, true)),
    ...Object.entries({ 'twitter:card': 'summary_large_image', 'twitter:title': meta.title,
      'twitter:description': description, 'twitter:image': image }).map(([name, value]) => tag(name, value)),
    ...(meta.preload ? ['<link rel="preload" as="image" crossorigin href="' + escapeHtml(meta.preload.src) +
      '" imagesrcset="' + escapeHtml(meta.preload.sourceSet) + '" imagesizes="' + flyerCoverSizes + '" fetchpriority="high">'] : []),
    ...(meta.noindex ? [tag('robots', 'noindex, follow')] : []),
    ...(meta.structured?.length ? ['<script type="application/ld+json">' + jsonLd(meta.structured) + '</script>'] : []),
  ].join('\n    ')
  const replace = (source: string, marker: string, value: string) => {
    const start = source.indexOf(marker)
    const end = source.indexOf(marker, start + marker.length)
    return start >= 0 && end > start ? source.slice(0, start + marker.length) + value + source.slice(end) : source
  }
  return replace(replace(template, head, '\n    ' + lines + '\n    '), root, body ?? '')
}

export function staticBody(title: string, description: string, back = '/', label = 'Ver encartes', extra = '') {
  return '<main id="conteudo" class="public-content"><h1 class="public-title">' + escapeHtml(title) +
    '</h1><p>' + escapeHtml(description) + '</p>' + extra + '<p><a class="public-back-link" href="' +
    escapeHtml(back) + '">' + escapeHtml(label) + '</a></p></main>'
}

export function crumbs(origin: string, entries: [string, string][]) {
  return {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: entries.map(([name, path], index) => ({
      '@type': 'ListItem', position: index + 1, name, item: absolute(origin, path),
    })),
  }
}

export function homepage(origin: string) {
  const title = 'ENCARTE — Encartes de supermercados'
  const description = 'Encontre encartes vigentes de supermercados, encontre ofertas na sua cidade e abra o arquivo original.'
  const structured = [
    { '@context': 'https://schema.org', '@type': 'Organization', name: 'ENCARTE', url: origin, logo: absolute(origin, '/icons/icon-512.png') },
    { '@context': 'https://schema.org', '@type': 'WebSite', name: 'ENCARTE', url: origin, inLanguage: 'pt-BR' },
  ]
  return { title, description, path: '/', structured }
}

export function cityMetadata(origin: string, city: { name: string; state: string; slug: string }) {
  const copy = cityCatalogCopy(city)
  const path = '/' + city.slug
  return { ...copy, title: copy.title + ' — ENCARTE', path,
    structured: [crumbs(origin, [['ENCARTE', '/'], [city.name + ', ' + city.state, path]])] }
}

export function marketMetadata(origin: string, item: z.infer<typeof market>) {
  const path = '/' + item.city_slug + '/mercado/' + item.slug
  const description = item.description || 'Confira os encartes do ' + item.name + ' em ' + item.city_name + ', ' + item.state + '.'
  const structured = [
    { '@context': 'https://schema.org', '@type': 'GroceryStore', name: item.name, url: absolute(origin, path),
      address: { '@type': 'PostalAddress', streetAddress: item.address || undefined, addressLocality: item.city_name,
        addressRegion: item.state, addressCountry: 'BR' }, telephone: item.phone || undefined },
    crumbs(origin, [['ENCARTE', '/'], [item.city_name, '/' + item.city_slug], [item.name, path]]),
  ]
  return { title: item.name + ' — ENCARTE', description, path, structured }
}

