import { useEffect, useRef, useState } from 'react'
import { ChevronDown, MapPin } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { Link, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import logo from '../../../brand/logo.svg'
import logoLight from '../../../brand/logo-light.svg'
import { catalogConfigured, loadCities, prerenderedCities } from './catalog-api'
import { CatalogHome, CatalogUnavailable } from './CatalogHome'
import { FlyerEntryPage, LegalPage, legalLinks, MarketPage, MissingPage } from './CatalogPages'
import { readCityPreference, saveCityPreference, updateParams } from './catalog-state'
import { OfflinePage, useOffline } from './OfflinePage'
import { PublicStats } from '../statistics/PublicStats'
import { AdConsent } from '../ads/AdConsent'
import { AdPlacements } from '../ads/AdPlacements'
import { usePublicAds } from '../ads/usePublicAds'
import './public.css'

function AdPreferencesButton() {
  const { openPreferences } = usePublicAds()
  return <button type="button" className="public-footer-preferences" onClick={openPreferences}>Preferências de privacidade</button>
}

export function PublicRoutes() {
  const offline = useOffline()
  const { pathname } = useLocation()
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
    const focusSearch = new URLSearchParams(window.location.search).get('focus') === 'search'
    if (focusSearch) return
    document.getElementById('conteudo')?.focus()
  }, [pathname])


  function chooseCity(slug: string) {
    if (!cities.data?.some(item => item.slug === slug)) return
    setPreferred(slug)
    saveCityPreference(slug)
    void navigate(`/${slug}` + updateParams(params, { pagina: '' }))
  }

  const unavailable = offline ? <OfflinePage /> : <CatalogUnavailable loading={catalogConfigured && cities.isPending}
    failed={cities.isError} retry={() => void cities.refetch()} />

  return (
    <div className="public-route">
      <a href="#conteudo" className="public-skip">Ir para o conteúdo</a>
      <header className="public-header">
        <div className="public-container public-header-inner">
          <Link to="/" aria-label="ENCARTE, início">
            <img src={logo} width={149} height={35} alt="ENCARTE" />
          </Link>
          {(catalogConfigured && (cities.isPending || current)) && (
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
      </header>

      <AdConsent>
        <PublicStats />
        {offline && pathname !== '/offline' && <p className="public-container pwa-network" role="status">Você está offline — encartes podem estar desatualizados</p>}
        <Routes>
          <Route path="/offline" element={<OfflinePage />} />
          <Route path="/" element={homeCity ? <CatalogHome key={homeCity.slug} city={homeCity} /> : unavailable} />
          {legalLinks.map(([path]) => <Route path={path} key={path} element={<LegalPage key={path} onClearCity={() => { saveCityPreference(''); setPreferred('') }} />} />)}
          <Route path="/:cidade/mercado/:slug" element={<MarketPage />} />
          <Route path="/:cidade/encarte/:slug" element={<FlyerEntryPage />} />
          <Route path="/:cidade" element={city ? <CatalogHome key={city.slug} city={city} /> :
            catalogConfigured && (cities.isPending || cities.isError) ? unavailable : <MissingPage title="Cidade não encontrada" />} />
          <Route path="*" element={<MissingPage />} />
        </Routes>

        <div className="public-container"><AdPlacements position="footer" /></div>
        <footer className="public-footer">
          <div className="public-container public-footer-inner">
            <Link to="/" aria-label="ENCARTE, início"><img src={logoLight} width={110} height={26} alt="ENCARTE" /></Link>
            <nav aria-label="Informações do site">
              {legalLinks.map(([path, label]) => <Link key={path} to={path}>{label}</Link>)}
              <AdPreferencesButton />
            </nav>
          </div>
        </footer>
      </AdConsent>
    </div>
  )
}
