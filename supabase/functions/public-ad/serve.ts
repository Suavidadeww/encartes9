import { z } from 'npm:zod@4.6.7'
import { cleanSource } from '../_shared/stat-privacy.ts'

type Campaign = {
  destination_url: string
  mobile_banner_path: string | null
  desktop_banner_path: string | null
}
type Asset = { body: ReadableStream<Uint8Array>; mime: string }
type Dependencies = {
  resolve: (campaign: string) => Promise<Campaign | null>
  read: (path: string) => Promise<Asset | null>
  record: (campaign: string, key: string, source: string | null, request: Request, session: string) => Promise<void>
  secret: () => string | undefined
  now?: () => number
}
const headers = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
}
const validId = z.uuid()
const imageMime = /^(image\/(?:jpeg|png|webp))$/

async function dedupKey(secret: string, session: string, campaign: string, now: number) {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const window = Math.floor(now / (30 * 60_000))
  const value = await crypto.subtle.sign('HMAC', key, encoder.encode(JSON.stringify([session, campaign, window])))
  return Array.from(new Uint8Array(value), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function publicAdHandler({ resolve, read, record, secret, now = Date.now }: Dependencies) {
  return async (request: Request) => {
    if (request.method !== 'GET') return new Response(null, { status: 405, headers })
    const params = new URL(request.url).searchParams
    const id = validId.safeParse(params.get('campaign'))
    const action = params.get('action')
    if (!id.success || !['click', 'desktop', 'mobile'].includes(action ?? '')) {
      return new Response(null, { status: 400, headers })
    }
    try {
      const campaign = await resolve(id.data)
      if (!campaign) return new Response(null, { status: 404, headers })
      if (action === 'click') {
        const target = new URL(campaign.destination_url)
        if (!['https:', 'http:'].includes(target.protocol) || target.username || target.password) {
          return new Response(null, { status: 404, headers })
        }
        const session = validId.safeParse(params.get('session'))
        const token = secret()
        const source = params.get('source')?.trim() ?? ''
        const fetchMode = request.headers.get('Sec-Fetch-Mode')
        const speculative = ['Sec-Purpose', 'Purpose'].some(name => /prefetch|prerender/i.test(request.headers.get(name) ?? ''))
        if (session.success && token && (!fetchMode || fetchMode === 'navigate') && !speculative) {
          const key = await dedupKey(token, session.data, id.data, now())
          await record(id.data, key, cleanSource(source), request, session.data).catch(() => undefined)
        }
        return new Response(null, { status: 302, headers: { ...headers, Location: target.href } })
      }
      const path = action === 'mobile'
        ? campaign.mobile_banner_path ?? campaign.desktop_banner_path
        : campaign.desktop_banner_path ?? campaign.mobile_banner_path
      if (!path) return new Response(null, { status: 404, headers })
      const asset = await read(path)
      if (!asset) return new Response(null, { status: 404, headers })
      if (!imageMime.test(asset.mime)) {
        await asset.body.cancel()
        return new Response(null, { status: 404, headers })
      }
      return new Response(asset.body, { headers: { ...headers, 'Content-Type': asset.mime } })
    } catch {
      return new Response(null, { status: 503, headers })
    }
  }
}

