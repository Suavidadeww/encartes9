import { z } from 'zod'
import { crumbs, escapeHtml, htmlPage, publicData, slug, staticBody, webRoot } from '../../_shared/seo'
import type { PagesContext } from '../../_shared/seo'

const row = z.object({
  id: z.uuid(), title: z.string(), description: z.string().nullable(), valid_until: z.string(),
  supermarket_name: z.string().nullable(), supermarket_slug: z.string().nullable(),
})
const asset = z.object({ id: z.uuid(), thumbnail_480: z.boolean(), thumbnail_960: z.boolean() })

export async function onRequestGet({ request, env, params }: PagesContext & { params: Record<string, string> }) {
  const city = params.cidade
  const name = params.slug
  const origin = webRoot(env, request.url)
  const path = slug(city) && slug(name) ? '/' + city + '/encarte/' + name : '/'
  const assetResponse = await env.ASSETS.fetch(new Request(new URL('/index.html', request.url)))
  const template = await assetResponse.text()
  const headers = new Headers({
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
  })
  const vendor = 'https://*.googlesyndication.com https://*.doubleclick.net https://*.google.com'
  const dataOrigin = env.VITE_SUPABASE_URL ? new URL(env.VITE_SUPABASE_URL).origin : ''
  headers.set('Content-Security-Policy', assetResponse.headers.get('Content-Security-Policy') ??
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://pagead2.googlesyndication.com https://www.googletagservices.com https://adservice.google.com https://tpc.googlesyndication.com; style-src 'self'; " +
    "img-src 'self' data: blob: " + dataOrigin + ' ' + vendor + "; font-src 'self'; media-src 'self' blob:; connect-src 'self' https://world.openfoodfacts.org " + dataOrigin + ' ' + vendor +
    "; frame-src " + vendor + "; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")
  const unavailable = (status: number, title: string, description: string, market?: string) => {
    const link = slug(city) ? '/' + city + (market && slug(market) ? '/mercado/' + market : '') : '/'
    const blocked = new Headers(headers)
    blocked.set('X-Robots-Tag', 'noindex, follow')
    return new Response(htmlPage(template, origin, { title: title + ' — ENCARTE', description, path, noindex: true },
      staticBody(title, description, link, market ? 'Ver supermercado' : 'Ver encartes')), { status, headers: blocked })
  }

  if (!slug(city) || !slug(name)) return unavailable(404, 'Encarte não encontrado', 'Confira o catálogo da sua cidade.')
  try {
    const [flyer] = await publicData(env, 'public_flyers_v', {
      city_slug: 'eq.' + city, slug: 'eq.' + name, limit: '1',
      select: 'id,title,description,valid_until,supermarket_name,supermarket_slug',
    }, z.array(row))
    if (!flyer || Date.parse(flyer.valid_until) <= Date.now()) {
      const [gone, market] = await Promise.all([
        publicData(env, 'rpc/flyer_gone', { city_slug: city, flyer_slug: name }, z.boolean()),
        publicData(env, 'rpc/flyer_tombstone_market', { target_city: city, target_slug: name }, z.string().nullable()),
      ])
      return gone || flyer ? unavailable(410, 'Encarte vencido ou removido', 'Veja os encartes vigentes na sua região.', market ?? flyer?.supermarket_slug ?? undefined)
        : unavailable(404, 'Encarte não encontrado', 'Confira o catálogo da sua cidade.')
    }
    const [cover] = await publicData(env, 'public_flyer_page_assets_v', {
      flyer_id: 'eq.' + flyer.id, order: 'sort_order,id', limit: '1', select: 'id,thumbnail_480,thumbnail_960',
    }, z.array(asset))
    let image: string | undefined
    if (cover && (cover.thumbnail_960 || cover.thumbnail_480)) {
      const url = new URL('/functions/v1/public-flyer-media', env.VITE_SUPABASE_URL)
      url.search = new URLSearchParams({ file: cover.id, variant: cover.thumbnail_960 ? '960' : '480' }).toString()
      image = url.href
    }
    const backPath = flyer.supermarket_slug ? '/' + city + '/mercado/' + flyer.supermarket_slug : '/' + city
    const backLabel = flyer.supermarket_name ?? 'Ver encartes'
    const description = flyer.description || (flyer.supermarket_name
      ? 'Confira o encarte do ' + flyer.supermarket_name + ' e a validade das ofertas no ENCARTE.'
      : 'Confira o encarte e a validade das ofertas no ENCARTE.')
    const navigation: [string, string][] = [['ENCARTE', '/']]
    if (flyer.supermarket_name && flyer.supermarket_slug) navigation.push([flyer.supermarket_name, backPath])
    navigation.push([flyer.title, path])
    const meta = {
      title: flyer.title + ' — ENCARTE', description, path, image,
      structured: [crumbs(origin, navigation)],
    }
    const date = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' }).format(new Date(flyer.valid_until))
    return new Response(htmlPage(template, origin, meta,
      staticBody(flyer.title, description, backPath, backLabel, '<p>Válido até ' + escapeHtml(date) + '</p>')), { headers })
  } catch {
    return unavailable(503, 'Catálogo temporariamente indisponível', 'Tente abrir o encarte novamente em instantes.')
  }
}

