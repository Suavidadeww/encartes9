import { useEffect, useId, useState } from 'react'
import { CalendarDays, FileText, Layers } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { catalogConfigured, loadCatalog, mediaUrl } from './catalog-api'
import type { CatalogFlyer } from './catalog-api'
import { updateParams } from './catalog-state'

const dateFormat = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' })
const sizes = '(min-width: 1280px) 285px, (min-width: 1024px) 23vw, (min-width: 768px) 31vw, 47vw'

function FlyerCover({ card, priority }: { card: CatalogFlyer; priority: boolean }) {
  const [attempt, setAttempt] = useState<'thumbnail' | 'preview-only' | 'original' | 'unavailable'>('thumbnail')
  const id = card.cover_id
  const small = id && card.thumbnail_480 ? mediaUrl(id, '480') : null
  const large = id && card.thumbnail_960 ? mediaUrl(id, '960') : null
  const original = id && card.cover_mime_type?.startsWith('image/') ? mediaUrl(id, 'original') : null
  const preview = large ?? small
  const source = attempt === 'unavailable' ? null :
    attempt === 'original' ? original : preview ?? original
  const candidates = new Map<number, string>()
  const pixelWidth = card.cover_width ?? 0
  if (attempt === 'thumbnail' && pixelWidth > 0) {
    if (small) candidates.set(Math.min(480, pixelWidth), small)
    if (large) candidates.set(Math.min(960, pixelWidth), large)
    if (original && pixelWidth > Math.max(...candidates.keys(), 0)) candidates.set(pixelWidth, original)
  }
  const responsive = candidates.size > 1
    ? Array.from(candidates, ([width, url]) => `${url} ${width}w`).join(', ')
    : undefined

  return (
    <div className="public-card-paper">
      {source && card.cover_width && card.cover_height ? (
        <img
          crossOrigin="anonymous" src={source} srcSet={responsive} sizes={sizes}
          alt={`Capa do encarte ${card.title}`}
          width={card.cover_width} height={card.cover_height}
          loading={priority ? "eager" : "lazy"} fetchPriority={priority ? "high" : "auto"} decoding="async" className="block h-auto w-full object-contain"
          onError={event => {
            const failed = event.currentTarget.currentSrc || source
            if (attempt === 'thumbnail' && failed === original && preview) setAttempt('preview-only')
            else if (attempt === 'thumbnail' && original && failed !== original) setAttempt('original')
            else setAttempt('unavailable')
          }}
        />
      ) : (
        <div className="grid aspect-[2/3] content-center justify-items-center gap-2 p-2 text-center text-sm text-ink"
          style={card.cover_width && card.cover_height ? { aspectRatio: `${card.cover_width} / ${card.cover_height}` } : undefined}>
          <FileText aria-hidden="true" size={24} />
          <span>Prévia indisponível</span>
        </div>
      )}
    </div>
  )
}

function FlyerCard({ card, coversOnly, priority }: { card: CatalogFlyer; coversOnly: boolean; priority: boolean }) {
  const Heading = coversOnly ? 'h2' : 'h3'
  const titleId = useId()
  const location = useLocation()
  const navigate = useNavigate()
  const href = `/${card.city_slug}/encarte/${card.slug}`
  return (
    <article className={`public-card${coversOnly ? ' public-card-cover-only' : ''}`}>
      <Link className="public-card-link" aria-labelledby={titleId} to={href} onClick={event => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey ||
          (!coversOnly && !window.matchMedia('(max-width: 767px), (pointer: coarse)').matches)) return
        event.preventDefault()
        void navigate(href, { state: { quickFlyer: { background: location, card } } })
      }}>
        <FlyerCover key={card.cover_id ?? card.id} card={card} priority={priority} />
        <Heading id={titleId} className={coversOnly ? 'sr-only' : 'public-card-title'}>{card.title}</Heading>
      </Link>
      {!coversOnly && <div className="public-card-details">
        <p className="public-card-date">
          <CalendarDays aria-hidden="true" size={15} />
          <time dateTime={card.valid_until}>Válido até {dateFormat.format(new Date(card.valid_until))}</time>
        </p>
        {(card.category_name || card.page_count > 1) && (
          <div className="public-card-tags">
            {card.category_name && <span className="public-card-category">{card.category_name}</span>}
            {card.page_count > 1 && (
              <span className="public-card-pages"><Layers aria-hidden="true" size={14} />{card.page_count} páginas</span>
            )}
          </div>
        )}
      </div>}
    </article>
  )
}

