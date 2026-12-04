import { useEffect, useRef } from 'react'
import type { MouseEvent } from 'react'
import type { AdPosition } from './ad-config'
import { campaignUrl } from './ad-public-api'
import type { PublicCampaign } from './ad-public-api'
import { getAnonymousSession, usePublicAds } from './usePublicAds'
import './ads.css'

type AdScriptWindow = Window & { adsbygoogle?: Record<string, never>[] }

function Adsense({ publisher, slot }: { publisher: string; slot: string }) {
  const unit = useRef<HTMLModElement>(null)
  useEffect(() => {
    const element = unit.current
    if (!element || element.dataset.requested || !element.offsetWidth) return
    const client = 'ca-' + publisher
    if (!document.querySelector('script[data-encarte-adsense]')) {
      const script = document.createElement('script')
      const source = new URL('https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js')
      source.searchParams.set('client', client)
      script.src = source.href
      script.dataset.encarteAdsense = 'true'
      script.async = true
      script.crossOrigin = 'anonymous'
      document.head.append(script)
    }
    const runtime: AdScriptWindow = window
    try {
      element.dataset.requested = 'true'
      const queue = runtime.adsbygoogle ??= []
      queue.push({})
    } catch { /* An unavailable Google unit leaves its reserved space in place. */ }
  }, [publisher, slot])

  return (
    <aside className="ad-space" aria-label="Publicidade">
      <span className="ad-label">Publicidade</span>
      <ins ref={unit} className="adsbygoogle ad-unit" data-ad-client={'ca-' + publisher} data-ad-slot={slot}
        data-ad-format="horizontal" data-full-width-responsive="true" />
    </aside>
  )
}

function SponsoredBanner({ campaign, measure }: { campaign: PublicCampaign; measure: boolean }) {
  const click = campaignUrl(campaign.id, 'click')
  function setClickContext(event: MouseEvent<HTMLAnchorElement>) {
    if (!measure || !event.isTrusted) return
    const session = getAnonymousSession('clicks')
    if (!session) return
    const url = new URL(click)
    url.searchParams.set('session', session)
    const source = new URLSearchParams(window.location.search).get('utm_source')
      ?? document.referrer.match(/^https?:\/\/([^/:]+)/i)?.[1]
    if (source && /^[\p{L}\p{N} _.-]{1,80}$/u.test(source)) url.searchParams.set('source', source)
    const link = event.currentTarget
    link.href = url.href
    window.setTimeout(() => { link.href = click.href }, 0)
  }

  return (
    <aside className="sponsored-space" aria-label={'Patrocinado: ' + campaign.name}>
      <span className="ad-label">Patrocinado</span>
      <a href={click.href} target="_blank" rel="sponsored noopener" referrerPolicy="no-referrer"
        onClick={setClickContext} onAuxClick={event => { if (event.button === 1) setClickContext(event) }}>
        <picture>
          <source media="(max-width: 639px)" srcSet={campaignUrl(campaign.id, 'mobile').href} />
          <img src={campaignUrl(campaign.id, 'desktop').href} alt={campaign.name} loading="lazy" decoding="async" />
        </picture>
      </a>
    </aside>
  )
}

export function AdPlacements({ position, index }: { position: AdPosition; index?: number }) {
  const { config, campaigns, consent } = usePublicAds()
  const google = config?.enabled && config.placements.find(item => item.position === position && item.enabled)
  const atGoogle = position !== 'between_flyers' || (index !== undefined && index % (config?.interval ?? 4) === 0)
  const atSponsored = position !== 'between_flyers' || index === 4
  const sponsored = atSponsored ? campaigns.filter(campaign => campaign.position === position) : []
  if ((!google || !atGoogle) && !sponsored.length) return null
  return (
    <div className="ad-placements">
      {sponsored.map(campaign => <SponsoredBanner key={campaign.id} campaign={campaign} measure={Boolean(consent?.clicks)} />)}
      {google && atGoogle && (consent?.google ? (
        <Adsense key={config.publisher_id + '/' + google.slot_id} publisher={config.publisher_id} slot={google.slot_id} />
      ) : !consent ? <div className="ad-space" aria-hidden="true" /> : null)}
    </div>
  )
}

