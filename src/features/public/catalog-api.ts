import * as z from 'zod/mini'

const city = z.object({ id: z.uuid(), slug: z.string(), name: z.string(), state: z.string(), is_default: z.boolean() })
const category = z.object({ slug: z.string(), name: z.string() })
const flyer = z.object({
  id: z.uuid(), slug: z.string(), title: z.string(), valid_until: z.string(), city_slug: z.string(),
  supermarket_slug: z.nullable(z.string()), supermarket_name: z.nullable(z.string()),
  category_name: z.nullable(z.string()), page_count: z.number(),
  cover_id: z.nullable(z.uuid()), cover_mime_type: z.nullable(z.string()),
  cover_width: z.nullable(z.number()), cover_height: z.nullable(z.number()),
  thumbnail_480: z.nullable(z.boolean()), thumbnail_960: z.nullable(z.boolean()),
})
const market = z.object({
  id: z.optional(z.uuid()),
  slug: z.string(), name: z.string(), city_slug: z.string(), city_name: z.string(), state: z.string(),
  address: z.nullable(z.string()), phone: z.nullable(z.string()), whatsapp: z.nullable(z.string()),
  website_url: z.nullable(z.string()), description: z.nullable(z.string()),
})
const flyerDetail = z.object({
  id: z.uuid(), slug: z.string(), title: z.string(), description: z.nullable(z.string()), valid_until: z.string(),
  city_slug: z.string(), supermarket_slug: z.nullable(z.string()), supermarket_name: z.nullable(z.string()),
})
const pageAsset = z.object({
  id: z.uuid(), mime_type: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  page_count: z.number(), width: z.number(), height: z.number(),
  thumbnail_480: z.boolean(), thumbnail_960: z.boolean(),
})

export type PublicFlyerFile = z.infer<typeof pageAsset>
export type City = z.infer<typeof city>
export type Category = z.infer<typeof category>
export type CatalogFlyer = z.infer<typeof flyer>
export const pageSize = 12

const baseUrl = import.meta.env.VITE_SUPABASE_URL?.trim()
const publishable = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim()
export const catalogConfigured = Boolean(baseUrl && publishable)

export function mediaUrl(id: string, variant: '480' | '960' | 'original', reader = false) {
  const url = new URL('/functions/v1/public-flyer-media', baseUrl)
  url.search = new URLSearchParams({ file: id, variant }).toString()
  if (reader) url.searchParams.set('reader', '1')
  return url.href
}

export async function getPublicData<T>(
  route: string, params: Record<string, string>, schema: z.ZodMiniType<T>, signal?: AbortSignal,
) {
  if (!baseUrl || !publishable) throw new Error('O catálogo ainda não está configurado.')
  const url = new URL('/rest/v1/' + route, baseUrl)
  url.search = new URLSearchParams(params).toString()
  const headers: Record<string, string> = { apikey: publishable, Accept: 'application/json' }
  if (!publishable.startsWith('sb_publishable_')) headers.Authorization = `Bearer ${publishable}`
  const data = await fetch(url, { headers, signal, cache: 'no-store', credentials: 'omit' })
  if (!data.ok) throw new Error('Não foi possível carregar o catálogo.')
  return schema.parse(await data.json())
}

export function prerenderedCities() {
  try {
    const seed = document.getElementById('root')?.dataset.cities
    return seed ? z.array(city).parse(JSON.parse(seed)) : undefined
  } catch { return undefined }
}

export async function loadCities(signal?: AbortSignal) {
  const cities: City[] = []
  const batchSize = 500
  for (let offset = 0; ; offset += batchSize) {
    const batch = await getPublicData('cities', {
      select: 'id,slug,name,state,is_default', order: 'name.asc,state.asc,id.asc',
      limit: String(batchSize), offset: String(offset),
    }, z.array(city), signal)
    cities.push(...batch)
    if (batch.length < batchSize) return cities
  }
}

export function loadCategories(signal?: AbortSignal) {
  return getPublicData('categories', { select: 'slug,name', order: 'sort_order.asc,name.asc,id.asc' }, z.array(category), signal)
}

export async function loadCatalog(input: {
  city: string; category?: string; term?: string; market?: string; page?: number
}, signal?: AbortSignal) {
  const rows = await getPublicData('rpc/flyer_catalog_page', {
    target_city: input.city, target_category: input.category ?? '', search_term: input.term ?? '',
    target_market: input.market ?? '', page_offset: String(((input.page ?? 1) - 1) * pageSize),
  }, z.array(flyer), signal)
  return { rows: rows.slice(0, pageSize), hasMore: rows.length > pageSize }
}

export function loadCityMarkets(citySlug: string, signal?: AbortSignal) {
  return getPublicData('public_supermarkets_v', {
    city_slug: 'eq.' + citySlug, select: 'slug,name', order: 'name.asc,slug.asc',
  }, z.array(z.object({ slug: z.string(), name: z.string() })), signal)
}

export async function loadMarket(citySlug: string, slug: string, signal?: AbortSignal) {
  const rows = await getPublicData('public_supermarkets_v', {
    city_slug: `eq.${citySlug}`, slug: `eq.${slug}`, limit: '1',
    select: 'id,slug,name,city_slug,city_name,state,address,phone,whatsapp,website_url,description',
  }, z.array(market), signal)
  return rows[0] ?? null
}

export function loadCommercialProfile(marketId: string, signal?: AbortSignal) {
  return getPublicData('rpc/public_market_commercial', { target: marketId }, z.nullable(z.object({
    commercial_page: z.boolean(), commercial_text: z.nullable(z.string()),
  })), signal)
}

export async function loadFlyer(citySlug: string, slug: string, signal?: AbortSignal) {
  const rows = await getPublicData('public_flyers_v', {
    city_slug: `eq.${citySlug}`, slug: `eq.${slug}`, limit: '1',
    select: 'id,slug,title,description,valid_until,city_slug,supermarket_slug,supermarket_name',
  }, z.array(flyerDetail), signal)
  const record = rows[0]
  if (!record) {
    const gone = await getPublicData('rpc/flyer_gone', { city_slug: citySlug, flyer_slug: slug }, z.boolean(), signal)
    const market = gone ? await getPublicData('rpc/flyer_tombstone_market', { target_city: citySlug, target_slug: slug },
      z.nullable(z.string()), signal).catch(() => null) : null
    return { record: null, gone, market }
  }
  const files = await getPublicData('public_flyer_page_assets_v', {
    flyer_id: `eq.${record.id}`, order: 'sort_order.asc,id.asc', select: 'id,mime_type,page_count,width,height,thumbnail_480,thumbnail_960',
  }, z.array(pageAsset), signal)
  return { record, files }
}

export function loadContact(signal?: AbortSignal) {
  return getPublicData('rpc/public_contact_email', {}, z.nullable(z.string()), signal)
}
