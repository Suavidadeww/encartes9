import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import type { AdminSupabase } from '../../lib/admin-supabase'
import { secondaryButton } from '../catalog/CatalogDialog'
import { dateText, money, timestampLabel } from '../commercial/commercial-data'
import { FlyerAlerts } from '../flyers/FlyerAlerts'
import { loadDashboard } from './statistics-data'
import type { Due } from './statistics-data'

export const countLabel = new Intl.NumberFormat('pt-BR')
export type AdminStatsProps = { client: AdminSupabase; scope: string }

function Metrics({ values }: { values: { label: string; value: number; currency?: boolean }[] }) {
  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {values.map(item => (
        <div key={item.label} className="min-w-0 rounded-panel border border-ink/15 bg-paper p-4">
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
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Painel administrativo</h1>
          <p className="mt-2 text-sm text-muted">{owner ? 'Perfil proprietário' : 'Perfil editor'}</p>
        </div>
        {owner && <Link className={secondaryButton + ' inline-flex items-center'} to="/admin/estatisticas">Abrir relatórios</Link>}
      </header>
      <FlyerAlerts client={client} scope={scope} aiOnly />
      {query.isPending && <p role="status">Carregando indicadores…</p>}
      {query.isError && <p role="alert">Não foi possível atualizar o painel. <button type="button" className={secondaryButton} onClick={() => void query.refetch()}>Tentar novamente</button></p>}
      {result && (
        <>
          <section className="space-y-3" aria-labelledby="dashboard-audience">
            <h2 className="text-xl font-bold" id="dashboard-audience">Audiência de hoje</h2>
            <Metrics values={[
              { label: 'Sessões visitantes', value: result.visitors }, { label: 'Páginas visitadas', value: result.visits },
              { label: 'Visualizações de encartes', value: result.views },
            ]} />
          </section>
          <section className="space-y-3" aria-labelledby="dashboard-catalog">
            <h2 className="text-xl font-bold" id="dashboard-catalog">Catálogo</h2>
            <Metrics values={[
              { label: 'Encartes publicados', value: result.published }, { label: 'Encartes agendados', value: result.scheduled },
              { label: 'Vencem em até 2 dias', value: result.expiring }, { label: 'Supermercados ativos', value: result.markets },
              { label: 'Removidos automaticamente', value: result.removed }, { label: 'Falhas de purga', value: result.failed },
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
          <section className="space-y-3" aria-labelledby="dashboard-deadlines">
            <h2 className="text-xl font-bold" id="dashboard-deadlines">Próximos vencimentos</h2>
            <div className="grid gap-3 lg:grid-cols-3">
              <DueList title="Encartes" rows={result.flyer_due} href="/admin/encartes" />
              {owner && result.campaign_due && <DueList title="Campanhas" rows={result.campaign_due} href="/admin/campanhas" />}
              {owner && result.invoice_due && <DueList title="Cobranças" rows={result.invoice_due} href="/admin/financeiro" />}
            </div>
          </section>
        </>
      )}
    </main>
  )
}

