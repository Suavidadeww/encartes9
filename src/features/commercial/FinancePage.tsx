import { useState } from 'react'
import { downloadCsv } from '../../lib/csv'
import type { FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { AdminSupabase } from '../../lib/admin-supabase'
import type { Json } from '../../types/database'
import { CatalogDialog, inputClass, primaryButton, secondaryButton } from '../catalog/CatalogDialog'
import { EditorForm } from '../catalog/EditorForm'
import { readText } from '../ads/ad-admin-data'
import { PageControls } from './CommercialPages'
import { dateText, money, moneyInput, timestampLabel, todayLocal } from './commercial-data'
import { emptyFilters, financeCsv, financeCustomer, financeExportRows, financeOptions, financePage, financeReference, financeStatusLabel, kindLabel, recordLink, saveFinance, signedReceipt } from './finance-data'
import type { FinanceFilters, FinanceKind, FinanceOptions } from './finance-data'
import type { FinanceRecord } from './types'

type Screen = { type: 'edit'; row?: FinanceRecord; receive?: boolean } |
  { type: 'history' | 'receipt'; row: FinanceRecord }

function FinanceEditor({ client, screen, options, onClose, onSaved }: {
  client: AdminSupabase; screen: Extract<Screen, { type: 'edit' }>; options: FinanceOptions
  onClose: () => void; onSaved: () => void
}) {
  const { row, receive } = screen
  const originalLink = recordLink(row)
  const [kind, setKind] = useState<FinanceKind>(originalLink.kind)
  const [reference, setReference] = useState(originalLink.id)
  const [status, setStatus] = useState(receive ? 'paid' : row?.status === 'overdue' ? 'pending' : row?.status ?? 'pending')
  const [today] = useState(todayLocal)
  const choices = {
    supermarket: options.markets, advertiser: options.advertisers, subscription: options.subscriptions, campaign: options.campaigns,
  }
  return (
    <EditorForm title={receive ? 'Registrar recebimento' : row ? 'Editar lançamento' : 'Novo lançamento'} onClose={onClose}
      submitLabel={receive ? 'Registrar' : 'Salvar'}
      onSave={async form => { await saveFinance(client, row, form); onSaved() }}>
      <label className="block">Tipo de vínculo
        <select className={inputClass} name="kind" value={kind} onChange={event => {
          const selected = Object.keys(kindLabel).find(key => key === event.target.value) as FinanceKind | undefined
          if (selected) { setKind(selected); setReference('') }
        }}>
          {Object.entries(kindLabel).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <label className="block">{kindLabel[kind]}
        <select className={inputClass} name="reference" value={reference} onChange={event => setReference(event.target.value)} required>
          <option value="">Selecione</option>
          {choices[kind].map(item => <option key={item.id} value={item.id}>{item.name}{'deleted_at' in item && item.deleted_at ? ' (arquivado)' : ''}</option>)}
        </select>
      </label>
      <label className="block">Valor (R$)
        <input className={inputClass} name="value" inputMode="decimal" maxLength={15} defaultValue={row ? moneyInput(row.value_cents) : ''} required />
      </label>
      <label className="block">Vencimento
        <input className={inputClass} name="due" type="date" defaultValue={row?.due_on ?? today} required />
      </label>
      <label className="block">Status
        <select className={inputClass} name="status" value={status}
          onChange={event => {
            const value = event.target.value
            if (value === 'pending' || value === 'paid' || value === 'cancelled') setStatus(value)
          }}>
          <option value="pending">Pendente</option>
          <option value="paid">Recebido</option>
          <option value="cancelled">Cancelado</option>
        </select>
      </label>
      {status === 'paid' && <label className="block">Data de recebimento
        <input className={inputClass} name="received" type="date" defaultValue={row?.received_on ?? today} required />
      </label>}
      <label className="block">Forma de pagamento informada
        <select className={inputClass} name="payment_method" defaultValue={row?.payment_method ?? ''}>
          <option value="">Não informada</option>
          {['Pix', 'Boleto', 'Transferência', 'Dinheiro', 'Cartão', 'Outro'].map(method => <option key={method}>{method}</option>)}
          {row?.payment_method && !['Pix', 'Boleto', 'Transferência', 'Dinheiro', 'Cartão', 'Outro'].includes(row.payment_method) &&
            <option>{row.payment_method}</option>}
        </select>
      </label>
      <label className="block">Observações
        <textarea className={inputClass} name="notes" maxLength={2000} defaultValue={row?.notes ?? ''} aria-describedby="finance-note-hint" />
      </label>
      <p className="text-sm text-muted" id="finance-note-hint">Registre apenas informações do lançamento. Evite dados de cartão e credenciais bancárias.</p>
      <label className="block">Comprovante {row?.receipt_path ? '(arquivo salvo)' : '(opcional)'}
        <input className={inputClass} name="receipt" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" aria-describedby="receipt-hint" />
      </label>
      <p className="text-sm text-muted" id="receipt-hint">PDF, JPEG, PNG ou WebP de até 8 MB.</p>
      {row?.receipt_path && <label className="flex min-h-10 items-center gap-2">
        <input type="checkbox" name="remove_receipt" />Remover comprovante salvo
      </label>}
    </EditorForm>
  )
}

function auditFields(data: Json) {
  return data && typeof data === 'object' && !Array.isArray(data) ? data : {}
}

const auditLabels = {
  supermarket_id: 'Supermercado', advertiser_id: 'Anunciante', subscription_id: 'Assinatura', campaign_id: 'Campanha',
  value_cents: 'Valor', due_on: 'Vencimento', received_on: 'Recebimento', payment_method: 'Forma de pagamento',
  status: 'Status', notes: 'Observações', receipt_path: 'Comprovante',
}

function safeStatus(data: Json) {
  const value = auditFields(data).status
  return value === 'pending' || value === 'paid' || value === 'cancelled' ? financeStatusLabel[value] : null
}

function FinanceHistory({ client, scope, row, onClose }: {
  client: AdminSupabase; scope: string; row: FinanceRecord; onClose: () => void
}) {
  const [page, setPage] = useState(0)
  const query = useQuery({
    queryKey: ['finance-history', scope, row.id, page], retry: false,
    queryFn: async ({ signal }) => {
      const { data, error } = await client.from('admin_logs').select('id,action,created_at,before_data,after_data')
        .eq('entity_table', 'financial_records').eq('entity_id', row.id).order('created_at', { ascending: false })
        .order('id').range(page * 20, page * 20 + 20).abortSignal(signal)
      if (error) throw error
      return { rows: data.slice(0, 20), next: data.length > 20 }
    },
  })
  return (
    <CatalogDialog title="Histórico do lançamento" onClose={onClose}>
      {query.isPending && <p role="status">Carregando histórico…</p>}
      {query.isError && <p role="alert">Não foi possível carregar o histórico. <button type="button" className={secondaryButton} onClick={() => void query.refetch()}>Tentar novamente</button></p>}
      {query.data && (query.data.rows.length ? <ul className="my-3 space-y-2">
        {query.data.rows.map(event => {
          const before = safeStatus(event.before_data)
          const after = safeStatus(event.after_data)
          const oldFields = auditFields(event.before_data)
          const newFields = auditFields(event.after_data)
          const changed = event.action !== 'update' ? [] : Object.entries(auditLabels)
            .filter(([key]) => oldFields[key] !== newFields[key]).map(([, label]) => label)
          return <li key={event.id} className="rounded-lg bg-ice p-3">
            {event.action === 'insert' ? 'Lançamento criado' : before !== after && after ? 'Situação alterada para ' + after : 'Lançamento atualizado'}
            {changed.length > 0 && <p className="text-sm text-muted">{changed.join(' · ')}</p>}
            <time className="block text-sm" dateTime={event.created_at}>{timestampLabel.format(new Date(event.created_at))}</time>
          </li>
        })}
      </ul> : <p>Sem alterações registradas.</p>)}
      <PageControls page={page} next={query.data?.next ?? false} change={setPage} />
      <button type="button" className={'mt-4 ' + secondaryButton} onClick={onClose}>Fechar</button>
    </CatalogDialog>
  )
}

function ReceiptDialog({ client, scope, row, onClose }: {
  client: AdminSupabase; scope: string; row: FinanceRecord; onClose: () => void
}) {
  const query = useQuery({
    queryKey: ['finance-receipt', scope, row.id], queryFn: () => signedReceipt(client, row.id),
    retry: false, gcTime: 0, staleTime: 0, refetchOnWindowFocus: false,
  })
  return (
    <CatalogDialog title="Comprovante" onClose={onClose}>
      <p className="mb-3">O link para abrir este arquivo expira em 60 segundos.</p>
      {query.isPending && <p role="status">Solicitando acesso…</p>}
      {query.isError && <p role="alert" className="mb-3">Não foi possível abrir o comprovante.</p>}
      <div className="flex flex-wrap gap-2">
        {query.data && !query.isFetching && !query.isError &&
          <a className={primaryButton + ' inline-flex items-center'} href={query.data} target="_blank" rel="noopener noreferrer">Abrir arquivo</a>}
        <button className={secondaryButton} type="button" onClick={() => void query.refetch()} disabled={query.isFetching}>Gerar novo link</button>
        <button className={secondaryButton} type="button" onClick={onClose}>Fechar</button>
      </div>
    </CatalogDialog>
  )
}

export function FinancePage({ client, scope }: { client: AdminSupabase; scope: string }) {
  const [screen, setScreen] = useState<Screen>()
  const [filters, setFilters] = useState(emptyFilters)
  const [page, setPage] = useState(0)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [exporting, setExporting] = useState(false)
  const options = useQuery({
    queryKey: ['finance-options', scope], queryFn: ({ signal }) => financeOptions(client, signal), retry: false,
  })
  const query = useQuery({
    queryKey: ['finance', scope, filters, page], queryFn: ({ signal }) => financePage(client, filters, page, signal), retry: false,
  })
  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const from = readText(values, 'from')
    const to = readText(values, 'to')
    const status = (Object.keys(financeStatusLabel) as FinanceFilters['status'][]).find(value => value === readText(values, 'status')) ?? ''
    if (from && to && from > to) { setError('A data inicial deve ser anterior ou igual à data final.'); return }
    setError('')
    setNotice('')
    setFilters({ from, to, status })
    setPage(0)
  }

  async function exportReport() {
    if (!options.data || exporting) return
    setError('')
    setNotice('')
    setExporting(true)
    try {
      const rows = await financeExportRows(client, filters, AbortSignal.timeout(60_000))
      downloadCsv('encarte-financeiro.csv', financeCsv(rows, options.data))
      setNotice('Relatório exportado.')
    } catch { setError('Não foi possível exportar o relatório. Tente novamente.') }
    finally { setExporting(false) }
  }

  const close = () => setScreen(undefined)
  return (
    <main className="mx-auto max-w-5xl space-y-5 px-gutter py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold">Financeiro</h1>
        {options.data && <button className={primaryButton} type="button" onClick={() => setScreen({ type: 'edit' })}>Novo lançamento</button>}
      </div>
      <form className="flex flex-wrap items-end gap-3" onSubmit={filter}>
        <label>Vencimento de<input className={inputClass} name="from" type="date" /></label>
        <label>Vencimento até<input className={inputClass} name="to" type="date" /></label>
        <label>Status
          <select className={inputClass} name="status"><option value="">Todos</option>
            {Object.entries(financeStatusLabel).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <button type="submit" className={secondaryButton}>Filtrar</button>
        <button type="button" className={secondaryButton} disabled={exporting || !options.data || !query.isSuccess}
          onClick={() => void exportReport()}>{exporting ? 'Exportando…' : 'Exportar CSV'}</button>
      </form>
      {error && <p role="alert" className="text-red-800">{error}</p>}
      <p role="status">{notice}</p>
      {(query.isPending || options.isPending) && <p role="status">Carregando lançamentos…</p>}
      {(query.isError || options.isError) && <p role="alert">Não foi possível carregar o financeiro. <button type="button" className={secondaryButton} onClick={() => {
        void query.refetch(); void options.refetch()
      }}>Tentar novamente</button></p>}
      {query.data && options.data && (
        <>
          {query.data.rows.length ? <ul className="space-y-3">{query.data.rows.map(row => {
            const reference = financeReference(row, options.data)
            return <li key={row.id} className="space-y-2 rounded-panel border border-ink/20 p-4">
              <h2 className="font-bold">{financeCustomer(row, options.data)} · {money.format(row.value_cents / 100)}</h2>
              {reference && <p className="text-sm">{reference}</p>}
              <p>{financeStatusLabel[row.status]} · Vence em {dateText(row.due_on)}
                {row.received_on && ' · Recebido em ' + dateText(row.received_on)}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={secondaryButton} onClick={() => setScreen({ type: 'edit', row })}>Editar</button>
                {(row.status === 'pending' || row.status === 'overdue') && <button type="button" className={primaryButton}
                  onClick={() => setScreen({ type: 'edit', row, receive: true })}>Registrar recebimento</button>}
                <button type="button" className={secondaryButton} onClick={() => setScreen({ type: 'history', row })}>Histórico</button>
                {row.receipt_path && <button type="button" className={secondaryButton} onClick={() => setScreen({ type: 'receipt', row })}>Comprovante</button>}
              </div>
            </li>
          })}</ul> : <p>Nenhum lançamento neste período.</p>}
          <PageControls page={page} next={query.data.next} change={setPage} />
        </>
      )}
      {screen?.type === 'edit' && options.data && <FinanceEditor client={client} screen={screen} options={options.data}
        onClose={close} onSaved={() => {
          setNotice(screen.receive ? 'Recebimento registrado.' : 'Lançamento salvo.')
          if (!screen.row && page) setPage(0)
          else void query.refetch()
        }} />}
      {screen?.type === 'history' && <FinanceHistory client={client} scope={scope} row={screen.row} onClose={close} />}
      {screen?.type === 'receipt' && <ReceiptDialog client={client} scope={scope} row={screen.row} onClose={close} />}
    </main>
  )
}

