import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { AdminSupabase } from '../../lib/admin-supabase'
import type { Json } from '../../types/database'
import { CatalogDialog, primaryButton, secondaryButton } from '../catalog/CatalogDialog'
import { AdvertiserEditor, CampaignEditor } from './AdEditors'
import { commercialMarkets } from '../commercial/commercial-data'
import { positionLabel } from './ad-config'
import { campaignStatuses, financialLabel, loadCampaignsAdmin, statusLabel } from './ad-admin-data'
import type { Advertiser, Campaign } from './ad-admin-data'

type Screen = { type: 'advertiser'; item?: Advertiser } | { type: 'campaign'; item?: Campaign }
  | { type: 'history'; item: Campaign }
  | { type: 'archive-advertiser'; item: Advertiser } | { type: 'archive-campaign'; item: Campaign }
type Change = Extract<Screen, { type: 'archive-advertiser' | 'archive-campaign' }> |
  { type: 'pause' | 'end'; item: Campaign }
const toDate = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' })
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })

function auditMessage(action: string, before: Json, after: Json) {
  const field = (data: Json, key: string) => data && typeof data === 'object' && !Array.isArray(data) ? data[key] : null
  if (action === 'insert') return 'Campanha criada'
  if (field(after, 'deleted_at') && !field(before, 'deleted_at')) return 'Campanha arquivada'
  const status = campaignStatuses.find(value => value === field(after, 'status'))
  if (status && status !== field(before, 'status')) return 'Status alterado para ' + statusLabel[status].toLocaleLowerCase('pt-BR')
  return 'Campanha atualizada'
}

function CampaignHistory({ client, item, scope, onClose }: {
  client: AdminSupabase; item: Campaign; scope: string; onClose: () => void
}) {
  const [page, setPage] = useState(0)
  const query = useQuery({
    queryKey: ['campaign-history', scope, item.id, page], retry: false,
    queryFn: async ({ signal }) => {
      const [clicks, audit] = await Promise.all([
        client.rpc('campaign_click_total', { target: item.id }).abortSignal(signal),
        client.from('admin_logs').select('id,action,created_at,before_data,after_data').eq('entity_id', item.id)
          .eq('entity_table', 'ad_campaigns').order('created_at', { ascending: false }).order('id', { ascending: false })
          .range(page * 20, page * 20 + 20).abortSignal(signal),
      ])
      if (clicks.error || audit.error) throw clicks.error ?? audit.error
      return { count: clicks.data ?? 0, rows: audit.data.slice(0, 20), more: audit.data.length > 20 }
    },
  })
  return (
    <CatalogDialog title={'Histórico de ' + item.name} onClose={onClose}>
      {query.isPending && <p role="status">Carregando histórico…</p>}
      {query.isError && <p role="alert">Não foi possível carregar o histórico. <button type="button" className={secondaryButton} onClick={() => void query.refetch()}>Tentar novamente</button></p>}
      {query.data && (
        <div className="space-y-3">
          <p>Cliques contabilizados: {query.data.count}</p>
          {query.data.rows.length ? (
            <ul className="space-y-2">{query.data.rows.map(row => (
              <li key={row.id} className="rounded-lg bg-ice p-3">
                {auditMessage(row.action, row.before_data, row.after_data)}
                <time className="block text-sm" dateTime={row.created_at}>{toDate.format(new Date(row.created_at))}</time>
              </li>
            ))}</ul>
          ) : <p>Sem alterações registradas.</p>}
          <div className="flex gap-2">
            {page > 0 && <button type="button" className={secondaryButton} onClick={() => setPage(page - 1)}>Anterior</button>}
            {query.data.more && <button type="button" className={secondaryButton} onClick={() => setPage(page + 1)}>Próxima</button>}
          </div>
        </div>
      )}
      <button type="button" className={'mt-4 ' + secondaryButton} onClick={onClose}>Fechar</button>
    </CatalogDialog>
  )
}

