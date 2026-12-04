import { z } from 'npm:zod@4.6.7'
import { extensions } from '../_shared/file-signature.ts'
import type { FlyerMime } from '../_shared/file-signature.ts'

const inputSchema = z.object({ file: z.uuid(), variant: z.enum(['480', '960', 'original']) })
const responseHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range',
  'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Range, Content-Length, X-Encarte-Valid-Until',
  'Cache-Control': 'no-store',
  'CDN-Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
}
const empty = (status: number) => new Response(null, { status, headers: responseHeaders })
type Variant = z.infer<typeof inputSchema>['variant']
type Resolve = (file: string, variant: Variant) => Promise<{ url: string; mime: FlyerMime; validUntil?: string } | null>

export function publicMediaHandler(resolve: Resolve, fetchMedia = fetch) {
  return async (request: Request) => {
    if (request.method === 'OPTIONS') return empty(204)
    if (request.method !== 'GET' && request.method !== 'HEAD') return empty(405)
    const params = new URL(request.url).searchParams
    const input = inputSchema.safeParse({ file: params.get('file'), variant: params.get('variant') })
    if (!input.success) return empty(400)
    const range = request.headers.get('Range')
    if (range && !/^bytes=(?:\d{1,15}-\d{0,15}|-\d{1,15})$/.test(range)) return empty(416)

    try {
      const asset = await resolve(input.data.file, input.data.variant)
      if (!asset) return empty(404)
      const upstream = await fetchMedia(asset.url, {
        method: request.method,
        headers: range ? { Range: range } : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(45000),
      })
      const headers = new Headers(responseHeaders)
      for (const name of ['Accept-Ranges', 'Content-Range', 'Content-Length']) {
        const value = upstream.headers.get(name)
        if (value) headers.set(name, value)
      }
      if (upstream.status === 416) {
        await upstream.body?.cancel()
        headers.delete('Content-Length')
        return new Response(null, { status: 416, headers })
      }
      if (upstream.status !== 200 && upstream.status !== 206) {
        await upstream.body?.cancel()
        return empty(upstream.status === 404 || upstream.status === 400 ? 404 : 503)
      }
      if (asset.validUntil) headers.set('X-Encarte-Valid-Until', asset.validUntil)
      headers.set('Content-Type', asset.mime)
      headers.set('Content-Disposition', `inline; filename="encarte.${extensions[asset.mime]}"`)
      return new Response(upstream.body, { status: upstream.status, headers })
    } catch {
      return empty(503)
    }
  }
}
