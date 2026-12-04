import type { AdminSupabase } from '../../lib/admin-supabase'
import { toSlug } from '../catalog/catalog-data'
import { brlCents, readText } from '../ads/ad-admin-data'
import type { Json } from '../../types/database'
import { benefits, periods } from './types'
import type { Plan, PlanFields, Subscription, SubscriptionOperation } from './types'

export const periodLabel = { monthly: 'Mensal', yearly: 'Anual', one_time: 'Única' }
export const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
export const moneyInput = (cents: number) => (cents / 100).toFixed(2).replace('.', ',')
const zone = 'America/Sao_Paulo'
const localDay = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
export const dayLabel = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: 'UTC' })
export const timestampLabel = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: zone })
export const todayLocal = () => localDay.format(new Date())
export const dateText = (value: string) => dayLabel.format(new Date(value + 'T12:00:00Z'))
export const subscriptionDay = (value?: string | null, lastDay = false) =>
  value ? localDay.format(new Date(Date.parse(value) - (lastDay ? 1 : 0))) : ''

export const pageSize = 20

export async function allRows<T>(request: (first: number, last: number) => PromiseLike<{ data: T[] | null; error: unknown }>) {
  const results: T[] = []
  const size = 250
  for (let first = 0; ; first += size) {
    const { data, error } = await request(first, first + size - 1)
    if (error) throw error
    results.push(...(data ?? []))
    if (!data || data.length < size) return results
  }
}

export const commercialMarkets = (client: AdminSupabase, signal: AbortSignal) =>
  allRows((from, to) => client.from('supermarkets').select('id,name,active,deleted_at').order('name').order('id')
    .range(from, to).abortSignal(signal))

export const plansList = (client: AdminSupabase, signal: AbortSignal) =>
  allRows((from, to) => client.from('plans').select('*').order('price_cents').order('name').order('id')
    .range(from, to).abortSignal(signal))

export async function subscriptionPage(client: AdminSupabase, page: number, signal: AbortSignal) {
  const offset = page * pageSize
  const { data, error } = await client.from('subscriptions').select('*').is('deleted_at', null)
    .order('created_at', { ascending: false }).order('id').range(offset, offset + pageSize).abortSignal(signal)
  if (error) throw error
  return { rows: data.slice(0, pageSize), next: data.length > pageSize }
}

export function selectedBenefits(value: Json) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  return (Object.keys(benefits) as (keyof typeof benefits)[]).filter(key => value[key] === true)
}

export async function savePlan(client: AdminSupabase, previous: Plan | undefined, form: FormData) {
  const name = readText(form, 'name')
  const slug = previous?.slug ?? toSlug(name)
  const billing = periods.find(period => period === readText(form, 'billing'))
  const maximum = readText(form, 'maximum')
  const cap = maximum ? Number(maximum) : null
  if (!name || !slug || !billing || (cap !== null && (!Number.isInteger(cap) || cap <= 0 || cap > 2_147_483_647))) {
    throw new Error('Confira o nome, a periodicidade e o limite de encartes.')
  }
  const price = brlCents(readText(form, 'price'))
  const active = form.has('active')
  if (slug === 'gratuito' && price !== 0) throw new Error('O plano Gratuito deve ter preço zero.')
  if (active && ['essencial', 'destaque'].includes(slug) && price === 0) {
    throw new Error('Defina um preço acima de zero antes de ativar este plano.')
  }
  const fields: PlanFields = {
    name, slug, price_cents: price, billing_period: billing, max_active_flyers: cap, active,
    benefits: Object.fromEntries(Object.keys(benefits).map(key => [key, form.has(key)])),
  }
  const mutation = previous
    ? client.from('plans').update(fields).eq('id', previous.id).eq('updated_at', previous.updated_at).is('deleted_at', null)
    : client.from('plans').insert(fields)
  const { data, error } = await mutation.select('id').maybeSingle()
  if (error?.code === '23505') throw new Error('Já existe um plano com esse nome.')
  if (error || !data) throw new Error('Não foi possível salvar o plano. Reabra o cadastro e tente novamente.')
}

export async function writeSubscription(client: AdminSupabase, row: Subscription | undefined, operation: SubscriptionOperation, form?: FormData) {
  const fields: Record<string, string | null> = {}
  if (form) {
    fields.commercial_text = readText(form, 'commercial_text') || null
    if (row?.status !== 'active') {
      const end = readText(form, 'end')
      fields.supermarket_id = readText(form, 'market')
      fields.plan_id = readText(form, 'plan')
      const start = readText(form, 'start')
      if (end && end < start) throw new Error('O último dia deve ser igual ou posterior ao início.')
      fields.starts_on = start
      fields.ends_on = end || null
    }
  }
  const { error, data } = await client.rpc('write_subscription', {
    target: row?.id ?? null, version: row?.updated_at ?? null, operation, fields,
  })
  if (error?.message === 'subscription_period_overlap') throw new Error('Já existe uma assinatura aprovada para este supermercado em parte do período.')
  if (error?.message === 'invalid_subscription_fields') throw new Error('Confira as datas e se o plano e o supermercado estão ativos.')
  if (error || !data) throw new Error('A assinatura mudou ou a operação está indisponível. Reabra o cadastro.')
}

export function subscriptionStatus(row: Subscription, now: number) {
  if (row.status === 'pending') return 'Aguardando aprovação'
  if (row.status === 'cancelled') return 'Cancelada'
  if (row.status === 'ended' || (row.ends_at && Date.parse(row.ends_at) <= now)) return 'Encerrada'
  return Date.parse(row.starts_at) > now ? 'Programada' : 'Ativa'
}

