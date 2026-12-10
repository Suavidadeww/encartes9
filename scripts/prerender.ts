import { z } from 'zod'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { Plugin } from 'vite'
import { cityMetadata, escapeHtml, homepage, pages, publicData, htmlPage, marketMetadata, publicMarkets, slug, staticBody, webRoot } from '../functions/_shared/seo.ts'
import type { PublicEnv } from '../functions/_shared/seo.ts'

const staticPages = [
  { path: '/privacidade', title: 'Privacidade', description: 'Saiba como o ENCARTE trata preferências e estatísticas opcionais.',
    body: 'A consulta de encartes pode ser feita sem conta. As preferências de privacidade podem ser alteradas pelo rodapé.' },
  { path: '/termos', title: 'Termos de uso', description: 'Conheça as condições de consulta dos encartes.',
    body: 'Consulte os preços, locais e condições no arquivo original publicado pelo supermercado.' },
  { path: '/cookies', title: 'Cookies', description: 'Saiba como o navegador guarda suas preferências.',
    body: 'Você pode escolher sua cidade e rever o consentimento para publicidade e estatísticas pelo rodapé.' },
  { path: '/contato', title: 'Contato', description: 'Veja o canal de contato do ENCARTE.', body: 'Abra o site para consultar o canal de contato.' },
  { path: '/offline', title: 'Você está offline', description: 'Volte ao catálogo para conferir o conteúdo salvo.',
    body: 'Você pode abrir encartes salvos dentro da validade. Reconecte-se para consultar as ofertas mais recentes.', noindex: true },
]

export function prerender(env: PublicEnv): Plugin {
  let directory: string
  return {
    name: 'encarte-prerender',
    apply: 'build',
    configResolved(config) { directory = resolve(config.root, config.build.outDir) },
    async writeBundle() {
      const template = await readFile(join(directory, 'index.html'), 'utf8')
      const origin = webRoot(env, 'http://localhost:4173')
      async function save(path: string, content: string) {
        const output = join(directory, path === '/' ? 'index.html' : path === '/offline' ? 'offline/index.html' : path + '.html')
        await mkdir(dirname(output), { recursive: true })
        await writeFile(output, content, 'utf8')
      }
      const enabled = env.VITE_SUPABASE_URL && env.VITE_SUPABASE_ANON_KEY && process.env.ENCARTE_SKIP_MARKET_PRERENDER !== '1'
      const [markets, cities] = enabled ? await Promise.all([
        publicMarkets(env),
        pages(env, 'cities', 'id,slug,name,state,is_default', z.object({
          id: z.uuid(), slug: z.string(), name: z.string(), state: z.string(), is_default: z.boolean(),
        }), 'name,state,id'),
      ]) : [[], []]
      const base = cities.length ? template.replace('<div id="root">', '<div id="root" data-cities="' + escapeHtml(JSON.stringify(cities)) + '">')
        : template
      const home = homepage(origin)
      const defaultCity = cities.find(city => city.is_default) ?? cities[0]
      const covers = z.array(z.object({
        cover_id: z.uuid().nullable(), cover_width: z.number().nullable(), thumbnail_480: z.boolean().nullable(), thumbnail_960: z.boolean().nullable(),
      }))
      const [first] = defaultCity ? await publicData(env, 'rpc/flyer_catalog_page',
        { target_city: defaultCity.slug, page_offset: '0' }, covers) : []
      const preloaded = first?.cover_id && first.cover_width && (first.thumbnail_480 || first.thumbnail_960) ? (() => {
        const size = (width: 480 | 960) => {
          const url = new URL('/functions/v1/public-flyer-media', env.VITE_SUPABASE_URL)
          url.search = new URLSearchParams({ file: first.cover_id!, variant: String(width) }).toString()
          return url.href
        }
        const src = size(first.thumbnail_480 ? 480 : 960)
        const sourceSet = first.thumbnail_480 && first.thumbnail_960 ? Array.from(new Map([
          [Math.min(480, first.cover_width!), size(480)], [Math.min(960, first.cover_width!), size(960)],
        ]), ([width, url]) => url + ' ' + width + 'w').join(', ') : ''
        return { src, sourceSet }
      })() : undefined
      const cityLinks = cities.filter(city => slug(city.slug)).map(city =>
        '<li><a class="public-back-link" href="/' + city.slug + '">Encartes em ' + escapeHtml(city.name + ', ' + city.state) + '</a></li>')
      const homeLinks = cityLinks.length ? '<ul aria-label="Cidades com encartes">' + cityLinks.join('') + '</ul>' : ''
      await save('/', htmlPage(base, origin, { ...home, preload: preloaded }, staticBody(home.title, home.description, '/', 'Ver encartes', homeLinks)))
      for (const city of cities) {
        if (!slug(city.slug)) continue
        const meta = cityMetadata(origin, city)
        const marketLinks = markets.filter(market => market.city_slug === city.slug && slug(market.slug)).map(market =>
          '<li><a class="public-back-link" href="' + meta.path + '/mercado/' + market.slug + '">' + escapeHtml(market.name) + '</a></li>')
        const extra = marketLinks.length ? '<h2 class="public-subtitle">Supermercados em ' + escapeHtml(city.name) + '</h2><ul>' + marketLinks.join('') + '</ul>' : ''
        await save(meta.path, htmlPage(base, origin, meta, staticBody(meta.heading, meta.description, '/', 'Página inicial', extra)))
      }
      for (const item of staticPages) {
        await save(item.path, htmlPage(base, origin, { ...item, title: item.title + ' — ENCARTE' }, staticBody(item.title, item.body)))
      }
      for (const market of markets) {
        if (!slug(market.city_slug) || !slug(market.slug)) continue
        const meta = marketMetadata(origin, market)
        await save(meta.path, htmlPage(base, origin, meta, staticBody(market.name, meta.description, '/' + market.city_slug)))
      }
    },
  }
}

