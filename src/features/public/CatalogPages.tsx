import { lazy, Suspense, useEffect, useState } from 'react'
import { ArrowLeft, Globe, MapPin, Phone } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { catalogConfigured, loadCommercialProfile, loadContact, loadFlyer, loadMarket, mediaUrl } from './catalog-api'
import type { CatalogFlyer } from './catalog-api'
import { phoneLink, readPage, validSlug, webLink } from './catalog-state'
import { ErrorPanel, FlyerGrid, GridLoading } from './FlyerGrid'
import { markReaderOpened } from '../../components/pwa/InstallPrompt'
import { OfflinePage, useOffline } from './OfflinePage'
import { PublicStats } from '../statistics/PublicStats'
import { usePageTitle } from './usePageTitle'

const FlyerReader = lazy(() => import('./viewer/FlyerReader'))

const formatDate = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: 'America/Sao_Paulo' })

export function MissingPage({ city, title = 'Página não encontrada', text }: { city?: string; title?: string; text?: string }) {
  usePageTitle(title)
  return (
    <main id="conteudo" tabIndex={-1} className="public-content">
      <h1 className="public-title">{title}</h1>
      {text && <p className="mt-3 max-w-prose text-muted">{text}</p>}
      <Link className="public-button public-button-primary mt-5 inline-flex" to={city ? `/${city}` : '/'}>Voltar ao início</Link>
    </main>
  )
}

function BackLink({ url, label }: { url: string; label: string }) {
  return <Link className="public-back-link" to={url}><ArrowLeft size={17} aria-hidden="true" />{label}</Link>
}

function LoadingPage({ title }: { title: string }) {
  return (
    <main id="conteudo" tabIndex={-1} className="public-content">
      <h1 className="public-title">{title}</h1>
      <p role="status" className="sr-only">Carregando dados…</p>
      <GridLoading />
    </main>
  )
}

export function MarketPage() {
  const { cidade, slug } = useParams()
  const [params] = useSearchParams()
  const { pathname } = useLocation()
  const valid = validSlug(cidade) && validSlug(slug)
  const query = useQuery({
    queryKey: ['public-market', cidade, slug],
    queryFn: ({ signal }) => loadMarket(cidade!, slug!, signal),
    enabled: catalogConfigured && valid, retry: false, staleTime: 15_000,
  })
  const marketId = query.data?.id
  const commercial = useQuery({
    queryKey: ['public-commercial-profile', marketId], queryFn: ({ signal }) => loadCommercialProfile(marketId!, signal),
    enabled: Boolean(marketId), retry: false, staleTime: 30_000, refetchInterval: 30_000,
  })
  usePageTitle(query.isSuccess && !query.data ? 'Supermercado não encontrado' : query.data?.name ?? 'Supermercado')

  if (!valid) return <MissingPage />
  if (!catalogConfigured) return <MissingPage title="Catálogo indisponível" />
  if (query.isPending) return <LoadingPage title="Supermercado" />
  if (query.isError) return <main id="conteudo" tabIndex={-1} className="public-content"><ErrorPanel text="Não foi possível carregar o supermercado." retry={() => void query.refetch()} /></main>
  const market = query.data
  if (!market) return <MissingPage city={cidade} title="Supermercado não encontrado" />

  const phone = phoneLink(market.phone)
  const whatsapp = phoneLink(market.whatsapp, true)
  const website = webLink(market.website_url)
  return (
    <main id="conteudo" tabIndex={-1} className="public-content">
      <BackLink url={`/${market.city_slug}`} label={`Encartes de ${market.city_name}`} />
      <div className="public-market-heading">
        <h1 className="public-title">{market.name}</h1>
        <p className="public-market-address"><MapPin size={17} aria-hidden="true" />{market.address ? `${market.address}, ` : ''}{market.city_name}, {market.state}</p>
        {market.description && <p className="max-w-prose whitespace-pre-wrap">{market.description}</p>}
        {(phone || website || whatsapp) && (
          <div className="flex flex-wrap gap-2">
            {phone && <a className="public-button" href={phone}><Phone size={16} aria-hidden="true" />{market.phone}</a>}
            {whatsapp && <a className="public-button" href={whatsapp} target="_blank" rel="noopener noreferrer">WhatsApp</a>}
            {website && <a className="public-button" href={website} target="_blank" rel="noopener noreferrer"><Globe size={16} aria-hidden="true" />Site do supermercado</a>}
          </div>
        )}
      </div>
      {commercial.data?.commercial_page && (
        <section className="mb-6 rounded-panel border border-ink/15 p-4" aria-labelledby="market-commercial-title">
          <h2 id="market-commercial-title" className="public-subtitle">Página comercial</h2>
          <p className="whitespace-pre-wrap">{commercial.data.commercial_text || market.description || market.name}</p>
        </section>
      )}
      <section aria-labelledby="market-catalog-title">
        <h2 className="public-subtitle" id="market-catalog-title">Encartes disponíveis</h2>
        <FlyerGrid city={market.city_slug} market={market.slug} page={readPage(params.get('pagina'))} pathname={pathname} params={params} />
      </section>
    </main>
  )
}

