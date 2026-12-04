import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router-dom'
import type { AdminSupabase } from '../../lib/admin-supabase'
import { fetchCatalogOptions } from '../catalog/catalog-data'
import { inputClass, primaryButton, secondaryButton } from '../catalog/CatalogDialog'
import { flyerPageSize, loadFlyerLimits, loadFlyers, loadMarketOptions } from './flyer-data'
import type { Flyer } from './flyer-data'
import { FlyerEditor } from './FlyerEditor'

const statuses = { draft: 'Rascunho', scheduled: 'Agendado', published: 'Publicado', unpublished: 'Despublicado' }
const dateFormat = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short' })

export function FlyersPage({ client, scope }: { client: AdminSupabase; scope: string }) {
  const cache = useQueryClient()
  const [draftSearch, setDraftSearch] = useState('')
  const [search, setSearch] = useState('')
  const [parameters, setParameters] = useSearchParams()
  const [status, setStatus] = useState(parameters.has('purga') ? 'purge_failed' : '')
  const [page, setPage] = useState(0)
  const [editing, setEditing] = useState<Flyer>()
  const flyers = useQuery({
    queryKey: ['admin-flyers', scope, search, status, page], queryFn: ({ signal }) => loadFlyers(client, search, status, page, signal),
    retry: false, gcTime: 0,
  })
  const choices = useQuery({
    queryKey: ['flyer-choices', scope],
    queryFn: async ({ signal }) => {
      const [options, markets, limits] = await Promise.all([
        fetchCatalogOptions(client, signal), loadMarketOptions(client, signal), loadFlyerLimits(client, signal),
      ])
      return { options: { ...options, markets }, limits }
    },
    retry: false,
    gcTime: 0,
  })
  const hasMarkets = choices.data?.options.markets.some(market => !market.deleted_at)
  const hasCategories = choices.data?.options.categories.some(category => category.active && !category.deleted_at)
  const requirementsMet = hasMarkets && hasCategories
  const adding = parameters.has('novo')
  const total = flyers.data?.total ?? 0
  const [now] = useState(Date.now)
  if ((editing || adding) && choices.data) {
    return <FlyerEditor client={client} initial={editing ?? null} limits={choices.data.limits} choices={choices.data.options}
      onClose={() => {
        setEditing(undefined)
        if (adding) {
          const next = new URLSearchParams(parameters)
          next.delete('novo')
          setParameters(next, { replace: true })
        }
      }} onChange={() => void cache.invalidateQueries({ queryKey: ['admin-flyers', scope] })}
      onRefreshChoices={() => void choices.refetch()} />
  }

  return (
    <main className="mx-auto max-w-6xl px-gutter py-8 sm:py-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold tracking-tight">Encartes</h1>
        <button type="button" className={primaryButton} disabled={choices.isError} onClick={() => {
          const next = new URLSearchParams(parameters)
          next.set('novo', '1')
          setParameters(next)
        }}>Novo encarte</button>
      </div>
      {choices.isSuccess && !requirementsMet && (
        <section className="mt-4 grid gap-2 rounded-panel bg-ice p-4" aria-labelledby="flyer-setup">
          <h2 id="flyer-setup" className="font-semibold">Prepare o catálogo para adicionar encartes</h2>
          <div className="flex flex-wrap gap-3 text-sm font-semibold underline underline-offset-4">
            {!hasCategories && <Link to="/admin/categorias">Cadastrar categoria</Link>}
            {!hasMarkets && <Link to="/admin/supermercados">Cadastrar supermercado</Link>}
          </div>
        </section>
      )}
      <div className="mt-6 overflow-hidden rounded-panel border border-ink/10">
        <div className="flex flex-wrap items-end gap-3 border-b border-ink/10 p-4">
          <form className="flex grow items-end gap-2" onSubmit={event => {
            event.preventDefault(); setSearch(draftSearch.trim()); setPage(0)
          }}>
            <label className="grid min-w-0 flex-1 gap-1 text-sm font-semibold">Título
              <input className={inputClass} type="search" value={draftSearch} onChange={event => setDraftSearch(event.target.value)} />
            </label>
            <button className={secondaryButton} type="submit">Buscar</button>
          </form>
          <label className="grid gap-1 text-sm font-semibold">Situação
            <select className={inputClass} value={status} onChange={event => { setStatus(event.target.value); setPage(0) }}>
              <option value="">Todas</option>
              <option value="purge_failed">Falha na purga</option>
              {Object.entries(statuses).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
            </select>
          </label>
        </div>
        {flyers.isPending || choices.isPending ? <p className="p-5" role="status">Carregando encartes…</p>
          : flyers.isError || choices.isError ? <div className="space-y-3 p-5">
            <p role="alert">Não foi possível carregar os encartes.</p>
            <button type="button" className={secondaryButton} onClick={() => { void choices.refetch(); void flyers.refetch() }}>Tentar novamente</button>
          </div> : flyers.data?.records.length ? (
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Lista de encartes">
              <table className="w-full min-w-[35rem] text-left text-sm">
                <thead className="bg-ice">
                  <tr><th className="p-3" scope="col">Título</th><th className="p-3" scope="col">Supermercado</th>
                    <th className="p-3" scope="col">Situação</th><th className="p-3" scope="col">Validade</th><th className="p-3" scope="col">Ações</th></tr>
                </thead>
                <tbody className="divide-y divide-ink/10">
                  {flyers.data.records.map(record => {
                    const expiry = record.valid_until ? Date.parse(record.valid_until) : null
                    const expiresSoon = expiry !== null && expiry >= now && expiry <= now + 172800000 && record.status === 'published'
                    const expired = expiry !== null && expiry < now
                    return (
                      <tr key={record.id}>
                        <th scope="row" className="max-w-64 break-words p-3">{record.title}</th>
                        <td className="p-3">{choices.data?.options.markets.find(market => market.id === record.supermarket_id)?.name ?? '—'}</td>
                        <td className="p-3">{statuses[record.status]}
                          {record.purge_failed_at && <p className="font-semibold text-red-800">Falha na purga</p>}
                        </td>
                        <td className="p-3">{expiry === null ? '—' : dateFormat.format(expiry)}
                          {expired && <p className="text-amber-900">Vencido</p>}
                          {expiresSoon && <p className="text-amber-900">Vence em até 2 dias</p>}
                        </td>
                        <td className="p-3"><button type="button" className={secondaryButton} onClick={() => setEditing(record)}>Abrir</button></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : <p className="p-5 text-muted" role="status">{search || status ? 'Nenhum encarte corresponde aos filtros.' : 'Nenhum encarte cadastrado.'}</p>}
        {(page > 0 || total > flyerPageSize) && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink/10 p-4">
            <p className="text-sm">Página {page + 1} · {total} encartes</p>
            <div className="flex gap-2">
              <button type="button" className={secondaryButton} disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</button>
              <button type="button" className={secondaryButton}
                disabled={(page + 1) * flyerPageSize >= total} onClick={() => setPage(page + 1)}>Próxima</button>
            </div>
          </div>
        )}
      </div>
    </main>
  )
}
