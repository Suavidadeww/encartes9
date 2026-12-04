import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { AdminSupabase } from '../../lib/admin-supabase'
import { CatalogDialog, inputClass, primaryButton, secondaryButton } from '../catalog/CatalogDialog'
import { EditorForm } from '../catalog/EditorForm'
import { commercialMarkets, dateText, money, moneyInput, periodLabel, plansList, savePlan, selectedBenefits, subscriptionDay, subscriptionPage, subscriptionStatus, todayLocal, writeSubscription } from './commercial-data'
import { benefits, periods } from './types'
import type { Plan, Subscription, SubscriptionOperation } from './types'

type AdminProps = { client: AdminSupabase; scope: string }

function Retry({ retry }: { retry: () => void }) {
  return <p role="alert">Não foi possível carregar os dados. <button className={secondaryButton} type="button" onClick={retry}>Tentar novamente</button></p>
}

export function PageControls({ page, next, change }: { page: number; next: boolean; change: (page: number) => void }) {
  if (page === 0 && !next) return null
  return (
    <nav className="flex flex-wrap items-center gap-3" aria-label="Paginação">
      <button type="button" className={secondaryButton} disabled={!page} onClick={() => change(page - 1)}>Anterior</button>
      <span aria-live="polite">Página {page + 1}</span>
      <button type="button" className={secondaryButton} disabled={!next} onClick={() => change(page + 1)}>Próxima</button>
    </nav>
  )
}

function PlanEditor({ client, plan, onClose, onSaved }: {
  client: AdminSupabase; plan?: Plan; onClose: () => void; onSaved: () => void
}) {
  const chosen = selectedBenefits(plan?.benefits ?? null)
  return (
    <EditorForm title={plan ? 'Editar plano' : 'Novo plano'} onClose={onClose}
      onSave={async form => { await savePlan(client, plan, form); onSaved() }}>
      <label className="block">Nome
        <input className={inputClass} name="name" defaultValue={plan?.name} required maxLength={120} />
      </label>
      <label className="block">Preço (R$)
        <input className={inputClass} name="price" inputMode="decimal" defaultValue={moneyInput(plan?.price_cents ?? 0)} required maxLength={15} />
      </label>
      <label className="block">Periodicidade
        <select className={inputClass} name="billing" defaultValue={plan?.billing_period ?? 'monthly'}>
          {periods.map(period => <option key={period} value={period}>{periodLabel[period]}</option>)}
        </select>
      </label>
      <label className="block">Limite de encartes ativos
        <input className={inputClass} name="maximum" type="number" min={1} max={2147483647}
          defaultValue={plan?.max_active_flyers ?? ''} aria-describedby="plan-limit-help" />
      </label>
      <p className="text-sm text-muted" id="plan-limit-help">Deixe em branco para permitir encartes sem limite.</p>
      <fieldset className="rounded-panel border border-ink/20 px-3 pb-2">
        <legend className="px-1 font-semibold">Benefícios</legend>
        {Object.entries(benefits).map(([key, label]) => (
          <label key={key} className="flex min-h-10 items-center gap-2">
            <input type="checkbox" name={key} defaultChecked={chosen.some(value => value === key)} />{label}
          </label>
        ))}
      </fieldset>
      <label className="flex min-h-10 items-center gap-2"><input type="checkbox" name="active" defaultChecked={plan?.active ?? false} />Plano ativo</label>
    </EditorForm>
  )
}

export function PlansPage({ client, scope }: AdminProps) {
  const [editing, setEditing] = useState<Plan | 'new'>()
  const [message, setMessage] = useState('')
  const query = useQuery({
    queryKey: ['commercial-plans', scope], queryFn: ({ signal }) => plansList(client, signal), retry: false,
  })

  return (
    <main className="mx-auto max-w-5xl space-y-5 px-gutter py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold">Planos</h1>
        {query.data && <button type="button" className={primaryButton} onClick={() => setEditing('new')}>Novo plano</button>}
      </div>
      {query.isPending && <p role="status">Carregando planos…</p>}
      {query.isError && <Retry retry={() => void query.refetch()} />}
      <ul className="grid gap-4 md:grid-cols-3">
        {query.data?.filter(plan => !plan.deleted_at).map(plan => (
          <li key={plan.id} className="space-y-3 rounded-panel border border-ink/20 bg-paper p-4">
            <h2 className="text-xl font-bold">{plan.name}</h2>
            <p>{plan.price_cents === 0 && ['essencial', 'destaque'].includes(plan.slug)
              ? 'Preço a definir' : money.format(plan.price_cents / 100)} · {periodLabel[plan.billing_period]}</p>
            <p>{plan.active ? 'Ativo' : 'Inativo'} · {plan.max_active_flyers ?? 'Sem limite de'} encartes ativos</p>
            {selectedBenefits(plan.benefits).length > 0 && <ul className="list-disc pl-5 text-sm">
              {selectedBenefits(plan.benefits).map(key => <li key={key}>{benefits[key]}</li>)}
            </ul>}
            <button type="button" className={secondaryButton} onClick={() => setEditing(plan)}>Editar<span className="sr-only"> {plan.name}</span></button>
          </li>
        ))}
      </ul>
      <p role="status">{message}</p>
      {editing && <PlanEditor client={client} plan={editing === 'new' ? undefined : editing}
        onClose={() => setEditing(undefined)} onSaved={() => { setMessage('Plano salvo.'); void query.refetch() }} />}
    </main>
  )
}

