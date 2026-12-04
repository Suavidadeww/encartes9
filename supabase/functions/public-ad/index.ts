import { serviceClient } from '../_shared/http.ts'
import { rateBucket, signingKey } from '../_shared/stat-privacy.ts'
import { publicAdHandler } from './serve.ts'

Deno.serve(publicAdHandler({
  async resolve(campaign) {
    const { data, error } = await serviceClient().rpc('resolve_ad_campaign', { target: campaign }).maybeSingle()
    if (error) throw error
    return data as { destination_url: string; mobile_banner_path: string | null; desktop_banner_path: string | null } | null
  },
  async read(path) {
    const { data, error } = await serviceClient().storage.from('ad-assets-private').createSignedUrl(path, 60)
    if (error || !data?.signedUrl) return null
    const response = await fetch(data.signedUrl, { redirect: 'error', signal: AbortSignal.timeout(15_000) })
    const mime = response.headers.get('Content-Type')
    if (!response.ok || !response.body || !mime) {
      await response.body?.cancel()
      return null
    }
    return { body: response.body, mime }
  },
  async record(campaign, key, source, request, session) {
    const secret = Deno.env.get('ENCARTE_AD_CLICK_SECRET')
    if (!secret) return
    const bucket = await rateBucket(await signingKey(secret), request, session, Date.now())
    const { error } = await serviceClient().rpc('record_limited_ad_click', {
      target: campaign, event_key: key, event_source: source, bucket,
    })
    if (error) throw error
  },
  secret: () => Deno.env.get('ENCARTE_AD_CLICK_SECRET'),
}))

