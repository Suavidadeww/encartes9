import { webRoot } from './_shared/seo'
import type { PagesContext } from './_shared/seo'

export function onRequestGet({ request, env }: PagesContext) {
  return new Response('User-agent: *\nDisallow: /admin\nDisallow: /offline\nSitemap: ' + webRoot(env, request.url) + '/sitemap.xml\n',
    { headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
}