export function CampaignsPage({ client, scope }: { client: AdminSupabase; scope: string }) {
  const [screen, setScreen] = useState<Screen>()
  const [archived, setArchived] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const query = useQuery({
    queryKey: ['admin-campaigns', scope], queryFn: ({ signal }) => loadCampaignsAdmin(client, signal), retry: false,
  })
  const markets = useQuery({
    queryKey: ['commercial-markets', scope], queryFn: ({ signal }) => commercialMarkets(client, signal),
    enabled: screen?.type === 'campaign', retry: false,
  })
  const close = () => setScreen(undefined)
  function saved() { setMessage('Alterações salvas.'); void query.refetch() }

  async function change(change: Change) {
    if (busy) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const { type, item } = change
      const dated = new Date().toISOString()
      const mutation = type === 'archive-advertiser'
        ? client.from('advertisers').update({ deleted_at: dated, active: false })
        : client.from('ad_campaigns').update(type === 'pause' ? { status: 'paused' } :
          type === 'end' ? { status: 'ended' } : { status: 'ended', deleted_at: dated })
      const { data, error: failure } = await mutation.eq('id', item.id).eq('updated_at', item.updated_at)
        .is('deleted_at', null).select('id').maybeSingle()
      if (failure || !data) throw new Error('O cadastro mudou ou não está disponível. Atualize a lista e tente novamente.')
      close()
      saved()
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Não foi possível concluir a operação.') }
    finally { setBusy(false) }
  }

  const advertisers = query.data?.advertisers ?? []
  const spaces = query.data?.spaces ?? []
  const campaigns = query.data?.campaigns ?? []
  const activeAdvertisers = advertisers.filter(item => !item.deleted_at)
  const advertiserNames = new Map(advertisers.map(item => [item.id, item.name]))
  const slotPositions = new Map(spaces.map(item => [item.id, positionLabel[item.position]]))
  const displayedCampaigns = campaigns.filter(item => Boolean(item.deleted_at) === archived)
  const displayedAdvertisers = advertisers.filter(item => Boolean(item.deleted_at) === archived)
  const confirm = screen?.type === 'archive-advertiser' || screen?.type === 'archive-campaign' ? screen : null

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-gutter py-8">
      <h1 className="text-3xl font-bold">Anunciantes e campanhas</h1>
      {query.isPending && <p role="status">Carregando campanhas…</p>}
      {query.isError && <p role="alert">Não foi possível carregar os cadastros. <button className={secondaryButton} onClick={() => void query.refetch()}>Tentar novamente</button></p>}
      {query.data && (
        <>
          <label className="flex min-h-10 items-center gap-2">
            <input type="checkbox" checked={archived} onChange={event => setArchived(event.target.checked)} />Mostrar arquivados
          </label>
          <section className="space-y-3" aria-labelledby="advertisers-title">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="advertisers-title" className="text-xl font-bold">Anunciantes</h2>
              <button type="button" className={primaryButton} onClick={() => setScreen({ type: 'advertiser' })}>Novo anunciante</button>
            </div>
            {displayedAdvertisers.length ? <ul className="space-y-2">
              {displayedAdvertisers.map(item => (
                <li className="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-ink/20 p-3" key={item.id}>
                  <p><strong>{item.name}</strong> · {item.active ? 'Ativo' : 'Inativo'}</p>
                  {!item.deleted_at && <div className="flex flex-wrap gap-2">
                    <button type="button" className={secondaryButton} onClick={() => setScreen({ type: 'advertiser', item })}>Editar<span className="sr-only"> {item.name}</span></button>
                    <button type="button" className={secondaryButton} onClick={() => setScreen({ type: 'archive-advertiser', item })}>Arquivar<span className="sr-only"> {item.name}</span></button>
                  </div>}
                </li>
              ))}
            </ul> : <p>Nenhum anunciante nesta lista.</p>}
          </section>
          <section className="space-y-3" aria-labelledby="campaigns-title">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="campaigns-title" className="text-xl font-bold">Campanhas</h2>
              <button type="button" className={primaryButton} disabled={!activeAdvertisers.length || !spaces.length}
                onClick={() => setScreen({ type: 'campaign' })}>Nova campanha</button>
            </div>
            {!activeAdvertisers.length && <p>Cadastre um anunciante para criar campanhas.</p>}
            {displayedCampaigns.length ? <ul className="space-y-2">
              {displayedCampaigns.map(item => (
                <li className="space-y-2 rounded-panel border border-ink/20 p-3" key={item.id}>
                  <p><strong>{item.name}</strong> · {statusLabel[item.status]} · {advertiserNames.get(item.advertiser_id)} · {slotPositions.get(item.slot_id)}</p>
                  <p className="text-sm">{toDate.format(new Date(item.starts_at))} a {toDate.format(new Date(item.ends_at))} · {money.format(item.contracted_value_cents / 100)} · {financialLabel[item.financial_status]}</p>
                  <div className="flex flex-wrap gap-2">
                    {!item.deleted_at && (
                      <>
                        <button type="button" className={secondaryButton} onClick={() => setScreen({ type: 'campaign', item })}>Editar<span className="sr-only"> {item.name}</span></button>
                        {item.status === 'active' && <button type="button" disabled={busy} className={secondaryButton} onClick={() => void change({ type: 'pause', item })}>Pausar<span className="sr-only"> {item.name}</span></button>}
                        {item.status !== 'ended' && <button type="button" disabled={busy} className={secondaryButton} onClick={() => void change({ type: 'end', item })}>Encerrar<span className="sr-only"> {item.name}</span></button>}
                        <button type="button" className={secondaryButton} onClick={() => setScreen({ type: 'archive-campaign', item })}>Arquivar<span className="sr-only"> {item.name}</span></button>
                      </>
                    )}
                    <button type="button" className={secondaryButton} onClick={() => setScreen({ type: 'history', item })}>Histórico e cliques<span className="sr-only"> de {item.name}</span></button>
                  </div>
                </li>
              ))}
            </ul> : <p>Nenhuma campanha nesta lista.</p>}
          </section>
        </>
      )}
      <p role="status">{message}</p>
      {error && !confirm && <p role="alert" className="text-red-800">{error}</p>}
      {screen?.type === 'advertiser' && <AdvertiserEditor client={client} advertiser={screen.item} onSaved={saved} onClose={close} />}
      {screen?.type === 'campaign' && <CampaignEditor client={client} campaign={screen.item} advertisers={activeAdvertisers} spaces={spaces}
        markets={(markets.data ?? []).filter(market => !market.deleted_at || market.id === screen.item?.supermarket_id)}
        onSaved={saved} onClose={close} />}
      {screen?.type === 'history' && <CampaignHistory client={client} item={screen.item} scope={scope} onClose={close} />}
      {confirm && (
        <CatalogDialog title={'Arquivar ' + confirm.item.name} onClose={() => { setError(''); close() }} busy={busy}>
          <p>{confirm.type === 'archive-advertiser' ? 'Os banners deste anunciante sairão do catálogo.' : 'O banner sairá do catálogo e o histórico ficará disponível.'}</p>
          {error && <p role="alert" className="mt-2 text-red-800">{error}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className={primaryButton} disabled={busy} onClick={() => void change(confirm)}>Arquivar</button>
            <button type="button" className={secondaryButton} disabled={busy} onClick={() => { setError(''); close() }}>Cancelar</button>
          </div>
        </CatalogDialog>
      )}
    </main>
  )
}

