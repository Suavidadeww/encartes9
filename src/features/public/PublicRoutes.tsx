import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, MapPin, ReceiptText, X } from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import logo from '../../../brand/logo.svg'
import { catalogConfigured, loadCities, prerenderedCities } from './catalog-api'
import type { CatalogFlyer } from './catalog-api'
import { CatalogHome, CatalogUnavailable } from './CatalogHome'
import { FlyerEntryPage, LegalPage, legalLinks, MarketPage, MissingPage } from './CatalogPages'
import { readCityPreference, saveCityPreference, updateParams } from './catalog-state'
import { OfflinePage, useOffline } from './OfflinePage'
import { PublicStats } from '../statistics/PublicStats'
import { AdConsent } from '../ads/AdConsent'
import { AdPlacements } from '../ads/AdPlacements'
import { usePublicAds } from '../ads/usePublicAds'
import { flyerCatalogQuery, flyerPath } from './quick-flyer-state'
import type { QuickFlyerState } from './quick-flyer-state'
import './public.css'

const CheckoutPage = lazy(() => import('../checkout/CheckoutPage'))

function AdPreferencesButton() {
  const { openPreferences } = usePublicAds()
  return <button type="button" className="public-footer-preferences" onClick={openPreferences}>Preferências de privacidade</button>
}

export function PublicRoutes() {
  const offline = useOffline()
  const location = useLocation()
  const quick = /^\/[^/]+\/encarte\/[^/]+$/.test(location.pathname)
    ? (location.state as { quickFlyer?: QuickFlyerState } | null)?.quickFlyer : undefined
  const { pathname } = quick?.background ?? location
  const checkingPrices = pathname.replace(/\/+$/, '') === '/conferir-precos'
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const [preferred, setPreferred] = useState(readCityPreference)
  const lastPath = useRef(pathname)
  const cities = useQuery({
    queryKey: ['public-cities'], queryFn: ({ signal }) => loadCities(signal),
    enabled: catalogConfigured, retry: false, staleTime: 60_000,
    initialData: prerenderedCities, initialDataUpdatedAt: 0,
  })
  const pathCity = pathname.split('/')[1]
  const city = cities.data?.find(item => item.slug === pathCity)
  const homeCity = cities.data?.find(item => item.slug === preferred) ??
    cities.data?.find(item => item.is_default) ?? cities.data?.[0]
  const current = city ?? homeCity

  useEffect(() => {
    if (pathname === lastPath.current) return
    lastPath.current = pathname
    document.getElementById('conteudo')?.focus()
  }, [pathname])


  function chooseCity(slug: string) {
    if (!cities.data?.some(item => item.slug === slug)) return
    setPreferred(slug)
    saveCityPreference(slug)
    void navigate(`/${slug}` + updateParams(params, { pagina: '', q: '', categoria: '', focus: '' }))
  }

  const unavailable = offline ? <OfflinePage /> : <CatalogUnavailable loading={catalogConfigured && cities.isPending}
    failed={cities.isError} retry={() => void cities.refetch()} />

  return (
    <div className="public-route">
      <a href="#conteudo" className="public-skip">Ir para o conteúdo</a>
      <header className="public-header contrast-surface">
        <div className="public-container public-header-inner">
          <Link to="/" aria-label="ENCARTE, início">
            <img src={logo} width={149} height={35} alt="ENCARTE" />
          </Link>
          <div className="public-header-tools">
            <Link to="/conferir-precos" className="public-checkout-link" aria-label="Conferir preços"
              aria-current={checkingPrices ? 'page' : undefined}>
              <ReceiptText aria-hidden="true" size={19} /><span>Conferir<span className="public-checkout-word"> preços</span></span>
            </Link>
            {(!checkingPrices && catalogConfigured && (cities.isPending || current)) && (
              <label className="public-city-picker">
                <MapPin aria-hidden="true" size={20} />
                <span className="sr-only">Cidade</span>
                <select name="cidade" value={current?.slug ?? ''} disabled={cities.isPending} onChange={event => chooseCity(event.target.value)}>
                  {!current && <option value="">Carregando cidades…</option>}
                  {cities.data?.map(item => <option key={item.id} value={item.slug}>{item.name}, {item.state}</option>)}
                </select>
                <ChevronDown aria-hidden="true" size={15} />
              </label>
            )}
          </div>
        </div>
      </header>

      <AdConsent active={!checkingPrices}>
        {!checkingPrices && <PublicStats />}
        {offline && pathname !== '/offline' && <p className="public-container pwa-network" role="status">Você está offline — encartes podem estar desatualizados</p>}
        <Routes location={quick?.background ?? location}>
          <Route path="/offline" element={<OfflinePage />} />
          <Route path="/conferir-precos" element={<Suspense fallback={
            <main id="conteudo" tabIndex={-1} className="public-content"><p role="status">Abrindo conferência de preços…</p></main>
          }><CheckoutPage /></Suspense>} />
          <Route path="/" element={homeCity ? <CatalogHome key={homeCity.slug} city={homeCity} /> : unavailable} />
          {legalLinks.map(([path]) => <Route path={path} key={path} element={<LegalPage key={path} onClearCity={() => { saveCityPreference(''); setPreferred('') }} />} />)}
          <Route path="/:cidade/mercado/:slug" element={<MarketPage />} />
          <Route path="/:cidade/encarte/:slug" element={<FlyerEntryPage />} />
          <Route path="/:cidade" element={city ? <CatalogHome key={city.slug} city={city} /> :
            catalogConfigured && (cities.isPending || cities.isError) ? unavailable : <MissingPage title="Cidade não encontrada" />} />
          <Route path="*" element={<MissingPage />} />
        </Routes>

        {!checkingPrices && <div className="public-container"><AdPlacements position="footer" /></div>}
        {!checkingPrices && <footer className="public-footer contrast-surface">
          <div className="public-container public-footer-inner">
            <Link to="/" aria-label="ENCARTE, início"><img src={logo} width={110} height={26} alt="ENCARTE" /></Link>
            <nav aria-label="Informações do site">
              {legalLinks.map(([path, label]) => <Link key={path} to={path}>{label}</Link>)}
              <AdPreferencesButton />
            </nav>
          </div>
        </footer>}
        {quick && <Routes><Route path="/:cidade/encarte/:slug" element={<QuickFlyer quick={quick} />} /></Routes>}
      </AdConsent>
    </div>
  )
}

