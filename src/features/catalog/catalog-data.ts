import type { AdminSupabase } from '../../lib/admin-supabase'
import type {
  CatalogRow, CategoryInput, CategoryRow, CityInput, CityRow, SupermarketInput, SupermarketRow,
} from '../../types/database'

export type CatalogKind = 'cities' | 'categories' | 'supermarkets'
export type EntityRow = CategoryRow | CityRow | SupermarketRow
export type EntityInput =
  | { kind: 'cities'; values: CityInput }
  | { kind: 'categories'; values: CategoryInput }
  | { kind: 'supermarkets'; values: SupermarketInput }

export type Filters = {
  search: string
  status: 'all' | 'active' | 'inactive' | 'archived'
  city: string
  category: string
}

export const initialFilters: Filters = { search: '', status: 'all', city: '', category: '' }
export const pageSize = 15

export function normalizeSearch(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
}

export function toSlug(value: string) {
  return normalizeSearch(value).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

function marketQuery(client: AdminSupabase, filters: Filters) {
  const query = client.from('supermarkets').select('*', { count: 'exact' })
  if (filters.city) query.eq('city_id', filters.city)
  if (filters.category) query.eq('category_id', filters.category)
  return query
}

export async function fetchCatalog(
  client: AdminSupabase, kind: CatalogKind, filters: Filters, page: number, signal: AbortSignal,
) {
  const start = page * pageSize
  let query = (kind === 'supermarkets' ? marketQuery(client, filters) : client.from(kind).select('*', { count: 'exact' }))
    .order(kind === 'categories' ? 'sort_order' : 'name')
    .order('id')
    .range(start, start + pageSize - 1)

  query = filters.status === 'archived' ? query.not('deleted_at', 'is', null) : query.is('deleted_at', null)
  if (filters.status === 'active' || filters.status === 'inactive') query = query.eq('active', filters.status === 'active')
  if (filters.search) {
    const escaped = normalizeSearch(filters.search).replace(/[%_*\\]/g, '\\$&')
    query = query.ilike('search_name', `%${escaped}%`)
  }


  const { data, error, count } = await query.abortSignal(signal)
  if (error) throw error
  return { rows: data ?? [], total: count ?? 0 }
}

export type CatalogOption = Pick<CatalogRow, 'id' | 'name' | 'active' | 'deleted_at'> & { state?: string; slug?: string }

export function optionLabel(option: CatalogOption) {
  return option.state ? `${option.name} (${option.state})` : option.name
}

async function fetchOptions(client: AdminSupabase, table: 'cities' | 'categories', signal: AbortSignal) {
  const options: CatalogOption[] = []
  const batchSize = 250

  for (let start = 0; ; start += batchSize) {
    const query = table === 'cities'
      ? client.from('cities').select('id,name,slug,active,deleted_at,state')
      : client.from('categories').select('id,name,slug,active,deleted_at')
    const { data, error } = await query.order('name').order('id')
      .range(start, start + batchSize - 1).abortSignal(signal)
    if (error) throw error
    options.push(...data)
    if (data.length < batchSize) return options
  }
}

export async function fetchCatalogOptions(client: AdminSupabase, signal: AbortSignal) {
  const [cities, categories] = await Promise.all([
    fetchOptions(client, 'cities', signal),
    fetchOptions(client, 'categories', signal),
  ])
  return { cities, categories }
}

export type CatalogOptions = Awaited<ReturnType<typeof fetchCatalogOptions>>

function requireUpdatedRow(result: { data: { id: string } | null; error: unknown }) {
  if (result.error) throw result.error
  if (!result.data) throw new Error('catalog_stale')
}

export async function saveCatalogRecord(client: AdminSupabase, input: EntityInput, existing: EntityRow | null) {
  if (!existing) {
    const result = input.kind === 'cities'
      ? await client.from('cities').insert(input.values)
      : input.kind === 'categories'
        ? await client.from('categories').insert(input.values)
        : await client.from('supermarkets').insert(input.values)
    if (result.error) throw result.error
    return
  }

  // Compare the version that was loaded into the form to avoid overwriting a concurrent edit.
  const result = input.kind === 'cities'
    ? await client.from('cities').update(input.values)
      .eq('id', existing.id).eq('updated_at', existing.updated_at).is('deleted_at', null).select('id').maybeSingle()
    : input.kind === 'categories'
      ? await client.from('categories').update(input.values)
        .eq('id', existing.id).eq('updated_at', existing.updated_at).is('deleted_at', null).select('id').maybeSingle()
      : await client.from('supermarkets').update(input.values)
        .eq('id', existing.id).eq('updated_at', existing.updated_at).is('deleted_at', null).select('id').maybeSingle()

  requireUpdatedRow(result)
}

export async function changeCatalogStatus(
  client: AdminSupabase, kind: CatalogKind, row: EntityRow, change: 'toggle' | 'archive',
) {
  const values = change === 'archive' ? { active: false, deleted_at: new Date().toISOString() } : { active: !row.active }
  const result = await client.from(kind).update(values)
    .eq('id', row.id).eq('updated_at', row.updated_at).is('deleted_at', null).select('id').maybeSingle()
  requireUpdatedRow(result)
}

export async function setDefaultCity(client: AdminSupabase, id: string | null) {
  const { data, error } = await client.rpc('set_default_city', { target_city_id: id })
  if (error) throw error
  if (!data) throw new Error('catalog_city_inactive')
}

export function catalogError(error: unknown) {
  if (error instanceof Error && error.message === 'catalog_stale') {
    return 'Outro acesso alterou este cadastro. Feche a janela e atualize a lista antes de tentar novamente.'
  }
  if (error instanceof Error && error.message === 'catalog_city_inactive') {
    return 'Escolha uma cidade ativa para definir como padrão.'
  }
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null
  if (code === '23505') return 'Já existe um cadastro com esse endereço na mesma lista ou cidade.'
  if (code === '23503') return 'Esta alteração afeta vínculos existentes. Confira a cidade e a categoria do cadastro.'
  if (code === '23514') return 'Verifique os campos e remova a cidade padrão antes de desativá-la ou excluí-la.'
  if (code === '42501') return 'Sua conta não tem permissão para fazer esta alteração.'
  return 'Não foi possível salvar a alteração. Tente novamente.'
}
