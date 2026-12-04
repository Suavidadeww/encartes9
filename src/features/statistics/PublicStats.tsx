import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { getAnonymousSession, usePublicAds } from '../ads/usePublicAds'
import { catalogConfigured } from '../public/catalog-api'

function sourceLabel(value: string | null) {
  return value && value.length <= 64 ? value : undefined
}

function referrerHost() {
  if (!document.referrer) return
  try {
    const origin = new URL(document.referrer)
    return origin.origin === window.location.origin ? undefined : sourceLabel(origin.hostname)
  } catch { return undefined }
}

export function PublicStats({ flyer }: { flyer?: string }) {
  const { consent } = usePublicAds()
  const { pathname } = useLocation()
  const allowed = catalogConfigured && consent?.analytics === true
  useEffect(() => {
    if (!allowed || !navigator.onLine) return
    const session = getAnonymousSession('analytics')
    if (!session) return
    const controller = new AbortController()
    const params = new URLSearchParams(window.location.search)
    const source = sourceLabel(params.get('utm_source')) ?? (params.get('source') === 'pwa' || matchMedia('(display-mode: standalone)').matches ? 'pwa' : undefined)
    const url = new URL('/functions/v1/public-stat', import.meta.env.VITE_SUPABASE_URL)
    void fetch(url, {
      method: 'POST', credentials: 'omit', signal: controller.signal, referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({ path: pathname.replace(/\/+$/, '') || '/', session, source, referrer: referrerHost(), flyer }),
    }).catch(() => undefined)
    return () => controller.abort()
  }, [allowed, pathname, flyer])
  return null
}

