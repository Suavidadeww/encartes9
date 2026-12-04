import { z } from 'zod'
import { encodeCsv } from '../../lib/csv'
import type { AdminSupabase } from '../../lib/admin-supabase'
import { brlCents, readText } from '../ads/ad-admin-data'
import { edge } from '../flyers/flyer-data'
import { allRows, commercialMarkets, moneyInput, pageSize, plansList, subscriptionDay } from './commercial-data'
import type { FinanceRecord, FinanceStatus } from './types'

export const financeStatusLabel: Record<FinanceStatus, string> = {
  pending: 'Pendente', paid: 'Recebido', overdue: 'Vencido', cancelled: 'Cancelado',
}
export type FinanceFilters = { from: string; to: string; status: FinanceStatus | '' }
export const emptyFilters: FinanceFilters = { from: '', to: '', status: '' }

export async function financeOptions(client: AdminSupabase, signal: AbortSignal) {
  const [markets, advertisers, plans, subscriptions, campaigns] = await Promise.all([
    commercialMarkets(client, signal),
    allRows((from, to) => client.from('advertisers').select('id,name,deleted_at').order('name').order('id').range(from, to).abortSignal(signal)),
    plansList(client, signal),
    allRows((from, to) => client.from('subscriptions').select('id,supermarket_id,plan_id,starts_at')
      .order('created_at', { ascending: false }).order('id').range(from, to).abortSignal(signal)),
    allRows((from, to) => client.from('ad_campaigns').select('id,name,advertiser_id').order('name').order('id')
      .range(from, to).abortSignal(signal)),
  ])
  const marketNames = new Map(markets.map(item => [item.id, item.name]))
  const advertiserNames = new Map(advertisers.map(item => [item.id, item.name]))
  const planNames = new Map(plans.map(item => [item.id, item.name]))
  return {
    markets, advertisers, marketNames, advertiserNames,
    subscriptions: subscriptions.map(item => ({
      id: item.id, name: [marketNames.get(item.supermarket_id) ?? 'Supermercado', planNames.get(item.plan_id) ?? 'Plano',
        subscriptionDay(item.starts_at).split('-').reverse().join('/')].join(' · '),
    })),
    campaigns: campaigns.map(item => ({ id: item.id, name: (advertiserNames.get(item.advertiser_id) ?? 'Anunciante') + ' · ' + item.name })),
  }
}
export type FinanceOptions = Awaited<ReturnType<typeof financeOptions>>

const kinds = ['supermarket', 'advertiser', 'subscription', 'campaign'] as const
export type FinanceKind = typeof kinds[number]
export const kindLabel: Record<FinanceKind, string> = {
  supermarket: 'Supermercado', advertiser: 'Anunciante', subscription: 'Assinatura / plano', campaign: 'Campanha',
}
const linkFields = { supermarket: 'supermarket_id', advertiser: 'advertiser_id', subscription: 'subscription_id', campaign: 'campaign_id' } as const

export function recordLink(row?: FinanceRecord): { kind: FinanceKind; id: string } {
  if (row?.subscription_id) return { kind: 'subscription', id: row.subscription_id }
  if (row?.campaign_id) return { kind: 'campaign', id: row.campaign_id }
  if (row?.advertiser_id) return { kind: 'advertiser', id: row.advertiser_id }
  return { kind: 'supermarket', id: row?.supermarket_id ?? '' }
}

export function financeCustomer(row: FinanceRecord, options: FinanceOptions) {
  return (row.supermarket_id && options.marketNames.get(row.supermarket_id))
    || (row.advertiser_id && options.advertiserNames.get(row.advertiser_id)) || 'Empresa'
}

export function financeReference(row: FinanceRecord, options: FinanceOptions) {
  if (row.campaign_id) return options.campaigns.find(item => item.id === row.campaign_id)?.name ?? 'Campanha'
  if (row.subscription_id) return options.subscriptions.find(item => item.id === row.subscription_id)?.name ?? 'Assinatura'
  return ''
}

function filtered(client: AdminSupabase, filters: FinanceFilters, first: number, last: number, signal: AbortSignal) {
  const query = client.from('financial_records_v').select('*').order('due_on', { ascending: false }).order('id')
    .range(first, last).abortSignal(signal)
  if (filters.from) query.gte('due_on', filters.from)
  if (filters.to) query.lte('due_on', filters.to)
  if (filters.status) query.eq('status', filters.status)
  return query
}

export async function financePage(client: AdminSupabase, filters: FinanceFilters, page: number, signal: AbortSignal) {
  const offset = page * pageSize
  const { data, error } = await filtered(client, filters, offset, offset + pageSize, signal)
  if (error) throw error
  return { rows: data.slice(0, pageSize), next: data.length > pageSize }
}

export const financeExportRows = (client: AdminSupabase, filters: FinanceFilters, signal: AbortSignal) =>
  allRows((from, to) => filtered(client, filters, from, to, signal))

async function receiptBase64(input: FormDataEntryValue | null) {
  if (!(input instanceof File) || !input.size) return undefined
  if (input.size > 8 * 1024 * 1024 || !['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(input.type)) {
    throw new Error('Use um comprovante PDF, JPEG, PNG ou WebP de até 8 MB.')
  }
  const reader = new FileReader()
  return new Promise<string>((resolve, reject) => {
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(new Error('Não foi possível ler o comprovante.'))
    reader.readAsDataURL(input)
  })
}

export async function saveFinance(client: AdminSupabase, row: FinanceRecord | undefined, form: FormData) {
  const kind = kinds.find(item => item === readText(form, 'kind'))
  const reference = readText(form, 'reference')
  if (!kind || !reference) throw new Error('Selecione a empresa, a assinatura ou a campanha.')
  const value = brlCents(readText(form, 'value'))
  if (!value) throw new Error('Informe um valor acima de zero.')
  const status = readText(form, 'status')
  const received = readText(form, 'received') || null
  const receipt = await receiptBase64(form.get('receipt'))
  return edge(client, 'finance-record', {
    action: 'save', id: row?.id ?? null, version: row?.updated_at ?? null,
    fields: {
      supermarket_id: null, advertiser_id: null, subscription_id: null, campaign_id: null, [linkFields[kind]]: reference,
      value_cents: value, due_on: readText(form, 'due'), received_on: status === 'paid' ? received : null,
      status, payment_method: readText(form, 'payment_method') || null, notes: readText(form, 'notes') || null,
    },
    receipt, remove_receipt: form.has('remove_receipt'),
  }, z.object({ id: z.uuid() }))
}

export async function signedReceipt(client: AdminSupabase, id: string) {
  const { url } = await edge(client, 'finance-record', { action: 'receipt', id },
    z.object({ url: z.url({ protocol: /^https?$/ }) }))
  return url
}

export function financeCsv(rows: FinanceRecord[], options: FinanceOptions) {
  const header = ['Empresa', 'Plano ou campanha', 'Valor (R$)', 'Vencimento', 'Recebimento', 'Forma de pagamento', 'Status', 'Observações']
  const content = rows.map(row => [
    financeCustomer(row, options), financeReference(row, options), moneyInput(row.value_cents),
    row.due_on, row.received_on ?? '', row.payment_method ?? '', financeStatusLabel[row.status], row.notes ?? '',
  ])
  return encodeCsv([header, ...content])
}