function ViewReport({ client, market, scope, onClose }: AdminProps & { market: string; onClose: () => void }) {
  const report = useQuery({
    queryKey: ['commercial-view-report', scope, market], retry: false,
    queryFn: async ({ signal }) => {
      const { data, error } = await client.rpc('market_view_report', { target: market }).abortSignal(signal)
      if (error) throw error
      return data
    },
  })
  return (
    <CatalogDialog title="Relatório de visualizações" onClose={onClose}>
      {report.isPending && <p role="status">Carregando relatório…</p>}
      {report.isError && <Retry retry={() => void report.refetch()} />}
      {report.isSuccess && (report.data === null
        ? <p>O plano vigente não oferece este relatório.</p>
        : <p>Visualizações registradas para os encartes vinculados ao supermercado: <strong>{report.data}</strong></p>)}
      <button className={'mt-4 ' + secondaryButton} type="button" onClick={onClose}>Fechar</button>
    </CatalogDialog>
  )
}

const actionLabel = { approve: 'Aprovar', end: 'Encerrar', cancel: 'Cancelar assinatura' } as const

type SubscriptionScreen = { type: 'edit'; row?: Subscription } | { type: 'report'; row: Subscription } |
  { type: 'operation'; row: Subscription; operation: Exclude<SubscriptionOperation, 'save'> }

