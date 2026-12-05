import { useEffect, useRef, useState } from 'react'
import { Search, X } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { catalogConfigured, loadCategories } from './catalog-api'
import type { City } from './catalog-api'
import { readPage, readTerm, updateParams, validSlug } from './catalog-state'
import { AdPlacements } from '../ads/AdPlacements'
import { ErrorPanel, FlyerGrid, GridLoading } from './FlyerGrid'
import { usePageTitle } from './usePageTitle'

export function CatalogUnavailable({ loading, failed, retry }: { loading: boolean; failed: boolean; retry: () => void }) {
  usePageTitle('Encartes de supermercados')
  return (
    <main id="conteudo" tabIndex={-1} className="public-content">
      <h1 className="public-title">Encartes disponíveis</h1>
      {loading ? <><p role="status" className="sr-only">Carregando cidades…</p><GridLoading /></>
        : failed ? <ErrorPanel text="Não foi possível carregar as cidades." retry={retry} />
          : <div className="public-message"><p>{catalogConfigured ? 'Ainda não há cidades no catálogo.' : 'O catálogo está indisponível no momento.'}</p></div>}
    </main>
  )
}

export function CatalogHome({ city }: { city: City }) {
  usePageTitle(`Encartes em ${city.name}`)
  const { pathname } = useLocation()
  const [params, setParams] = useSearchParams()
  const urlTerm = readTerm(params.get('q'))
  const requestedCategory = params.get('categoria')
  const category = validSlug(requestedCategory ?? undefined) ? requestedCategory! : ''
  const page = readPage(params.get('pagina'))
  const [draft, setDraft] = useState({ text: urlTerm, basedOn: urlTerm })
  const input = useRef<HTMLInputElement>(null)
  const hasFocusShortcut = params.get('focus') === 'search'
  const [filterOpen, setFilterOpen] = useState(Boolean(urlTerm || category))
  const filtersVisible = filterOpen || hasFocusShortcut
  const text = draft.basedOn === urlTerm ? draft.text : urlTerm
  const term = readTerm(text)
  const categories = useQuery({
    queryKey: ['public-categories'], queryFn: ({ signal }) => loadCategories(signal),
    retry: false, staleTime: 60_000,
  })

  useEffect(() => {
    if (hasFocusShortcut) input.current?.focus()
  }, [hasFocusShortcut])

  useEffect(() => {
    if (term === urlTerm) return
    const timer = window.setTimeout(() => {
      setParams(current => updateParams(current, { q: term, pagina: '' }), { replace: true })
    }, 200)
    return () => window.clearTimeout(timer)
  }, [term, urlTerm, setParams])

  function clear(includeCategory = false) {
    setDraft({ text: '', basedOn: urlTerm })
    setParams(updateParams(params, includeCategory ? { q: '', categoria: '', pagina: '' } : { q: '', pagina: '' }), { replace: true })
    input.current?.focus()
  }

  const chips = [{ slug: '', name: 'Todos' }, ...categories.data ?? []]
  return (
    <main id="conteudo" tabIndex={-1}>
      <div className="public-container public-filter-toggle">
        <button type="button" className="public-icon-button" aria-label="Busca e categorias" aria-controls="catalog-filters"
          aria-expanded={filtersVisible} onClick={() => {
            if (hasFocusShortcut) setParams(current => updateParams(current, { focus: '' }), { replace: true })
            setFilterOpen(!filtersVisible)
          }}><Search aria-hidden="true" size={21} /></button>
      </div>
      <section id="catalog-filters" hidden={!filtersVisible} className="contrast-surface" aria-label="Pesquisa de encartes">
        <div className="public-container public-search-inner">
          <form role="search" onSubmit={event => {
            event.preventDefault()
            if (term !== urlTerm || page > 1) setParams(updateParams(params, { q: term, pagina: '' }), { replace: true })
          }}>
            <label htmlFor="busca-mercado" className="public-search-label">Qual supermercado você procura?</label>
            <div className="public-search-box">
              <Search aria-hidden="true" size={21} />
              <input ref={input} id="busca-mercado" name="q" type="search" autoComplete="off" maxLength={120}
                value={text} placeholder="Buscar por nome"
                onChange={event => setDraft({ text: event.currentTarget.value, basedOn: urlTerm })} />
              {text && <button type="button" className="public-icon-button" aria-label="Limpar busca" onClick={() => clear()}><X aria-hidden="true" size={20} /></button>}
            </div>
          </form>

          <nav className="public-categories" aria-label="Categorias de encartes">
            {chips.map(item => (
              <Link key={item.slug} className="public-chip" aria-current={item.slug === category ? 'true' : undefined}
                to={pathname + updateParams(params, { q: term, categoria: item.slug, pagina: '' })}>
                {item.name}
              </Link>
            ))}
            {categories.isPending && <span role="status" className="sr-only">Carregando categorias…</span>}
            {categories.isError && <button type="button" className="public-button" onClick={() => void categories.refetch()}>Recarregar categorias</button>}
          </nav>
        </div>
      </section>

      <section className="public-container public-list-section" aria-labelledby="catalog-title">
        <h1 className="sr-only" id="catalog-title">Encartes disponíveis</h1>
        <FlyerGrid city={city.slug} term={urlTerm} category={category} page={page} params={params} pathname={pathname} onClear={() => clear(true)} />
        <AdPlacements position="after_categories" />
      </section>
    </main>
  )
}
