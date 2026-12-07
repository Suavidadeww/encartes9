import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import type { ReactNode } from 'react'
import { catalogConfigured } from '../public/catalog-api'
import { CatalogDialog } from '../catalog/CatalogDialog'
import { loadAdConfig, loadCampaigns } from './ad-public-api'
import { clearUnusedSessions, PublicAds, readConsent, saveConsent } from './usePublicAds'
import type { Consent } from './usePublicAds'

function Preferences({ value, onSave, onClose }: {
  value: Consent | null; onSave: (value: Consent) => void; onClose: () => void
}) {
  return (
    <CatalogDialog title="Preferências de privacidade" onClose={onClose}>
      <form className="space-y-4" onSubmit={event => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        onSave({ google: fields.has('google'), clicks: fields.has('clicks'), analytics: fields.has('analytics') })
      }}>
        <p>Escolha quais recursos opcionais podem ser usados neste navegador.</p>
        <label className="flex min-h-11 items-start gap-2">
          <input className="mt-1" type="checkbox" name="google" defaultChecked={value?.google} />
          <span><strong className="block">Anúncios do Google</strong>Permite carregar o AdSense, que pode usar cookies.</span>
        </label>
        <label className="flex min-h-11 items-start gap-2">
          <input className="mt-1" type="checkbox" name="clicks" defaultChecked={value?.clicks} />
          <span><strong className="block">Cliques em patrocinadores</strong>Permite contar cliques com um identificador temporário desta sessão.</span>
        </label>
        <label className="flex min-h-11 items-start gap-2">
          <input className="mt-1" type="checkbox" name="analytics" defaultChecked={value?.analytics} />
          <span><strong className="block">Estatísticas de uso</strong>Permite contar visitas e leituras de encartes com um identificador temporário.</span>
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="public-button public-button-primary">Salvar escolhas</button>
          <button type="button" className="public-button" onClick={onClose}>Fechar</button>
        </div>
      </form>
    </CatalogDialog>
  )
}

export function AdConsent({ children, active = true }: { children: ReactNode; active?: boolean }) {
  const [consent, setConsent] = useState(readConsent)
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState(Date.now)
  const config = useQuery({
    queryKey: ['public-ad-config'], queryFn: ({ signal }) => loadAdConfig(signal),
    enabled: active && catalogConfigured, staleTime: 60_000, refetchInterval: 60_000, retry: false,
  })
  const campaigns = useQuery({
    queryKey: ['public-ad-campaigns'], queryFn: ({ signal }) => loadCampaigns(signal),
    enabled: active && catalogConfigured, staleTime: 30_000, refetchInterval: 60_000, retry: false,
  })

  useEffect(() => {
    const next = Math.min(...(campaigns.data ?? []).map(campaign => Date.parse(campaign.ends_at)).filter(date => date >= now))
    if (!Number.isFinite(next)) return
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(Math.max(next - Date.now() + 20, 20), 2_147_483_647))
    return () => window.clearTimeout(timer)
  }, [campaigns.data, now])

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key !== 'encarte.publicidade.v1' && event.key !== null) return
      const latest = readConsent()
      clearUnusedSessions(latest)
      setConsent(latest)
      if (!latest?.google && document.querySelector('script[data-encarte-adsense]')) window.location.reload()
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])

  function choose(value: Consent) {
    saveConsent(value)
    setConsent(value)
    setOpen(false)
    if (!value.google && document.querySelector('script[data-encarte-adsense]')) window.location.reload()
  }

  const visible = (campaigns.data ?? []).filter(campaign => Date.parse(campaign.ends_at) >= now)
  const ask = active && !consent && Boolean(catalogConfigured || config.data?.enabled || visible.length)
  const refuse = () => choose({ google: false, clicks: false, analytics: false })

  return (
    <PublicAds.Provider value={{ config: config.data, campaigns: visible, consent, openPreferences: () => setOpen(true) }}>
      {ask && (
        <section className="public-container ad-consent" aria-label="Escolhas de privacidade">
          <div className="ad-consent-text">
            <p>Você escolhe se permite anúncios do Google, contagem de cliques e estatísticas de uso. <Link to="/cookies">Saiba mais</Link></p>
            <button type="button" className="ad-consent-close" aria-label="Fechar aviso de privacidade" onClick={refuse}><X aria-hidden="true" size={18} /></button>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="public-button" onClick={() => choose({ google: true, clicks: true, analytics: true })}>Aceitar</button>
            <button type="button" className="public-button" onClick={refuse}>Recusar</button>
            <button type="button" className="public-button" onClick={() => setOpen(true)}>Preferências</button>
          </div>
        </section>
      )}
      {children}
      {open && <Preferences value={consent} onSave={choose} onClose={() => setOpen(false)} />}
    </PublicAds.Provider>
  )
}