export function SubscriptionsPage({ client, scope }: AdminProps) {
  const [now, setNow] = useState(Date.now)
  const [page, setPage] = useState(0)
  const [screen, setScreen] = useState<SubscriptionScreen>()
  const [message, setMessage] = useState('')
  const options = useQuery({
    queryKey: ['subscription-options', scope],
    queryFn: async ({ signal }) => {
      const [markets, plans] = await Promise.all([commercialMarkets(client, signal), plansList(client, signal)])
      return { markets, plans }
    }, retry: false,
  })
  const query = useQuery({
    queryKey: ['subscriptions', scope, page], queryFn: ({ signal }) => subscriptionPage(client, page, signal), retry: false,
  })
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  const activePlans = options.data?.plans.filter(plan => plan.active && !plan.deleted_at) ?? []
  const activeMarkets = options.data?.markets.filter(market => market.active && !market.deleted_at) ?? []
  const selected = screen?.row
  const close = () => setScreen(undefined)
  const refresh = (notice: string) => {
    setMessage(notice)
    if (!selected && page) setPage(0)
    else void query.refetch()
  }
  const marketName = (id: string) => options.data?.markets.find(market => market.id === id)?.name ?? 'Supermercado'
  const planName = (id: string) => options.data?.plans.find(plan => plan.id === id)?.name ?? 'Plano'

  return (
    <main className="mx-auto max-w-5xl space-y-5 px-gutter py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold">Assinaturas</h1>
        {options.data && <button type="button" className={primaryButton} disabled={!activePlans.length || !activeMarkets.length}
          onClick={() => setScreen({ type: 'edit' })}>Nova assinatura</button>}
      </div>
      {options.data && (!activePlans.length || !activeMarkets.length) && <p>Cadastre um plano e um supermercado ativos para criar assinaturas.</p>}
      {(query.isPending || options.isPending) && <p role="status">Carregando assinaturas…</p>}
      {(query.isError || options.isError) && <Retry retry={() => { void query.refetch(); void options.refetch() }} />}
      {query.data && options.data && (
        <>
          {query.data.rows.length ? <ul className="space-y-3">{query.data.rows.map(row => {
            const state = subscriptionStatus(row, now)
            return (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-panel border border-ink/20 p-4">
                <div>
                  <h2 className="font-bold">{marketName(row.supermarket_id)} · {planName(row.plan_id)}</h2>
                  <p>{state} · {dateTextRange(row)}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {(state === 'Aguardando aprovação' || state === 'Ativa' || state === 'Programada') &&
                    <button className={secondaryButton} type="button" onClick={() => setScreen({ type: 'edit', row })}>Editar</button>}
                  {state === 'Aguardando aprovação' &&
                    <button className={primaryButton} type="button" onClick={() => setScreen({ type: 'operation', row, operation: 'approve' })}>Aprovar</button>}
                  {(state === 'Ativa' || state === 'Programada' || state === 'Aguardando aprovação') &&
                    <button className={secondaryButton} type="button" onClick={() => setScreen({ type: 'operation', row,
                      operation: state === 'Ativa' ? 'end' : 'cancel' })}>{state === 'Ativa' ? 'Encerrar' : 'Cancelar assinatura'}</button>}
                  {state === 'Ativa' && options.data?.plans.some(plan => plan.id === row.plan_id && selectedBenefits(plan.benefits).includes('view_report')) &&
                    <button className={secondaryButton} type="button" onClick={() => setScreen({ type: 'report', row })}>Ver relatório</button>}
                </div>
              </li>
            )
          })}</ul> : <p>Nenhuma assinatura cadastrada nesta página.</p>}
          <PageControls page={page} next={query.data.next} change={setPage} />
        </>
      )}
      <p role="status">{message}</p>
      {screen?.type === 'edit' && (
        <EditorForm title={selected ? 'Editar assinatura' : 'Nova assinatura'} onClose={close}
          onSave={async form => { await writeSubscription(client, selected, 'save', form); refresh('Assinatura salva.') }}>
          {selected?.status !== 'active' ? <>
            <label className="block">Supermercado
              <select className={inputClass} name="market" required defaultValue={selected?.supermarket_id ?? ''}>
                <option value="">Selecione</option>
                {activeMarkets.map(market => <option key={market.id} value={market.id}>{market.name}</option>)}
              </select>
            </label>
            <label className="block">Plano
              <select className={inputClass} name="plan" required defaultValue={selected?.plan_id ?? ''}>
                <option value="">Selecione</option>
                {activePlans.map(plan => <option key={plan.id} value={plan.id}>{plan.name}</option>)}
              </select>
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">Início (São Paulo)
                <input className={inputClass} name="start" type="date" required defaultValue={selected ? subscriptionDay(selected.starts_at) : todayLocal()} />
              </label>
              <label className="block">Último dia de vigência
                <input className={inputClass} name="end" type="date" defaultValue={subscriptionDay(selected?.ends_at, true)} />
              </label>
            </div>
          </> : <p>{marketName(selected.supermarket_id)} · {planName(selected.plan_id)} · {dateTextRange(selected)}</p>}
          <label className="block">Texto da página comercial
            <textarea className={inputClass} name="commercial_text" maxLength={2000} defaultValue={selected?.commercial_text ?? ''}
              aria-describedby="commercial-text-help" />
          </label>
          <p id="commercial-text-help" className="text-sm text-muted">Exibido na página do supermercado quando o benefício estiver vigente.</p>
        </EditorForm>
      )}
      {screen?.type === 'operation' && (
        <EditorForm title={actionLabel[screen.operation]} onClose={close} submitLabel={actionLabel[screen.operation]}
          onSave={async () => {
            await writeSubscription(client, screen.row, screen.operation)
            refresh(screen.operation === 'approve' ? 'Assinatura aprovada.' : 'Situação atualizada.')
          }}>
          <p>{marketName(screen.row.supermarket_id)} · {planName(screen.row.plan_id)} · {dateTextRange(screen.row)}</p>
          {screen.operation === 'approve' && <p>Os benefícios ficam disponíveis durante a vigência aprovada.</p>}
        </EditorForm>
      )}
      {screen?.type === 'report' && <ViewReport client={client} scope={scope} market={screen.row.supermarket_id} onClose={close} />}
    </main>
  )
}

function dateTextRange(row: Subscription) {
  const first = dateText(subscriptionDay(row.starts_at))
  return row.ends_at ? first + ' a ' + dateText(subscriptionDay(row.ends_at, true)) : 'Desde ' + first
}

