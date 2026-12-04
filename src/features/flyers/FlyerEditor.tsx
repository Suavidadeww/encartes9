import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { AdminSupabase } from '../../lib/admin-supabase'
import { CatalogDialog, inputClass, primaryButton, secondaryButton } from '../catalog/CatalogDialog'
import { optionLabel, toSlug } from '../catalog/catalog-data'
import type { CatalogOptions } from '../catalog/catalog-data'
import { saoPauloDay, validityInRange } from '../../../supabase/functions/_shared/validity'
import {
  flyerError, loadFiles, orderFiles, reloadFlyer, saveFlyer,
} from './flyer-data'
import type {
  Dates, Fields, Flyer, FlyerFile, FlyerLimits, FlyerOperation, loadMarketOptions, Suggestion,
} from './flyer-data'
import { extractValidity } from './extract'
import { readOriginal, selectFiles } from './media'
import type { PickedFile } from './media'
import { regenerateThumbs, uploadFlyer } from './upload'
import { FlyerFiles, FlyerPreview } from './FlyerFiles'

type Choices = CatalogOptions & { markets: Awaited<ReturnType<typeof loadMarketOptions>> }
const emptyDates: Dates = { start: '', end: '', source: 'manual', confidence: null, evidence: null }
function initialDates(flyer: Flyer | null): Dates {
  return flyer ? {
    start: flyer.valid_from ? saoPauloDay(new Date(flyer.valid_from)) : '',
    end: flyer.valid_until ? saoPauloDay(new Date(flyer.valid_until)) : '',
    source: flyer.validity_source ?? 'manual',
    confidence: flyer.validity_confidence,
    evidence: flyer.validity_evidence,
  } : emptyDates
}
function fromSuggestion(value: Suggestion): Dates {
  return {
    start: value.value.valid_from ?? '', end: value.value.valid_until ?? '',
    source: value.source, confidence: value.value.confidence, evidence: value.value.evidence,
  }
}
function reordered<T>(files: T[], from: number, to: number) {
  const next = [...files]
  const [item] = next.splice(from, 1)
  if (to >= 0) next.splice(to, 0, item)
  return next
}
const operationText = { publish: 'Publicar agora', schedule: 'Agendar', unpublish: 'Despublicar', archive: 'Excluir', duplicate: 'Duplicar' }
type Confirmation = Exclude<FlyerOperation, 'save'> | 'duplicate'