function QuickCover({ card, today }: { card: CatalogFlyer; today: number }) {
  return (
    <div className="public-quick-cover">
      <p role="status" className="sr-only">Carregando encarte…</p>
      {card.cover_id && card.cover_width && card.cover_height && (card.thumbnail_480 || card.thumbnail_960) && Date.parse(card.valid_until) >= today && (
        <img crossOrigin="anonymous" src={mediaUrl(card.cover_id, card.thumbnail_960 ? '960' : '480')} alt=""
          width={card.cover_width} height={card.cover_height} decoding="async" />
      )}
    </div>
  )
}

export function FlyerEntryPage({ preview, onSwipe }: { preview?: CatalogFlyer; onSwipe?: (direction: -1 | 1) => void } = {}) {
  const offline = useOffline()
  const { cidade, slug } = useParams()
  const valid = validSlug(cidade) && validSlug(slug)
  const [today, setToday] = useState(Date.now)
  const query = useQuery({
    queryKey: ['public-flyer-entry', cidade, slug],
    queryFn: ({ signal }) => loadFlyer(cidade!, slug!, signal),
    enabled: catalogConfigured && valid, retry: false,
  })
  usePageTitle(query.data?.record?.title ?? 'Encarte', !preview)
  const deadline = query.data?.record ? Date.parse(query.data.record.valid_until) : null
  useEffect(() => {
    if (deadline === null || !Number.isFinite(deadline)) return
    const remaining = deadline - Date.now()
    if (remaining < 0 && today > deadline) return
    const timer = window.setTimeout(() => setToday(Date.now()), Math.max(20, Math.min(remaining + 25, 2_147_483_647)))
    return () => window.clearTimeout(timer)
  }, [deadline, today])
  const readable = Boolean(query.data?.record && query.data.files.length && deadline && today <= deadline && Number.isFinite(deadline))
  useEffect(() => { if (readable) markReaderOpened() }, [readable, slug])

  if (offline && query.isError) return <OfflinePage />
  if (!valid) return <MissingPage />
  if (!catalogConfigured) return <MissingPage title="Catálogo indisponível" />
  if (query.isPending) return preview ? <QuickCover card={preview} today={today} /> : <LoadingPage title="Encarte" />
  if (query.isError) return <main id="conteudo" tabIndex={-1} className="public-content"><ErrorPanel text="Não foi possível abrir o encarte." retry={() => void query.refetch()} /></main>
  const item = query.data
  if (!item.record && item.market && validSlug(item.market)) return (
    <main id="conteudo" tabIndex={-1} className="public-content">
      <h1 className="public-title">Encarte vencido ou removido</h1>
      <Link className="public-button public-button-primary mt-5 inline-flex" to={'/' + cidade + '/mercado/' + item.market}>Ver supermercado</Link>
    </main>
  )
  if (!item.record) return <MissingPage city={cidade} title={item.gone ? 'Encarte vencido ou removido' : 'Encarte não encontrado'} />
  if (deadline !== null && today > deadline) return <MissingPage city={cidade} title="Encarte vencido" />

  const record = item.record
  const backTo = record.supermarket_slug ? `/${record.city_slug}/mercado/${record.supermarket_slug}` : `/${record.city_slug}`
  return (
    <main id={preview ? undefined : 'conteudo'} tabIndex={-1} className={preview ? 'public-quick-content' : 'public-content'}>
      {!preview && <BackLink url={backTo} label={record.supermarket_name ?? 'Voltar aos encartes'} />}
      <PublicStats flyer={record.id} />
      {!preview && <h1 className="public-title mt-3">{record.title}</h1>}
      {!preview && <p className="mt-2">Válido até <time dateTime={record.valid_until}>{formatDate.format(new Date(record.valid_until))}</time></p>}
      {!preview && record.description && <p className="mt-3 max-w-prose whitespace-pre-wrap">{record.description}</p>}
      {item.files.length ? (
        <Suspense fallback={preview ? <QuickCover card={preview} today={today} /> : <p role="status" className="mt-6">Carregando visualizador…</p>}>
          <FlyerReader key={record.id} files={item.files} title={record.title} quick={Boolean(preview)} onSwipe={onSwipe} closeTo={backTo} />
        </Suspense>
      ) : <p className="mt-6">O arquivo está indisponível.</p>}
    </main>
  )
}

