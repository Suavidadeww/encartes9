import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { ReceiptText } from 'lucide-react'
import { catalogConfigured } from './catalog-api'
import type { City } from './catalog-api'
import { readPage } from './catalog-state'
import { AdPlacements } from '../ads/AdPlacements'
import { ErrorPanel, FlyerGrid, GridLoading } from './FlyerGrid'
import { usePageTitle } from './usePageTitle'

function CatalogIntroduction() {
  return (
    <div className="public-catalog-intro">
      <h1 id="catalog-title" className="public-title public-catalog-title">Todos os encartes <span>de todos os mercados</span></h1>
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

export function CatalogHome({ city }: { city: City }) {
  usePageTitle(`Encartes em ${city.name}`)
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  return (
    <main id="conteudo" tabIndex={-1}>
      <section className="public-container public-list-section" aria-labelledby="catalog-title">
        <CatalogIntroduction />
        <FlyerGrid city={city.slug} page={readPage(params.get('pagina'))} params={params} pathname={pathname} />
        <AdPlacements position="after_categories" />
      </section>
    </main>
  )
}
