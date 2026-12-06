import { Link } from 'react-router-dom'
import { optionLabel } from './catalog-data'
import type { SupermarketRow } from '../../types/database'
import type { CatalogKind, CatalogOptions, EntityRow } from './catalog-data'

export type CatalogModal =
  | { type: 'editor'; row: EntityRow | null }
  | { type: 'confirm'; row: EntityRow; action: 'toggle' | 'archive' }
  | { type: 'details' | 'history'; row: SupermarketRow }

const actionClass = 'min-h-10 whitespace-nowrap rounded px-2 font-semibold underline-offset-4 hover:underline'

export function CatalogTable({ rows, kind, options, onOpen, onDefault, busy }: {
  rows: EntityRow[]
  kind: CatalogKind
  options: CatalogOptions
  onOpen: (modal: CatalogModal) => void
  onDefault: (cityId: string | null) => void
  busy: boolean
}) {
  const columnName = kind === 'cities' ? 'UF' : kind === 'categories' ? 'Ordem' : 'Cidade e categoria'
  const cityNames = new Map(options.cities.map(item => [item.id, optionLabel(item)]))
  const categoryNames = new Map(options.categories.map(item => [item.id, item.name]))

  return (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Registros do catálogo">
      <table className="w-full min-w-[36rem] table-auto text-left text-sm">
        <thead className="border-b border-ink/10 bg-ice">
          <tr>
            <th scope="col" className="px-4 py-3">Nome</th>
            <th scope="col" className="px-4 py-3">{columnName}</th>
            <th scope="col" className="px-4 py-3">Situação</th>
            <th scope="col" className="px-4 py-3">Ações</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-ink/10">
          {rows.map(row => {
            const status = row.deleted_at ? 'Arquivado' : row.active ? 'Ativo' : 'Inativo'
            const defaultCity = 'is_default' in row && row.is_default
            return (
              <tr key={row.id}>
                <th scope="row" className="max-w-60 break-words px-4 py-3 align-top font-semibold">
                  {row.name}
                  <span className="mt-0.5 block break-all font-normal text-muted">{row.slug}</span>
                </th>
                <td className="px-4 py-3 align-top">
                  {'state' in row && row.state}
                  {'sort_order' in row && row.sort_order}
                  {'city_id' in row && (
                    <>
                      <span className="block">{cityNames.get(row.city_id) ?? '—'}</span>
                      <span className="text-muted">{categoryNames.get(row.category_id) ?? '—'}</span>
                    </>
                  )}
                </td>
                <td className="px-4 py-3 align-top">
                  <span className={`inline-flex rounded-full px-2.5 py-1 font-semibold ${row.active && !row.deleted_at ? 'bg-brand' : 'bg-ice'}`}>{status}</span>
                  {defaultCity && <span className="mt-2 block text-sm font-semibold">Cidade padrão</span>}
                </td>
                <td className="px-2 py-1 align-top">
                  <div className="flex flex-wrap items-start">
                    {'city_id' in row && (
                      <>
                        {row.active && !row.deleted_at && cityNames.has(row.city_id) &&
                          <Link className={`${actionClass} inline-flex items-center`} to={`/admin/encartes?novo=1&mercado=${row.id}`}>Adicionar encarte</Link>}
                        <button type="button" className={actionClass} onClick={() => onOpen({ type: 'details', row })}>Detalhes</button>
                        <button type="button" className={actionClass} onClick={() => onOpen({ type: 'history', row })}>Histórico</button>
                      </>
                    )}
                    {!row.deleted_at && (
                      <button type="button" className={actionClass} disabled={busy} onClick={() => onOpen({ type: 'editor', row })}>Editar</button>
                    )}
                    {!row.deleted_at && !defaultCity && (
                      <>
                        <button type="button" className={actionClass} disabled={busy} onClick={() => onOpen({ type: 'confirm', row, action: 'toggle' })}>
                          {row.active ? 'Desativar' : 'Ativar'}
                        </button>
                        <button type="button" className={`${actionClass} text-red-800`} disabled={busy} onClick={() => onOpen({ type: 'confirm', row, action: 'archive' })}>Excluir</button>
                      </>
                    )}
                    {'is_default' in row && row.active && !row.deleted_at && (
                      <button type="button" className={actionClass} disabled={busy} onClick={() => onDefault(defaultCity ? null : row.id)}>
                        {defaultCity ? 'Remover padrão' : 'Definir como padrão'}
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
