import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { ReceiptText } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { catalogConfigured, loadCityMarkets } from './catalog-api'
import type { City } from './catalog-api'
import { readPage, validSlug } from './catalog-state'
import { AdPlacements } from '../ads/AdPlacements'
import { ErrorPanel, FlyerGrid, GridLoading } from './FlyerGrid'
import { usePageTitle } from './usePageTitle'
import { cityCatalogCopy } from './city-catalog-copy'

function CatalogIntroduction({ city, local = false }: { city?: City; local?: boolean }) {
  const copy = city ? cityCatalogCopy(city) : undefined
  return (
    <div className="public-catalog-intro">
      <div>
        <h1 id="catalog-title" className="public-title public-catalog-title">
          {local && city ? <>Encartes de supermercados <span>em {city.name}, {city.state}</span></> : <>Todos os encartes <span>de todos os mercados</span></>}
        </h1>
        {local && copy && <p className="public-catalog-local">{copy.description}</p>}
        {!local && city && <Link className="public-catalog-city" to={`/${city.slug}`}>Encartes em {city.name}, {city.state}</Link>}
      </div>
      <section className="public-catalog-cta contrast-surface" aria-labelledby="catalog-checkout-title">
        <div>
          <h2 id="catalog-checkout-title">O preço no caixa bateu?</h2>
          <p>Escaneie ou digite o produto, anote o preço da gôndola e compare com o valor cobrado no caixa.</p>
        </div>
        <Link to="/conferir-precos" className="public-button public-button-primary">
          <ReceiptText size={18} aria-hidden="true" /> Conferir no caixa
        </Link>
      </section>
    </div>
  )
}

export function CatalogUnavailable({ loading, failed, retry }: { loading: boolean; failed: boolean; retry: () => void }) {
  usePageTitle('Encartes de supermercados')
  return (
    <main id="conteudo" tabIndex={-1} className="public-container public-list-section">
      <CatalogIntroduction />
      {loading ? <><p role="status" className="sr-only">Carregando cidades…</p><GridLoading /></>
        : failed ? <ErrorPanel text="Não foi possível carregar as cidades." retry={retry} />
          : <div className="public-message"><p>{catalogConfigured ? 'Ainda não há cidades no catálogo.' : 'O catálogo está indisponível no momento.'}</p></div>}
    </main>
  )
}

function CityMarkets({ city }: { city: City }) {
  const query = useQuery({
    queryKey: ['public-city-markets', city.slug], queryFn: ({ signal }) => loadCityMarkets(city.slug, signal),
    retry: false, staleTime: 60_000,
  })
  const markets = query.data?.filter(market => validSlug(market.slug))
  if (!markets?.length) return null
  return (
    <nav className="public-city-markets" aria-label={`Supermercados em ${city.name}`}>
      <h2 className="public-subtitle">Supermercados em {city.name}</h2>
      <ul>
        {markets.map(market => <li key={market.slug}><Link className="public-button" to={`/${city.slug}/mercado/${market.slug}`}>{market.name}</Link></li>)}
      </ul>
    </nav>
  )
}

export function CatalogHome({ city }: { city: City }) {
  const { pathname } = useLocation()
  const local = pathname !== '/'
  usePageTitle(local ? cityCatalogCopy(city).title : 'Encartes de supermercados')
  const [params] = useSearchParams()
  return (
    <main id="conteudo" tabIndex={-1}>
      <section className="public-container public-list-section" aria-labelledby="catalog-title">
        <CatalogIntroduction city={city} local={local} />
        <FlyerGrid city={city.slug} page={readPage(params.get('pagina'))} params={params} pathname={pathname} />
        <AdPlacements position="after_categories" />
        {local && <CityMarkets city={city} />}
      </section>
    </main>
  )
}
