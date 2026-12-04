import { useState } from 'react'
import type { FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, X } from 'lucide-react'
import type { AdminSupabase } from '../../lib/admin-supabase'
import { CatalogDialog, inputClass, primaryButton, secondaryButton } from './CatalogDialog'
import { CatalogEditor } from './CatalogEditor'
import { CatalogTable } from './CatalogTable'
import type { CatalogModal } from './CatalogTable'
import {
  catalogError, changeCatalogStatus, fetchCatalog, fetchCatalogOptions, initialFilters,
  optionLabel, pageSize, saveCatalogRecord, setDefaultCity,
} from './catalog-data'
import type { CatalogKind, CatalogOptions, EntityInput, EntityRow, Filters } from './catalog-data'
import { MarketDetails, MarketHistory } from './MarketDetails'

const sections = {
  cities: { title: 'Cidades', add: 'Nova cidade', edit: 'Editar cidade', empty: 'Nenhuma cidade cadastrada.' },
  categories: { title: 'Categorias', add: 'Nova categoria', edit: 'Editar categoria', empty: 'Nenhuma categoria cadastrada.' },
  supermarkets: { title: 'Supermercados', add: 'Novo supermercado', edit: 'Editar supermercado', empty: 'Nenhum supermercado cadastrado.' },
}

const statuses: { value: Filters['status']; label: string }[] = [
  { value: 'all', label: 'Ativos e inativos' },
  { value: 'active', label: 'Ativos' },
  { value: 'inactive', label: 'Inativos' },
  { value: 'archived', label: 'Arquivados' },
]

const emptyOptions: CatalogOptions = { cities: [], categories: [] }

type Operation =
  | { type: 'save'; values: EntityInput; row: EntityRow | null }
  | { type: 'toggle' | 'archive'; row: EntityRow }
  | { type: 'default'; id: string | null }

