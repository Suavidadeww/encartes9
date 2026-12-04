import { useState } from 'react'
import type { FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { inputClass, primaryButton, secondaryButton } from '../catalog/CatalogDialog'
import { dateText, todayLocal } from '../commercial/commercial-data'
import { downloadCsv } from '../../lib/csv'
import { loadReport, metrics, reportCsv } from './statistics-data'
import type { Metric, Range, Ranking, Report } from './statistics-data'
import { countLabel } from './DashboardPage'
import type { AdminStatsProps } from './DashboardPage'

const presets = { today: 'Hoje', week: 'Últimos 7 dias', month: 'Últimos 30 dias', custom: 'Personalizado' } as const
type Preset = keyof typeof presets
const groups = { day: 'Dia', week: 'Semana', month: 'Mês' } as const
const metricKeys = Object.keys(metrics) as Metric[]

function earlier(date: string, days: number) {
  const start = new Date(date + 'T12:00:00Z')
  start.setUTCDate(start.getUTCDate() - days)
  return start.toISOString().slice(0, 10)
}

function initialRange(): Range {
  const end = todayLocal()
  return { start: earlier(end, 6), end, group: 'day' }
}

function Timeline({ data, range }: { data: Report; range: Range }) {
  const [metric, setMetric] = useState<Metric>('views')
  const largest = Math.max(1, ...data.series.map(row => row[metric]))
  return (
    <section className="space-y-3 rounded-panel border border-ink/15 bg-paper p-4" aria-labelledby="stats-timeline">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold" id="stats-timeline">Evolução no período</h2>
          <p className="text-sm text-muted">{dateText(range.start)} a {dateText(range.end)} · {groups[range.group]}</p>
        </div>
        <label className="text-sm font-semibold">Métrica do gráfico
          <select className={inputClass} value={metric} onChange={event => {
            const selected = metricKeys.find(key => key === event.target.value)
            if (selected) setMetric(selected)
          }}>
            {metricKeys.map(key => <option key={key} value={key}>{metrics[key]}</option>)}
          </select>
        </label>
      </div>
      <div className="overflow-auto" aria-hidden="true">
        <div className="flex min-h-32 items-end gap-2 border-b border-ink/20">
          {data.series.map(row => (
            <div key={row.period} className="flex min-w-10 flex-1 flex-col items-center gap-1 text-xs">
              <span className="tabular-nums">{countLabel.format(row[metric])}</span>
              <div className="w-full max-w-12 rounded-t-sm bg-brand" style={{ height: 106 * row[metric] / largest }} />
              <span className="whitespace-nowrap text-muted">{row.period.slice(5).split('-').reverse().join('/')}</span>
            </div>
          ))}
        </div>
      </div>
      <details>
        <summary className="cursor-pointer font-semibold">Ver dados do gráfico</summary>
        <div className="mt-3 overflow-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-ink/20">
              <th className="p-2 text-start" scope="col">Período</th>
              {metricKeys.map(key => <th className="p-2 text-end" key={key} scope="col">{metrics[key]}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-ink/10">
              {data.series.map(row => <tr key={row.period}>
                <th className="whitespace-nowrap p-2 text-start" scope="row">{dateText(row.period)}</th>
                {metricKeys.map(key => <td className="p-2 text-end tabular-nums" key={key}>{countLabel.format(row[key])}</td>)}
              </tr>)}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  )
}

function RankList({ title, rows }: { title: string; rows: Ranking[] }) {
  return (
    <section className="min-w-0 rounded-panel border border-ink/15 bg-paper p-4">
      <h2 className="font-bold">{title}</h2>
      {rows.length ? <ol className="mt-2 divide-y divide-ink/10">
        {rows.map((row, index) => (
          <li key={row.name + ':' + index} className="flex justify-between gap-4 py-2">
            <div className="min-w-0 break-words text-sm">
              <p>{row.name === 'direto' ? 'Acesso direto' : row.name}</p>
              {(row.market || row.city) && <p className="text-xs text-muted">{row.market || row.city}</p>}
            </div>
            <span className="font-semibold tabular-nums">{countLabel.format(row.total)}</span>
          </li>
        ))}
      </ol> : <p className="mt-2 text-sm text-muted">Sem registros no período.</p>}
    </section>
  )
}

export function StatisticsPage({ client, scope }: AdminStatsProps) {
  const [preset, setPreset] = useState<Preset>('week')
  const [range, setRange] = useState(initialRange)
  const [draft, setDraft] = useState(initialRange)
  const [error, setError] = useState('')
  const query = useQuery({
    queryKey: ['analytics-report', scope, range], queryFn: ({ signal }) => loadReport(client, range, signal),
    retry: false, staleTime: 30_000, gcTime: 0,
  })
  function selectPreset(next: Preset) {
    setPreset(next)
    if (next === 'custom') return
    const today = todayLocal()
    const days = next === 'today' ? 0 : next === 'week' ? 6 : 29
    setDraft({ start: earlier(today, days), end: today, group: 'day' })
  }
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const days = (Date.parse(draft.end) - Date.parse(draft.start)) / 86_400_000
    if (!Number.isFinite(days) || days < 0 || days > 365 || draft.end > todayLocal()) {
      setError('Escolha um período válido de até 366 dias, com término até hoje.')
      return
    }
    setError('')
    setRange(draft)
  }
  const data = query.data
  return (
    <main className="mx-auto max-w-6xl space-y-6 px-gutter py-8">
      <header>
        <h1 className="text-3xl font-bold tracking-tight">Estatísticas</h1>
        <p className="mt-1 text-sm text-muted">Audiência e cliques próprios com consentimento.</p>
      </header>
      <form className="flex flex-wrap items-end gap-3" onSubmit={apply}>
        <label>Período
          <select className={inputClass} value={preset} onChange={event => {
            const next = (Object.keys(presets) as Preset[]).find(key => key === event.target.value)
            if (next) selectPreset(next)
          }}>
            {Object.entries(presets).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        {preset === 'custom' && <>
          <label>De<input className={inputClass} type="date" value={draft.start} onChange={event => setDraft({ ...draft, start: event.target.value })} required /></label>
          <label>Até<input className={inputClass} type="date" value={draft.end} max={todayLocal()} onChange={event => setDraft({ ...draft, end: event.target.value })} required /></label>
        </>}
        <label>Agrupar por
          <select className={inputClass} value={draft.group} onChange={event => {
            const group = event.target.value
            if (group === 'day' || group === 'week' || group === 'month') setDraft({ ...draft, group })
          }}>
            {Object.entries(groups).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <button className={primaryButton} type="submit">Atualizar relatório</button>
        <button className={secondaryButton} type="button" disabled={!data || query.isFetching || query.isError}
          onClick={() => { if (data) downloadCsv('encarte-estatisticas.csv', reportCsv(data, range)) }}>Exportar CSV</button>
      </form>
      {error && <p role="alert" className="text-red-800">{error}</p>}
      {query.isPending && <p role="status">Carregando relatório…</p>}
      {query.isError && <p role="alert">Não foi possível carregar o relatório. <button className={secondaryButton} type="button" onClick={() => void query.refetch()}>Tentar novamente</button></p>}
      {data && <>
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {metricKeys.map(key => <div className="rounded-panel border border-ink/15 p-4" key={key}>
            <dt className="text-sm font-semibold text-muted">{metrics[key]}</dt>
            <dd className="text-2xl font-bold tabular-nums">{countLabel.format(data.total[key])}</dd>
          </div>)}
        </dl>
        <p className="text-sm text-muted">Uma sessão pode contar novamente em outro dia. Datas seguem o horário de São Paulo.</p>
        <Timeline data={data} range={range} />
        <div className="grid gap-3 md:grid-cols-2">
          <RankList title="Supermercados mais vistos" rows={data.markets} />
          <RankList title="Encartes mais vistos" rows={data.flyers} />
          <RankList title="Cliques por campanha" rows={data.campaigns} />
          <RankList title="Origem das visitas" rows={data.sources} />
        </div>
      </>}
    </main>
  )
}