export function FlyerEditor({ client, initial, choices, limits, onClose, onChange }: {
  client: AdminSupabase
  initial: Flyer | null
  choices: Choices
  limits: FlyerLimits
  onClose: () => void
  onChange: () => void
}) {
  const cache = useQueryClient()
  const [record, setRecord] = useState(initial)
  const [fields, setFields] = useState<Fields>({
    title: initial?.title ?? '', slug: initial?.slug ?? '', description: initial?.description ?? '',
    market: initial?.supermarket_id ?? '', category: initial?.category_id ?? '',
  })
  const [dates, setDates] = useState(() => initialDates(initial))
  const [picked, setPicked] = useState<PickedFile[]>([])
  const [preview, setPreview] = useState<PickedFile | FlyerFile>()
  const [suggestion, setSuggestion] = useState<Suggestion>()
  const [confirmation, setConfirmation] = useState<Confirmation>()
  const [reading, setReading] = useState(false)
  const [readMessage, setReadMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const dateRevision = useRef(0)
  const readingVersion = useRef(0)
  const endInput = useRef<HTMLInputElement>(null)
  const formRef = useRef<HTMLFormElement>(null)

  const files = useQuery({
    queryKey: ['flyer-files', record?.id, record?.updated_at],
    queryFn: () => loadFiles(client, record!.id),
    enabled: Boolean(record),
    gcTime: 0,
    retry: false,
  })
  const stored = files.data ?? []
  const [openedAt] = useState(Date.now)
  const expired = Boolean(record?.valid_until && Date.parse(record.valid_until) < openedAt)
  const locked = Boolean(record?.purge_token)
  const defaultValidity = !limits.require_manual_dates && !dates.end
  const canPublish = Boolean(record && stored.length && !picked.length && !locked)
  const today = saoPauloDay()

  async function readValidity(source: PickedFile[], fill: boolean) {
    if (!source.length) return
    const version = ++readingVersion.current
    const revision = dateRevision.current
    setReading(true)
    setReadMessage('Lendo validade…')
    setSuggestion(undefined)
    try {
      const next = await extractValidity(client, source, limits.max_validity_days)
      if (readingVersion.current !== version) return
      if (!next) { setReadMessage('Nenhuma data clara foi encontrada. Informe a validade.'); return }
      setSuggestion(next)
      setReadMessage(next.value.confidence >= 0.85 ? 'Data sugerida. Revise antes de publicar.' : 'Confiança baixa. Confira a validade impressa antes de publicar.')
      if (fill && dateRevision.current === revision) setDates(fromSuggestion(next))
    } catch {
      if (readingVersion.current === version) setReadMessage('Não foi possível ler a validade. Informe as datas.')
    } finally {
      if (readingVersion.current === version) setReading(false)
    }
  }

  async function run(operation: FlyerOperation, event?: FormEvent) {
    event?.preventDefault()
    if (busy) return
    const sending = picked
    const payload = { ...fields, slug: fields.slug.trim() || toSlug(fields.title).slice(0, 140) }
    if ((operation === 'publish' || operation === 'schedule') && dates.end &&
      !validityInRange({ valid_from: dates.start || null, valid_until: dates.end, confidence: 0, evidence: '' }, today, limits.max_validity_days)) {
      setError('Confira a data de início, a de término e a duração máxima.')
      return
    }
    setError(''); setMessage(''); setBusy(true)
    try {
      let updated = await saveFlyer(client, record, operation, payload, dates)
      setRecord(updated)
      if (operation === 'archive') { onChange(); onClose(); return }
      setFields(previous => ({ ...previous, slug: updated.slug }))
      if (operation !== 'save') {
        readingVersion.current++
        setReading(false)
        setReadMessage('')
        setDates(initialDates(updated))
      }
      if (operation === 'save' && sending.length) {
        const upload = await uploadFlyer(client, updated, sending)
        updated = await reloadFlyer(client, updated.id)
        setRecord(updated)
        setPicked([])
        void cache.invalidateQueries({ queryKey: ['flyer-files', updated.id] })
        setMessage(upload.thumbnailFailures ? 'Originais guardados. Você pode regerar as miniaturas que falharam.' : 'Originais e miniaturas salvos.')
        void readValidity(sending, (!dates.start && !dates.end) || dates.source !== 'manual')
      } else setMessage(operation === 'publish' ? 'Encarte publicado.' : operation === 'schedule' ? 'Encarte agendado.' : operation === 'unpublish' ? 'Encarte despublicado.' : 'Encarte salvo.')
      setConfirmation(undefined)
      onChange()
    } catch (reason) {
      setError(flyerError(reason))
      onChange()
    } finally { setBusy(false) }
  }

  async function storedPicks(): Promise<PickedFile[]> {
    const originals: PickedFile[] = []
    for (const file of stored) originals.push({
      id: file.id, name: 'Original', mime: file.mime_type,
      blob: await readOriginal(client, file.storage_path), pages: file.page_count,
    })
    return originals
  }

  async function more(action: 'reorder' | 'regenerate' | 'duplicate', from?: number, to?: number, file?: FlyerFile) {
    if (!record || busy) return
    setBusy(true); setError(''); setMessage('')
    try {
      if (action === 'reorder' && from !== undefined && to !== undefined) {
        await orderFiles(client, record, reordered(stored, from, to))
        setRecord(await reloadFlyer(client, record.id))
        setMessage('Ordem das páginas salva.')
      }
      if (action === 'regenerate' && file) {
        const result = await regenerateThumbs(client, record, file)
        setRecord(await reloadFlyer(client, record.id))
        setMessage(result.thumbnailFailures ? 'Algumas miniaturas ainda estão indisponíveis.' : 'Miniaturas atualizadas.')
      }
      if (action === 'duplicate') {
        const payload = { title: `${record.title.slice(0, 146)} (cópia)`, slug: `${record.slug.slice(0, 125).replace(/-$/, '')}-copia-${crypto.randomUUID().slice(0, 6)}`,
          market: record.supermarket_id, category: record.category_id, description: record.description ?? '' }
        const draft = await saveFlyer(client, null, 'save', payload, emptyDates)
        const copies = await storedPicks()
        if (copies.length) await uploadFlyer(client, draft, copies)
        setRecord(await reloadFlyer(client, draft.id))
        setFields(payload)
        setDates(emptyDates)
        setMessage('Cópia salva como rascunho.')
        setConfirmation(undefined)
      }
      onChange()
    } catch (reason) { setError(flyerError(reason)); onChange() }
    finally { setBusy(false) }
  }

  function editDates(key: 'start' | 'end', value: string) {
    dateRevision.current++
    setDates(previous => ({ ...previous, [key]: value, source: 'manual', confidence: null, evidence: null }))
  }

  function confirm(operation: Confirmation) {
    if ((operation === 'publish' || operation === 'schedule') && !formRef.current?.reportValidity()) return
    setError('')
    setConfirmation(operation)
  }

  return (
    <main className="mx-auto max-w-5xl px-gutter py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold tracking-tight">{record ? 'Editar encarte' : 'Novo encarte'}</h1>
        <button className={secondaryButton} type="button" disabled={busy} onClick={onClose}>Voltar aos encartes</button>
      </div>
      {locked && <p role="alert" className="mt-4 rounded-lg bg-ice p-3">Este encarte está em processo de purga.</p>}
      {message && <p role="status" className="mt-4 rounded-lg bg-ice p-3">{message}</p>}
      {error && !confirmation && <p role="alert" className="mt-4 text-red-800">{error}</p>}
      <form ref={formRef} className="mt-6 space-y-6" onSubmit={event => void run('save', event)}>
        <fieldset disabled={busy || locked} className="grid gap-4 rounded-panel border border-ink/10 p-4 sm:grid-cols-2">
          <legend className="px-2 font-semibold">Cadastro</legend>
          <label className="grid gap-1 text-sm font-semibold">Título
            <input className={inputClass} value={fields.title} maxLength={160} required onChange={e => setFields({ ...fields, title: e.target.value })} />
          </label>
          <label className="grid gap-1 text-sm font-semibold">Endereço na URL
            <input className={inputClass} value={fields.slug} maxLength={140} readOnly={Boolean(record && record.status !== 'draft')}
              placeholder="Gerado pelo título se vazio" onChange={e => setFields({ ...fields, slug: e.target.value })} />
          </label>
          <label className="grid gap-1 text-sm font-semibold">Supermercado
            <select className={inputClass} value={fields.market} required disabled={Boolean(record)}
              onChange={e => setFields({ ...fields, market: e.target.value })}>
              <option value="">Selecione</option>
              {choices.markets.filter(item => !item.deleted_at || item.id === fields.market).map(item => {
                const city = choices.cities.find(city => city.id === item.city_id)
                return <option key={item.id} value={item.id}>{item.name}{city ? ` · ${optionLabel(city)}` : ''}</option>
              })}
            </select>
          </label>
          <label className="grid gap-1 text-sm font-semibold">Categoria
            <select className={inputClass} value={fields.category} required onChange={e => setFields({ ...fields, category: e.target.value })}>
              <option value="">Selecione</option>
              {choices.categories.filter(item => (item.active && !item.deleted_at) || item.id === fields.category)
                .map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm font-semibold sm:col-span-2">Descrição
            <textarea className={inputClass} rows={3} maxLength={2000} value={fields.description} onChange={e => setFields({ ...fields, description: e.target.value })} />
          </label>
        </fieldset>

        <fieldset disabled={busy || locked} className="space-y-3 rounded-panel border border-ink/10 p-4">
          <legend className="px-2 font-semibold">Arquivos</legend>
          <label className="grid gap-2 text-sm font-semibold">{stored.length ? 'Substituir arquivos' : 'Selecionar arquivos'}
            <input className={inputClass} type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" multiple onChange={event => {
              const selected = Array.from(event.target.files ?? [])
              event.target.value = ''
              if (selected.length) {
                setBusy(true); setError('')
                void selectFiles(selected, limits).then(setPicked, reason => setError(flyerError(reason))).finally(() => setBusy(false))
              }
            }} />
          </label>
          <p className="text-sm text-muted">Um PDF de até {limits.pdf_mb} MB ou imagens de até {limits.image_mb} MB cada. Até {limits.max_pages} páginas.</p>
          {picked.length ? (
            <>
              <FlyerFiles files={picked} disabled={busy} allowRemove onPreview={setPreview} onChange={(from, to) => setPicked(reordered(picked, from, to))} />
              <button type="button" className={secondaryButton} onClick={() => setPicked([])}>Cancelar seleção</button>
            </>
          ) : stored.length ? (
            <FlyerFiles files={stored} disabled={busy || locked} allowRemove={false} onPreview={setPreview}
              onChange={(from, to) => void more('reorder', from, to)} onRegenerate={file => void more('regenerate', undefined, undefined, file)} />
          ) : files.isError ? <p role="alert">Não foi possível listar os arquivos.</p>
            : record && files.isPending ? <p role="status">Carregando arquivos…</p> : <p>Nenhum arquivo enviado.</p>}
        </fieldset>

        <fieldset disabled={busy || locked} className="space-y-3 rounded-panel border border-ink/10 p-4">
          <legend className="px-2 font-semibold">Validade</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm font-semibold">Data de início
              <input className={inputClass} type="date" value={dates.start} onChange={e => editDates('start', e.target.value)} />
            </label>
            <label className="grid gap-1 text-sm font-semibold">Válido até
              <input className={inputClass} ref={endInput} type="date" value={dates.end} onChange={e => editDates('end', e.target.value)} />
            </label>
          </div>
          {expired && <p className="text-amber-900">O encarte está vencido.</p>}
          <p className="text-sm text-muted">Horário de São Paulo. Ao vencer, o encarte e seus arquivos serão apagados permanentemente.</p>
          {defaultValidity && <p className="text-sm text-amber-900">Sem término informado, a publicação usará a validade padrão de até {Math.min(limits.default_validity_days, limits.max_validity_days)} dias.</p>}
          {readMessage && <p role="status" className={suggestion && suggestion.value.confidence < 0.85 ? 'text-amber-900' : ''}>{readMessage}</p>}
          {!suggestion && dates.confidence !== null && (
            <p className="text-sm text-muted">{dates.source === 'ai' ? 'IA' : 'OCR local'} · {Math.round(dates.confidence * 100)}%{dates.evidence ? ` · ${dates.evidence}` : ''}</p>
          )}
          {suggestion && (
            <div className="rounded-lg bg-ice p-3 text-sm">
              <p>{suggestion.source === 'ai' ? 'IA' : 'OCR local'} · {Math.round(suggestion.value.confidence * 100)}% · {suggestion.value.valid_from ?? 'Início em aberto'} até {suggestion.value.valid_until}</p>
              {suggestion.value.evidence && <p className="mt-1">{suggestion.value.evidence}</p>}
              <button type="button" className={`${secondaryButton} mt-2`} onClick={() => setDates(fromSuggestion(suggestion))}>Usar sugestão</button>
            </div>
          )}
          {stored.length > 0 && (
            <button type="button" className={secondaryButton} disabled={reading} onClick={() => {
              setReadMessage('Preparando a leitura…'); setReading(true)
              void storedPicks().then(items => readValidity(items, false)).catch(() => {
                setReadMessage('Não foi possível abrir os originais.'); setReading(false)
              })
            }}>Reler validade</button>
          )}
          {record?.status === 'published' && !expired && dates.end && (
            <button type="button" className={`${secondaryButton} ml-2`} onClick={() => endInput.current?.focus()}>Renovar</button>
          )}
        </fieldset>

        <div className="flex flex-wrap gap-2">
          <button type="submit" className={primaryButton} disabled={busy || locked}>{busy ? 'Processando…' : record?.status === 'published' ? 'Salvar alterações' : 'Salvar encarte'}</button>
          {canPublish && <button type="button" className={secondaryButton} disabled={busy} onClick={() => confirm('publish')}>{dates.confidence !== null && dates.confidence >= 0.85 ? 'Publicar com esta validade' : 'Publicar agora'}</button>}
          {canPublish && <button type="button" className={secondaryButton} disabled={busy} onClick={() => confirm('schedule')}>Agendar</button>}
          {record && ['published', 'scheduled'].includes(record.status) && !locked && <button type="button" className={secondaryButton} disabled={busy} onClick={() => confirm('unpublish')}>Despublicar</button>}
          {record && !locked && (
            <>
              <button type="button" className={secondaryButton} disabled={busy} onClick={() => confirm('duplicate')}>Duplicar</button>
              <button type="button" className={`${secondaryButton} text-red-800`} disabled={busy} onClick={() => confirm('archive')}>Excluir</button>
            </>
          )}
        </div>
      </form>
      {preview && <FlyerPreview client={client} file={preview} onClose={() => setPreview(undefined)} />}
      {confirmation && (
        <CatalogDialog title={`${operationText[confirmation]}?`} busy={busy} onClose={() => setConfirmation(undefined)}>
          <p>{confirmation === 'archive' ? 'O encarte sairá do catálogo. Seus arquivos serão removidos pela rotina de purga.'
            : confirmation === 'duplicate' ? 'Uma cópia dos originais será salva em outro rascunho.'
              : confirmation === 'unpublish' ? 'O encarte sairá do catálogo público.'
                : 'Confira a validade antes de confirmar. O encarte e seus arquivos serão apagados ao vencer.'}</p>
          {error && <p role="alert" className="mt-2 text-red-800">{error}</p>}
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <button type="button" className={secondaryButton} disabled={busy} onClick={() => setConfirmation(undefined)}>Cancelar</button>
            <button type="button" className={primaryButton} disabled={busy}
              onClick={() => void (confirmation === 'duplicate' ? more('duplicate') : run(confirmation))}>
              {busy ? 'Processando…' : 'Confirmar'}
            </button>
          </div>
        </CatalogDialog>
      )}
    </main>
  )
}
