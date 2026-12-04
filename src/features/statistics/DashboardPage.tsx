import { useQuery } from '@tanstack/react-query'
import { Upload } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { AdminSupabase } from '../../lib/admin-supabase'
import { primaryButton, secondaryButton } from '../catalog/CatalogDialog'
import { dateText, money, timestampLabel } from '../commercial/commercial-data'
import { FlyerAlerts } from '../flyers/FlyerAlerts'
import { loadDashboard } from './statistics-data'
import type { Due } from './statistics-data'

export const countLabel = new Intl.NumberFormat('pt-BR')
export type AdminStatsProps = { client: AdminSupabase; scope: string }

function Metrics({ values }: { values: { label: string; value: number; currency?: boolean }[] }) {
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-panel border border-ink/10 bg-ink/10 sm:flex sm:flex-wrap">
      {values.map(item => (
        <div key={item.label} className="min-w-0 bg-paper p-4 sm:flex-1 sm:basis-32">
          <dt className="text-sm font-semibold text-muted">{item.label}</dt>
          <dd className="mt-1 break-words text-2xl font-bold tabular-nums">
            {item.currency ? money.format(item.value / 100) : countLabel.format(item.value)}
          </dd>
        </div>
      ))}
    </dl>
  )
}

function DueList({ title, rows, href }: { title: string; rows: Due[]; href: string }) {
  return (
    <section className="min-w-0 rounded-panel border border-ink/15 bg-paper p-4">
      <h3 className="font-bold"><Link className="underline underline-offset-4" to={href}>{title}</Link></h3>
      {rows.length ? (
        <ul className="divide-y divide-ink/10">
          {rows.map(row => (
            <li className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2 text-sm" key={row.id}>
              <span className="min-w-0 break-words">{row.name}</span>
              <time className="whitespace-nowrap text-muted" dateTime={row.due}>
                {row.due.length === 10 ? dateText(row.due) : timestampLabel.format(new Date(row.due))}
              </time>
            </li>
          ))}
        </ul>
      ) : <p className="mt-2 text-sm text-muted">Sem vencimentos nos próximos 7 dias.</p>}
    </section>
  )
}

export function DashboardPage({ client, scope, owner }: AdminStatsProps & { owner: boolean }) {
  const query = useQuery({
    queryKey: ['admin-dashboard', scope], queryFn: ({ signal }) => loadDashboard(client, signal),
    retry: false, refetchInterval: 60_000, gcTime: 0,
  })
  const result = query.data
  return (
    <main className="mx-auto max-w-6xl space-y-6 px-gutter py-8">
      <header className="contrast-surface flex flex-wrap items-end justify-between gap-3 rounded-panel px-5 py-6 sm:p-7">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Painel administrativo</h1>
          <p className="mt-2 text-sm text-muted-inverse">{owner ? 'Perfil proprietário' : 'Perfil editor'}</p>
        </div>
        <Link className={`${primaryButton} inline-flex items-center gap-2`} to="/admin/encartes?novo=1">
          <Upload aria-hidden="true" size={17} /> Adicionar encarte
        </Link>
      </header>
      <FlyerAlerts client={client} scope={scope} aiOnly />
      {query.isPending && <p role="status">Carregando indicadores…</p>}
      {query.isError && <p role="alert">Não foi possível atualizar o painel. <button type="button" className={secondaryButton} onClick={() => void query.refetch()}>Tentar novamente</button></p>}
      {result && (
        <>
          <section className="space-y-3" aria-labelledby="dashboard-catalog">
            <h2 className="text-xl font-bold" id="dashboard-catalog">Catálogo</h2>
            <Metrics values={[
              { label: 'Encartes publicados', value: result.published }, { label: 'Encartes agendados', value: result.scheduled },
              { label: 'Vencem em até 2 dias', value: result.expiring }, { label: 'Supermercados ativos', value: result.markets },
            ]} />
          </section>
          <section className="space-y-3" aria-labelledby="dashboard-deadlines">
            <h2 className="text-xl font-bold" id="dashboard-deadlines">Próximos vencimentos</h2>
            {result.flyer_due.length || result.campaign_due?.length || result.invoice_due?.length ? (
              <div className="grid gap-3 xl:grid-cols-3">
                {result.flyer_due.length > 0 && <DueList title="Encartes a vencer" rows={result.flyer_due} href="/admin/encartes" />}
                {owner && Boolean(result.campaign_due?.length) && <DueList title="Campanhas" rows={result.campaign_due!} href="/admin/campanhas" />}
                {owner && Boolean(result.invoice_due?.length) && <DueList title="Cobranças" rows={result.invoice_due!} href="/admin/financeiro" />}
              </div>
            ) : <p className="rounded-panel bg-ice p-4 text-sm text-muted">Sem vencimentos nos próximos 7 dias.</p>}
          </section>
          <section className="space-y-3" aria-labelledby="dashboard-audience">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xl font-bold" id="dashboard-audience">Audiência de hoje</h2>
              {owner && <Link className="inline-flex min-h-10 items-center text-sm font-semibold underline underline-offset-4" to="/admin/estatisticas">Abrir relatórios</Link>}
            </div>
            <Metrics values={[
              { label: 'Sessões visitantes', value: result.visitors }, { label: 'Páginas visitadas', value: result.visits },
              { label: 'Visualizações de encartes', value: result.views },
            ]} />
          </section>
          {owner && result.revenue_cents !== undefined && result.advertisers !== undefined && result.campaigns !== undefined && result.subscriptions !== undefined && (
            <section className="space-y-3" aria-labelledby="dashboard-business">
              <h2 className="text-xl font-bold" id="dashboard-business">Comercial</h2>
              <Metrics values={[
                { label: 'Anunciantes ativos', value: result.advertisers }, { label: 'Campanhas em andamento', value: result.campaigns },
                { label: 'Assinaturas vigentes', value: result.subscriptions },
                { label: 'Receita registrada acumulada', value: result.revenue_cents, currency: true },
              ]} />
            </section>
          )}
          <details className="rounded-panel border border-ink/10 p-4">
            <summary className="cursor-pointer font-semibold">Histórico de remoções</summary>
            <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm">
              <div><dt className="text-muted">Removidos automaticamente</dt><dd className="font-bold">{countLabel.format(result.removed)}</dd></div>
              <div><dt className="text-muted">Falhas de purga</dt><dd className="font-bold">{countLabel.format(result.failed)}</dd></div>
            </dl>
          </details>
        </>
      )}
    </main>
  )
}