function QuickFlyer({ quick }: { quick: QuickFlyerState }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const moving = useRef(false)
  const navigate = useNavigate()
  const cache = useQueryClient()
  const [error, setError] = useState('')
  const { card, gallery } = quick
  const index = gallery?.items.findIndex(item => item.id === card.id) ?? -1
  const previous = Boolean(gallery && (index > 0 || gallery.page > 1))
  const next = Boolean(gallery && (index < gallery.items.length - 1 || (gallery.hasMore && gallery.page < 1001)))
  const close = () => { void navigate(-1) }
  useEffect(() => {
    const element = dialog.current
    if (element && !element.open) element.showModal()
    return () => { if (element?.open) element.close() }
  }, [])

  const move = useCallback(async (direction: -1 | 1) => {
    if (!gallery || moving.current || !(direction < 0 ? previous : next)) return
    moving.current = true
    setError('')
    try {
      const now = Date.now()
      let target: CatalogFlyer | undefined
      for (let position = index + direction; position >= 0 && position < gallery.items.length; position += direction) {
        if (Date.parse(gallery.items[position].valid_until) < now) continue
        target = gallery.items[position]
        break
      }
      let activeGallery = gallery
      if (!target) {
        const page = gallery.page + direction
        if (page < 1 || page > 1001 || (direction === 1 && !gallery.hasMore)) return
        const result = await cache.fetchQuery({ ...flyerCatalogQuery(gallery.city, page), retry: false })
        const items = result.rows.filter(item => Date.parse(item.valid_until) >= Date.now())
        target = direction === 1 ? items[0] : items.at(-1)
        activeGallery = { city: gallery.city, page, items, hasMore: result.hasMore }
      }
      if (target && dialog.current?.open) {
        dialog.current.scrollTo(0, 0)
        void navigate(flyerPath(target), { replace: true, state: { quickFlyer: { ...quick, card: target, gallery: activeGallery } } })
      }
    } catch {
      if (dialog.current?.open) setError('Não foi possível abrir o encarte ao lado. Tente novamente.')
    } finally {
      moving.current = false
    }
  }, [cache, gallery, index, navigate, next, previous, quick])

  return (
    <dialog ref={dialog} className="public-quick-flyer" aria-label={`Encarte: ${card.title}`}
      onCancel={event => { event.preventDefault(); close() }}
      onKeyDown={event => {
        if (gallery && (event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !event.altKey && !event.ctrlKey && !event.metaKey) {
          event.preventDefault()
          void move(event.key === 'ArrowRight' ? 1 : -1)
        }
      }}>
      <button type="button" className="public-quick-close" aria-label="Fechar encarte" onClick={close}><X aria-hidden="true" size={23} /></button>
      {(previous || next) && <>
        <button type="button" className="public-quick-side public-quick-prev" aria-label="Encarte anterior"
          aria-disabled={!previous} onClick={() => void move(-1)}><ChevronLeft aria-hidden="true" size={23} /></button>
        <button type="button" className="public-quick-side public-quick-next" aria-label="Próximo encarte"
          aria-disabled={!next} onClick={() => void move(1)}><ChevronRight aria-hidden="true" size={23} /></button>
      </>}
      {gallery && <span role="status" className="sr-only">{card.title}</span>}
      {error && <p role="alert" className="public-quick-error">{error}</p>}
      <FlyerEntryPage preview={card} onSwipe={gallery ? move : undefined} />
    </dialog>
  )
}