export function CatalogPage({ kind, client, scope, owner }: {
  kind: CatalogKind; client: AdminSupabase; scope: string; owner: boolean
}) {
  const section = sections[kind]
  const queryClient = useQueryClient()
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState(initialFilters)
  const [page, setPage] = useState(0)
  const [modal, setModal] = useState<CatalogModal | null>(null)
  const [notice, setNotice] = useState('')

  const catalog = useQuery({
    queryKey: ['admin-catalog', scope, kind, filters, page],
    queryFn: ({ signal }) => fetchCatalog(client, kind, filters, page, signal),
    retry: false,
    gcTime: 0,
  })
  const optionQuery = useQuery({
    queryKey: ['admin-catalog', scope, 'options'],
    queryFn: ({ signal }) => fetchCatalogOptions(client, signal),
    enabled: kind === 'supermarkets',
    retry: false,
    gcTime: 0,
  })
  const options = optionQuery.data ?? emptyOptions
  const optionsRequired = kind === 'supermarkets'
  const missingRelations = optionsRequired && optionQuery.isSuccess &&
    (!options.cities.some(item => item.active && !item.deleted_at) || !options.categories.some(item => item.active && !item.deleted_at))

  const mutation = useMutation({
    mutationFn: (operation: Operation) => {
      if (operation.type === 'save') return saveCatalogRecord(client, operation.values, operation.row)
      if (operation.type === 'default') return setDefaultCity(client, operation.id)
      return changeCatalogStatus(client, kind, operation.row, operation.type)
    },
    onSuccess: (_data, operation) => {
      const messages = {
        save: 'Cadastro salvo.',
        default: operation.type === 'default' && !operation.id ? 'Cidade padrão removida.' : 'Cidade padrão atualizada.',
        archive: 'Cadastro arquivado.',
        toggle: 'Situação atualizada.',
      }
      setNotice(messages[operation.type])
      if (operation.type === 'archive' && catalog.data?.rows.length === 1 && page > 0) setPage(page - 1)
      setModal(null)
      void queryClient.invalidateQueries({ queryKey: ['admin-catalog', scope] })
    },
  })

  function applyFilters(next: Partial<Filters>) {
    setFilters(previous => ({ ...previous, ...next }))
    setPage(0)
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    applyFilters({ search: search.trim() })
  }

  function open(next: CatalogModal) {
    mutation.reset()
    setNotice('')
    setModal(next)
  }

  function run(operation: Operation) {
    if (mutation.isPending) return
    setNotice('')
    mutation.mutate(operation)
  }

  const error = mutation.error ? catalogError(mutation.error) : undefined
  const filtered = filters.status !== 'all' || Boolean(filters.search || filters.city || filters.category)
  const total = catalog.data?.total ?? 0
  const canAdd = !optionsRequired || (optionQuery.isSuccess && !missingRelations)
  const formAvailable = !optionsRequired || optionQuery.isSuccess

  return (
    <main className="mx-auto max-w-6xl px-gutter py-8 sm:py-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-3xl font-bold tracking-tight">{section.title}</h1>
        <button
          type="button"
          className={`${primaryButton} inline-flex items-center gap-2`}
          onClick={() => open({ type: 'editor', row: null })}
          disabled={!canAdd || mutation.isPending}
        >
          <Plus size={17} aria-hidden="true" />{section.add}
        </button>
      </div>
      {notice && (
        <div className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-ink/10 bg-ice px-3 py-2">
          <p role="status" className="font-semibold">{notice}</p>
          <button type="button" aria-label="Dispensar aviso" className="p-2" onClick={() => setNotice('')}><X size={18} aria-hidden="true" /></button>
        </div>
      )}
      {error && !modal && <p role="alert" className="mt-4 font-semibold text-red-800">{error}</p>}
      {missingRelations && <p className="mt-4 text-sm text-muted">Cadastre uma cidade e uma categoria ativas para adicionar um supermercado.</p>}

      <div className="mt-6 rounded-panel border border-ink/10 bg-paper">
        <div className="flex flex-wrap items-end gap-3 border-b border-ink/10 p-4">
          <form className="flex min-w-[14rem] grow items-end gap-2" onSubmit={submitSearch}>
            <label className="grid flex-1 gap-1 text-sm font-semibold">
              Nome
              <input type="search" className={inputClass} value={search} maxLength={120} onChange={event => setSearch(event.target.value)} />
            </label>
            <button type="submit" className={secondaryButton}>Buscar</button>
          </form>
          <label className="grid gap-1 text-sm font-semibold">
            Situação
            <select className={inputClass} value={filters.status} onChange={event => {
              const next = statuses.find(status => status.value === event.target.value)
              if (next) applyFilters({ status: next.value })
            }}>
              {statuses.map(status => <option key={status.value} value={status.value}>{status.label}</option>)}
            </select>
          </label>
          {optionsRequired && optionQuery.isSuccess && (
            <>
              <label className="grid min-w-28 gap-1 text-sm font-semibold">
                Cidade
                <select className={inputClass} value={filters.city} onChange={event => applyFilters({ city: event.target.value })}>
                  <option value="">Todas</option>
                  {options.cities.map(option => <option key={option.id} value={option.id}>{optionLabel(option)}</option>)}
                </select>
              </label>
              <label className="grid min-w-28 gap-1 text-sm font-semibold">
                Categoria
                <select className={inputClass} value={filters.category} onChange={event => applyFilters({ category: event.target.value })}>
                  <option value="">Todas</option>
                  {options.categories.map(option => <option key={option.id} value={option.id}>{optionLabel(option)}</option>)}
                </select>
              </label>
            </>
          )}
          {filtered && (
            <button type="button" className={secondaryButton} onClick={() => { setSearch(''); applyFilters(initialFilters) }}>
              Limpar filtros
            </button>
          )}
        </div>
        {catalog.isPending || (optionsRequired && optionQuery.isPending) ? (
          <div className="space-y-3 p-4" role="status">
            <span className="sr-only">Carregando cadastros…</span>
            {[0, 1, 2].map(item => <div key={item} className="h-10 rounded-lg bg-ice motion-safe:animate-pulse" aria-hidden="true" />)}
          </div>
        ) : catalog.isError || (optionsRequired && optionQuery.isError) ? (
          <div className="space-y-3 p-4">
            <p role="alert">Não foi possível carregar os cadastros.</p>
            <button type="button" className={secondaryButton} onClick={() => {
              if (catalog.isError) void catalog.refetch()
              if (optionsRequired && optionQuery.isError) void optionQuery.refetch()
            }}>Tentar novamente</button>
          </div>
        ) : catalog.data?.rows.length ? (
          <CatalogTable
            rows={catalog.data.rows} kind={kind} options={options} onOpen={open}
            onDefault={id => run({ type: 'default', id })} busy={mutation.isPending}
          />
        ) : (
          <p role="status" className="p-6 text-muted">
            {filtered ? 'Nenhum cadastro corresponde aos filtros.' : page > 0 ? 'Nenhum cadastro nesta página.' : section.empty}
          </p>
        )}
        {(page > 0 || total > pageSize) && catalog.isSuccess && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ink/10 p-4">
            <p className="text-sm text-muted" aria-live="polite">Página {page + 1} · {total} cadastros</p>
            <div className="flex gap-2">
              <button type="button" className={secondaryButton} disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</button>
              <button type="button" className={secondaryButton} disabled={(page + 1) * pageSize >= total} onClick={() => setPage(page + 1)}>Próxima</button>
            </div>
          </div>
        )}
      </div>

      {modal?.type === 'editor' && formAvailable && (
        <CatalogEditor
          kind={kind} title={modal.row ? section.edit : section.add} row={modal.row} options={options}
          busy={mutation.isPending} serverError={error}
          onSave={values => run({ type: 'save', values, row: modal.row })} onClose={() => setModal(null)}
        />
      )}
      {modal?.type === 'confirm' && (
        <CatalogDialog
          title={modal.action === 'archive' ? 'Excluir cadastro?' : modal.row.active ? 'Desativar cadastro?' : 'Ativar cadastro?'}
          busy={mutation.isPending}
          onClose={() => setModal(null)}
        >
          <p>{modal.action === 'archive'
            ? `${modal.row.name} ficará arquivado. Os vínculos e o histórico serão preservados.`
            : `Confirme a mudança de situação de ${modal.row.name}.`}</p>
          {error && <p role="alert" className="mt-3 font-semibold text-red-800">{error}</p>}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button type="button" className={secondaryButton} disabled={mutation.isPending} onClick={() => setModal(null)}>Cancelar</button>
            <button type="button" className={primaryButton} disabled={mutation.isPending} onClick={() => run({ type: modal.action, row: modal.row })}>
              {mutation.isPending ? 'Salvando…' : modal.action === 'archive' ? 'Excluir' : 'Confirmar'}
            </button>
          </div>
        </CatalogDialog>
      )}
      {modal?.type === 'details' && <MarketDetails row={modal.row} options={options} client={client} scope={scope} owner={owner} onClose={() => setModal(null)} />}
      {modal?.type === 'history' && <MarketHistory client={client} scope={scope} row={modal.row} onClose={() => setModal(null)} />}
    </main>
  )
}
