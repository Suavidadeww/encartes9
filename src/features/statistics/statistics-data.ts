import { z } from 'zod'
import type { AdminSupabase } from '../../lib/admin-supabase'
import { encodeCsv } from '../../lib/csv'

const count = z.number().int().nonnegative()
const nextDue = z.object({ id: z.uuid(), name: z.string(), due: z.string() })
export type Due = z.infer<typeof nextDue>
const dashboard = z.object({
  visitors: count, visits: count, views: count, published: count, scheduled: count, expiring: count, removed: count,
  failed: count, markets: count, flyer_due: z.array(nextDue),
  advertisers: count.optional(), campaigns: count.optional(), subscriptions: count.optional(), revenue_cents: count.optional(),
  campaign_due: z.array(nextDue).optional(), invoice_due: z.array(nextDue).optional(),
})
const totals = z.object({ visitors: count, visits: count, views: count, clicks: count })
const rank = z.object({ name: z.string(), total: count, market: z.string().nullish(), city: z.string().nullish() })
const report = z.object({
  total: totals, series: z.array(totals.extend({ period: z.iso.date() })),
  flyers: z.array(rank), markets: z.array(rank), campaigns: z.array(rank), sources: z.array(rank),
})
export type Report = z.infer<typeof report>
export type Ranking = z.infer<typeof rank>
export type Range = { start: string; end: string; group: 'day' | 'week' | 'month' }
export const metrics = { visitors: 'Sessões únicas por dia', visits: 'Páginas visitadas', views: 'Visualizações de encartes', clicks: 'Cliques patrocinados' } as const
export type Metric = keyof typeof metrics

export async function loadDashboard(client: AdminSupabase, signal: AbortSignal) {
  const { data, error } = await client.rpc('admin_dashboard').abortSignal(signal)
  if (error) throw error
  return dashboard.parse(data)
}

export async function loadReport(client: AdminSupabase, range: Range, signal: AbortSignal) {
  const { data, error } = await client.rpc('analytics_report', { first_day: range.start, last_day: range.end, bin: range.group }).abortSignal(signal)
  if (error) throw error
  return report.parse(data)
}

export function reportCsv(data: Report, range: Range) {
  const rows: (string | number)[][] = [
    ['Relatório de estatísticas próprias', range.start, range.end],
    ['Período', metrics.visitors, metrics.visits, metrics.views, metrics.clicks],
    ['Total', data.total.visitors, data.total.visits, data.total.views, data.total.clicks],
    ...data.series.map(row => [row.period, row.visitors, row.visits, row.views, row.clicks]),
  ]
  for (const [label, items] of [
    ['Supermercados por visualizações', data.markets], ['Encartes por visualizações', data.flyers],
    ['Campanhas por cliques', data.campaigns], ['Origens por páginas visitadas', data.sources],
  ] as const) {
    rows.push([], [label, 'Cidade ou supermercado', 'Total'])
    rows.push(...items.map(row => [row.name, row.city ?? row.market ?? '', row.total]))
  }
  return encodeCsv(rows)
}

