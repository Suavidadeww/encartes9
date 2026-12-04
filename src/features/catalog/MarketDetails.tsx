import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { AdminSupabase } from '../../lib/admin-supabase'
import type { SupermarketRow } from '../../types/database'
import { optionLabel } from './catalog-data'
import type { CatalogOptions } from './catalog-data'
import { CatalogDialog, secondaryButton } from './CatalogDialog'
import { socialLinks, socialNetworks } from './catalog-form'

const historyActions: Record<string, string> = {
  insert: 'Cadastro criado',
  update: 'Cadastro atualizado',
  activate: 'Supermercado ativado',
  deactivate: 'Supermercado desativado',
  archive: 'Supermercado arquivado',
  delete: 'Supermercado removido',
}

const historyFields: Record<string, string> = {
  name: 'nome', slug: 'endereço na URL', city_id: 'cidade', category_id: 'categoria', logo_url: 'logotipo',
  address: 'endereço físico', phone: 'telefone', whatsapp: 'WhatsApp', website_url: 'site',
  social_links: 'redes sociais', description: 'descrição', active: 'situação', deleted_at: 'arquivo',
}
const dateFormat = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo',
})
const historyPageSize = 20

export function MarketHistory({ client, scope, row, onClose }: {
  client: AdminSupabase
  scope: string
  row: SupermarketRow
  onClose: () => void
}) {
  const [page, setPage] = useState(0)
  const history = useQuery({
    queryKey: ['admin-catalog', scope, 'history', row.id, page],
    queryFn: async ({ signal }) => {
      const { data, error } = await client.rpc('supermarket_history', {
        target_market_id: row.id, row_offset: page * historyPageSize,
      }).abortSignal(signal)
      if (error) throw error
      return data
    },
    gcTime: 0,
    retry: false,
  })

  return (
    <CatalogDialog title={`Histórico de ${row.name}`} onClose={onClose}>
      {history.isPending && <p role="status">Carregando histórico…</p>}
      {history.isError && (
        <div>
          <p role="alert">Não foi possível carregar o histórico.</p>
          <button type="button" className={secondaryButton} onClick={() => void history.refetch()}>Tentar novamente</button>
        </div>
      )}
      {history.data?.length === 0 && <p>Nenhuma alteração registrada.</p>}
      {history.data && history.data.length > 0 && (
        <ol className="divide-y divide-ink/10">
          {history.data.slice(0, historyPageSize).map(item => (
            <li key={item.id} className="py-3">
              <p className="font-semibold">{historyActions[item.action] ?? 'Alteração no cadastro'}</p>
              <time className="text-sm text-muted" dateTime={item.created_at}>{dateFormat.format(new Date(item.created_at))}</time>
              {item.changed_fields.length > 0 && (
                <p className="mt-1 text-sm text-muted">Campos alterados: {item.changed_fields.map(field => historyFields[field] ?? field).join(', ')}.</p>
              )}
            </li>
          ))}
        </ol>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        {page > 0 && <button type="button" className={secondaryButton} onClick={() => setPage(page - 1)}>Anterior</button>}
        {(history.data?.length ?? 0) > historyPageSize && (
          <button type="button" className={secondaryButton} onClick={() => setPage(page + 1)}>Próxima</button>
        )}
        <button type="button" className={`${secondaryButton} ml-auto`} onClick={onClose}>Fechar</button>
      </div>
    </CatalogDialog>
  )
}

export function MarketDetails({ row, options, client, scope, owner, onClose }: {
  row: SupermarketRow
  options: CatalogOptions
  client: AdminSupabase
  scope: string
  owner: boolean
  onClose: () => void
}) {
  const plan = useQuery({
    queryKey: ['admin-catalog', scope, 'plan', row.id],
    queryFn: async ({ signal }) => {
      const { data, error } = await client.rpc('owner_market_plan', { target: row.id }).abortSignal(signal)
      if (error) throw error
      return data
    },
    enabled: owner,
    gcTime: 0,
    retry: false,
  })
  const links = socialLinks(row.social_links)
  const city = options.cities.find(item => item.id === row.city_id)
  const planLabel = plan.isPending ? 'Carregando…' : plan.data ?? 'Indisponível'
  const details = [
    ['Cidade', city && optionLabel(city)],
    ...(owner ? [['Plano comercial', planLabel]] : []),
    ['Categoria', options.categories.find(category => category.id === row.category_id)?.name],
    ['Endereço na URL', row.slug],
    ['Situação', row.deleted_at ? 'Arquivado' : row.active ? 'Ativo' : 'Inativo'],
    ['Endereço físico', row.address],
    ['Telefone', row.phone],
    ['WhatsApp', row.whatsapp],
    ['URL do logotipo', row.logo_url],
    ['Site', row.website_url],
    ...Object.entries(socialNetworks).map(([key, title]) => [title, typeof links[key] === 'string' ? links[key] : null]),
    ['Descrição', row.description],
  ]

  return (
    <CatalogDialog title={row.name} onClose={onClose}>
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {details.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-sm font-semibold text-muted">{label}</dt>
            <dd className="break-words">{value || '—'}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-5 flex justify-end">
        <button type="button" className={secondaryButton} onClick={onClose}>Fechar</button>
      </div>
    </CatalogDialog>
  )
}
