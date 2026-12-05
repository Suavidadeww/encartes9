import { FunctionsHttpError } from '@supabase/supabase-js'
import { z } from 'zod'
import type { AdminSupabase } from '../../lib/admin-supabase'
import { flyerMimeTypes } from '../../../supabase/functions/_shared/file-signature'
import type { Validity } from '../../../supabase/functions/_shared/validity'

export const flyerSchema = z.object({
  id: z.uuid(), city_id: z.uuid(), supermarket_id: z.uuid(), category_id: z.uuid(),
  title: z.string(), slug: z.string(), description: z.string().nullable(),
  status: z.enum(['draft', 'scheduled', 'published', 'unpublished']),
  valid_from: z.string().nullable(), valid_until: z.string().nullable(),
  validity_source: z.enum(['ai', 'ocr', 'manual', 'default']).nullable(),
  validity_confidence: z.number().nullable(), validity_evidence: z.string().nullable(),
  purge_failed_at: z.string().nullable(), purge_token: z.string().nullable(), updated_at: z.string(),
})
export type Flyer = z.infer<typeof flyerSchema>

export const fileSchema = z.object({
  id: z.uuid(), storage_path: z.string(), mime_type: z.enum(flyerMimeTypes), size_bytes: z.number(),
  width: z.number(), height: z.number(), page_count: z.number(), sort_order: z.number(),
  thumb_paths: z.record(z.string(), z.string()),
})
export type FlyerFile = z.infer<typeof fileSchema>

export const limitsSchema = z.object({
  image_mb: z.number(), pdf_mb: z.number(), max_pages: z.number(), max_validity_days: z.number(),
  default_validity_days: z.number(), require_manual_dates: z.boolean(),
})
export type FlyerLimits = z.infer<typeof limitsSchema>

export type Dates = {
  start: string
  end: string
  source: 'manual' | 'ai' | 'ocr' | 'default'
  confidence: number | null
  evidence: string | null
}
export type Fields = { title: string; slug: string; market: string; category: string; description: string }
export type FlyerOperation = 'save' | 'publish' | 'schedule' | 'unpublish' | 'archive'
export type Suggestion = { source: 'ai' | 'ocr'; value: Validity }

const errors: Record<string, string> = {
  invalid_flyer_fields: 'Preencha o título e use um endereço válido.',
  invalid_supermarket: 'Selecione um supermercado válido.',
  invalid_category: 'Selecione uma categoria válida.',
  invalid_publication_dates: 'Confira as datas e se o início corresponde à publicação ou ao agendamento.',
  invalid_validity_range: 'Confira o intervalo de validade e o limite de dias.',
  requires_valid_files: 'Envie os arquivos antes de publicar ou agendar.',
  inactive_market_or_city: 'O supermercado e a cidade precisam estar ativos.',
  flyer_changed: 'O encarte mudou em outro acesso. Reabra o cadastro para continuar.',
  flyer_plan_limit: 'O limite de encartes ativos do plano foi atingido neste período. Ajuste as datas ou libere uma vaga.',
  public_slug_locked: 'O endereço de um encarte já publicado ou agendado é preservado.',
}
export function flyerError(error: unknown) {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object') {
    if ('message' in error && typeof error.message === 'string' && errors[error.message]) return errors[error.message]
    if ('code' in error && error.code === '23505') return 'Esse endereço já foi usado nesta cidade.'
  }
  return 'Não foi possível concluir a operação.'
}

export async function edge<T>(client: AdminSupabase, name: string, body: Record<string, unknown>, schema: z.ZodType<T>, signal?: AbortSignal) {
  const { data, error } = await client.functions.invoke(name, { body, signal })
  if (error instanceof FunctionsHttpError) {
    const parsed = z.object({ error: z.string() }).safeParse(await error.context.json().catch(() => null))
    throw new Error(parsed.success ? parsed.data.error : 'Não foi possível acessar a função.')
  }
  if (error) throw error
  return schema.parse(data)
}

export async function saveFlyer(client: AdminSupabase, flyer: Flyer | null, operation: FlyerOperation, fields: Fields, dates: Dates) {
  const { data, error } = await client.rpc('write_flyer', {
    flyer_id: flyer?.id ?? null,
    expected_version: flyer?.updated_at ?? null,
    operation,
    fields: {
      title: fields.title, slug: fields.slug, description: fields.description,
      supermarket_id: fields.market, category_id: fields.category,
      valid_from: dates.start || null, valid_until: dates.end || null, validity_source: dates.source,
      validity_confidence: dates.confidence, validity_evidence: dates.evidence,
    },
  })
  if (error) throw error
  return flyerSchema.parse(data)
}

export async function reloadFlyer(client: AdminSupabase, id: string) {
  const { data, error } = await client.from('flyers').select('*').eq('id', id).single()
  if (error) throw error
  return flyerSchema.parse(data)
}

export async function loadFiles(client: AdminSupabase, id: string) {
  const { data, error } = await client.from('flyer_files').select('*').eq('flyer_id', id).order('sort_order')
  if (error) throw error
  return z.array(fileSchema).parse(data)
}

export const flyerPageSize = 15
export async function loadFlyers(client: AdminSupabase, search: string, status: string, page: number, signal: AbortSignal) {
  const start = page * flyerPageSize
  let query = client.from('flyers').select('*', { count: 'exact' })
    .order('updated_at', { ascending: false }).order('id')
    .range(start, start + flyerPageSize - 1).abortSignal(signal)
  if (search) query = query.ilike('title', `%${search.replace(/[%_*\\]/g, '\\$&')}%`)
  query = status === 'purge_failed' ? query.not('purge_failed_at', 'is', null) : query.is('deleted_at', null)
  const selected = flyerSchema.shape.status.safeParse(status)
  if (selected.success) query = query.eq('status', selected.data)
  const { data, error, count } = await query
  if (error) throw error
  return { records: z.array(flyerSchema).parse(data), total: count ?? 0 }
}

export async function loadMarketOptions(client: AdminSupabase, signal: AbortSignal) {
  const markets: { id: string; name: string; slug: string; city_id: string; category_id: string; active: boolean; deleted_at: string | null }[] = []
  for (let start = 0; ; start += 250) {
    const { data, error } = await client.from('supermarkets').select('id,name,slug,city_id,category_id,active,deleted_at')
      .order('name').order('id').range(start, start + 249).abortSignal(signal)
    if (error) throw error
    markets.push(...data)
    if (data.length < 250) return markets
  }
}

export async function loadFlyerLimits(client: AdminSupabase, signal: AbortSignal) {
  const { data, error } = await client.rpc('flyer_limits').abortSignal(signal)
  if (error) throw error
  return limitsSchema.parse(data)
}

export async function orderFiles(client: AdminSupabase, flyer: Flyer, files: FlyerFile[]) {
  const { error } = await client.rpc('reorder_flyer_files', {
    target: flyer.id, version: flyer.updated_at, ordered_ids: files.map(file => file.id),
  })
  if (error) throw error
}