const documents = {
  '/privacidade': 'Privacidade',
  '/termos': 'Termos de uso',
  '/cookies': 'Cookies',
  '/contato': 'Contato',
} as const

export const legalLinks = Object.entries(documents)

export function LegalPage({ onClearCity }: { onClearCity: () => void }) {
  const { pathname } = useLocation()
  const [cleared, setCleared] = useState(false)
  const contact = useQuery({
    queryKey: ['public-contact'], queryFn: ({ signal }) => loadContact(signal),
    enabled: catalogConfigured && pathname.replace(/\/+$/, '') === '/contato', retry: false,
  })
  const title = documents[pathname.replace(/\/+$/, '') as keyof typeof documents]
  usePageTitle(title ?? 'Página não encontrada')
  if (!title) return <MissingPage />

  return (
    <main id="conteudo" tabIndex={-1} className="public-content public-legal">
      <BackLink url="/" label="Voltar ao início" />
      <h1 className="public-title mt-3">{title}</h1>
      {title === 'Privacidade' && (
        <>
          <p>O catálogo pode ser consultado sem criar conta. As consultas e os arquivos são servidos pela infraestrutura do ENCARTE e do Supabase.</p>
          <p>A cidade escolhida pode ficar salva no seu navegador para a próxima visita. Você pode apagar essa preferência na página <Link to="/cookies">Cookies</Link>.</p>
          <p>Para assuntos de privacidade, visite <Link to="/contato">Contato</Link>.</p>
        </>
      )}
      {title === 'Termos de uso' && (
        <>
          <p>O ENCARTE reúne encartes divulgados pelos supermercados. Cada arquivo mostra as condições, os locais e a validade informados pelo estabelecimento.</p>
          <p>Confira o encarte original e consulte o supermercado para confirmar preços, estoque e condições de compra.</p>
        </>
      )}
      {title === 'Cookies' && (
        <>
          <p>A cidade selecionada fica salva neste navegador. Você também pode usar o rodapé para permitir ou recusar anúncios do Google, cliques em patrocinadores e estatísticas de visitas e leituras. A escolha fica salva neste navegador.</p>
          <button type="button" className="public-button public-button-primary mt-3" onClick={() => { onClearCity(); setCleared(true) }}>Limpar cidade salva</button>
          <p role="status">{cleared ? 'Preferência apagada.' : ''}</p>
        </>
      )}
      {title === 'Contato' && (
        <>
          {contact.isPending && catalogConfigured ? <p role="status">Carregando contato…</p>
            : contact.data ? <p><a href={`mailto:${contact.data}`}>{contact.data}</a></p>
              : <p>O canal de contato está indisponível no momento.</p>}

        </>
      )}
    </main>
  )
}
