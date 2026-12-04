import type { Connect, Plugin } from 'vite'
import { onRequest } from '../functions/ads.txt.ts'

export function adsTxt(env: Record<string, string>): Plugin {
  const mount = (server: { middlewares: Connect.Server }) => {
    server.middlewares.use((request, response, next) => {
      if (request.url?.split('?')[0] !== '/ads.txt') { next(); return }
      void onRequest({ request: new Request('http://localhost/ads.txt', { method: request.method }), env }).then(async result => {
        response.writeHead(result.status, Object.fromEntries(result.headers))
        response.end(await result.text())
      }, next)
    })
  }
  return { name: 'encarte-ads-txt', configureServer: mount, configurePreviewServer: mount }
}