export function GridLoading() {
  return (
    <div className="public-grid" aria-hidden="true">
      {Array.from({ length: 4 }, (_, index) => (
        <div key={index} className="public-skeleton">
          <div className="aspect-[2/3] rounded-panel bg-ice" />
          <div className="my-3 h-3 w-3/4 rounded bg-ice" />
          <div className="h-3 w-1/2 rounded bg-ice" />
        </div>
      ))}
    </div>
  )
}

export function ErrorPanel({ text, retry }: { text: string; retry: () => void }) {
  return (
    <div className="public-message">
      <p role="alert">{text}</p>
      <button type="button" className="public-button public-button-primary" onClick={retry}>Tentar novamente</button>
    </div>
  )
}

export function FlyerGrid({ city, market, page, term, category, params, pathname, onClear }: {
  city: string; market?: string; page: number; term?: string; category?: string;
  params: URLSearchParams; pathname: string; onClear?: () => void
}) {
  const [clock, setClock] = useState(Date.now)
  const query = useQuery({
    queryKey: ['public-catalog', city, market ?? '', term ?? '', category ?? '', page],
    queryFn: ({ signal }) => loadCatalog({ city, market, page, term, category }, signal),
    enabled: catalogConfigured && Boolean(city),
    retry: false, staleTime: 10_000,
  })
  const { refetch } = query
  useEffect(() => {
    const times = query.data?.rows.map(item => Date.parse(item.valid_until))
      .filter(time => Number.isFinite(time) && time >= clock) ?? []
    if (!times.length) return
    const delay = Math.max(20, Math.min(Math.min(...times) - Date.now() + 25, 2_147_483_647))
    const timer = window.setTimeout(() => { setClock(Date.now()); void refetch() }, delay)
    return () => window.clearTimeout(timer)
  }, [query.data, clock, refetch])

  const items = query.data?.rows.filter(item => Date.parse(item.valid_until) >= clock) ?? []
  const filters = Boolean(term || category)
  const previous = page > 1

  return (
    <>
      <p role="status" className="sr-only">
        {query.isPending ? 'Buscando encartes…' : query.isSuccess ? (items.length === 1 ? '1 encarte nesta página.' : `${items.length} encartes nesta página.`) : ''}
      </p>
      {query.isPending ? <GridLoading /> : query.isError ? (
        <ErrorPanel text="Não foi possível carregar os encartes." retry={() => void query.refetch()} />
      ) : items.length ? (
        <div className="public-grid">
          {items.map((card, index) => <FlyerCard key={card.id} card={card} coversOnly={!market} priority={index === 0} />)}
        </div>
      ) : (
        <div className="public-message">
          <FileText aria-hidden="true" size={25} />
          <p className="font-semibold">{filters ? 'Nenhum encarte corresponde à busca.' : 'Nenhum encarte vigente no momento.'}</p>
          {filters && onClear && <button type="button" className="public-button public-button-primary" onClick={onClear}>Limpar filtros</button>}
        </div>
      )}
      {query.isSuccess && (previous || query.data.hasMore) && (
        <nav className="public-pagination" aria-label="Paginação dos encartes">
          {previous && <Link className="public-button" to={pathname + updateParams(params, { pagina: page > 2 ? String(page - 1) : '' })}>Anterior</Link>}
          <span>Página {page}</span>
          {query.data.hasMore && page < 1001 && <Link className="public-button" to={pathname + updateParams(params, { pagina: String(page + 1) })}>Próxima</Link>}
        </nav>
      )}
    </>
  )
}
