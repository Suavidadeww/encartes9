import { z } from 'zod'
import { escapeHtml, pages, slug, webRoot } from './_shared/seo'
import type { PagesContext } from './_shared/seo'

export async function onRequestGet({ request, env }: PagesContext) {
  const origin = webRoot(env, request.url)
  const headers = { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=60' }
  const city = z.object({ slug: z.string() })
  const entry = z.object({ city_slug: z.string(), slug: z.string() })
  try {
    const [cities, markets, flyers] = await Promise.all([
      pages(env, 'cities', 'slug', city, 'slug'),
      pages(env, 'public_supermarkets_v', 'city_slug,slug', entry, 'city_slug,slug'),
      pages(env, 'public_flyers_v', 'city_slug,slug,valid_until', entry.extend({ valid_until: z.string() }), 'city_slug,slug'),
    ])
    const paths = new Set(['/', '/privacidade', '/termos', '/cookies', '/contato'])
    for (const item of cities) if (slug(item.slug)) paths.add('/' + item.slug)
    for (const item of markets) if (slug(item.city_slug) && slug(item.slug)) paths.add('/' + item.city_slug + '/mercado/' + item.slug)
    for (const item of flyers) if (slug(item.city_slug) && slug(item.slug) && Date.parse(item.valid_until) > Date.now()) {
      paths.add('/' + item.city_slug + '/encarte/' + item.slug)
    }
    const xml = Array.from(paths).slice(0, 50000).map(path => '<url><loc>' + escapeHtml(new URL(path, origin).href) + '</loc></url>')
    return new Response('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
      xml.join('\n') + '</urlset>\n', { headers })
  } catch {
    return new Response('Sitemap temporariamente indisponível.', { status: 503, headers: { 'Cache-Control': 'no-store' } })
  }
}

