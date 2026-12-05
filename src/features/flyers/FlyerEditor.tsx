import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowLeft, ChevronDown, Upload } from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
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
import { extractFlyer, titleFromFilename } from './extract'
import { readOriginal, selectFiles } from './media'
import type { PickedFile } from './media'
import { regenerateThumbs, uploadFlyer } from './upload'
import { FlyerFiles, FlyerPreview } from './FlyerFiles'

type Choices = CatalogOptions & { markets: Awaited<ReturnType<typeof loadMarketOptions>> }
const emptyDates: Dates = { start: '', end: '', source: 'manual', confidence: null, evidence: null }
const createCategory = 'auto-category'
const themes: [RegExp, string][] = [
  [/\b(natal|natalin[oa]s?|panetones?|ceia)\b/, 'Natal'],
  [/\b(hortifruti|flv|frutas?|verduras?|legumes?)\b/, 'Hortifrúti'],
  [/\b(acougue|churrasco|carnes?)\b/, 'Açougue'],
  [/\b(padaria|paes|bolos?)\b/, 'Padaria'],
  [/\b(bebidas?|cervejas?|vinhos?)\b/, 'Bebidas'],
]

function themedCategory(title: string, filename: string) {
  const text = toSlug(`${title} ${filename}`).replace(/-/g, ' ')
  return themes.find(([pattern]) => pattern.test(text))?.[1]
}

function findMarket(choices: Choices, filename: string, text: string, brand?: string, cityName?: string) {
  const words = `-${toSlug(`${filename} ${text}`)}-`
  const brandSlug = toSlug(brand ?? '')
  const active = choices.markets.filter(market => market.active && !market.deleted_at)
  const matches = active.filter(market => {
    const name = toSlug(market.name)
    return words.includes(`-${name}-`) || (brandSlug && name === brandSlug) ||
      (brandSlug.length >= 3 && !['super', 'mercado', 'supermercado', 'atacadista'].includes(brandSlug) && name.startsWith(`${brandSlug}-`))
  })
  const byCity = matches.filter(market => {
    const city = choices.cities.find(item => item.id === market.city_id)
    return city && (toSlug(city.name) === toSlug(cityName ?? '') || words.includes(`-${toSlug(city.name)}-`))
  })
  return (byCity.length === 1 ? byCity[0] : matches.length === 1 ? matches[0] : active.length === 1 ? active[0] : undefined)?.id ?? ''
}

async function ensureCategory(client: AdminSupabase, name: string) {
  const slug = toSlug(name)
  const inserted = await client.from('categories').insert({ name, slug, active: true }).select('id').single()
  if (!inserted.error) return inserted.data.id
  if (inserted.error.code !== '23505') throw inserted.error
  const existing = await client.from('categories').select('id').eq('slug', slug).eq('active', true).is('deleted_at', null).maybeSingle()
  if (existing.data) return existing.data.id
  throw new Error('Já existe uma categoria arquivada ou desativada com esse nome. Selecione uma categoria ativa.')
}

function defaultCategory(choices: Choices, marketId: string) {
  const active = choices.categories.filter(category => category.active && !category.deleted_at)
  const marketCategory = choices.markets.find(market => market.id === marketId)?.category_id
  return active.find(category => category.id === marketCategory)?.id ?? (active.length === 1 ? active[0].id : '')
}

function initialFields(flyer: Flyer | null, choices: Choices): Fields {
  const active = choices.markets.filter(market => market.active && !market.deleted_at)
  const market = flyer?.supermarket_id ?? (active.length === 1 ? active[0].id : '')
  return {
    title: flyer?.title ?? '', slug: flyer?.slug ?? '', description: flyer?.description ?? '',
    market, category: flyer?.category_id ?? defaultCategory(choices, market),
  }
}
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

export function FlyerEditor({ client, initial, choices, limits, onClose, onChange, onRefreshChoices }: {
  client: AdminSupabase
  initial: Flyer | null
  choices: Choices
  limits: FlyerLimits
  onClose: () => void
  onChange: () => void
  onRefreshChoices: () => void
}) {
  const cache = useQueryClient()
  const navigate = useNavigate()
  const [record, setRecord] = useState(initial)
  const [fields, setFields] = useState(() => initialFields(initial, choices))
  const [categoryName, setCategoryName] = useState<string>()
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
  const datesEdited = useRef(Boolean(initial?.valid_from || initial?.valid_until))
  const titleEdited = useRef(Boolean(initial))
  const marketEdited = useRef(Boolean(initial))
  const categoryEdited = useRef(Boolean(initial))
  const analysis = useRef<AbortController>()
  const endInput = useRef<HTMLInputElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
  useEffect(() => () => analysis.current?.abort(), [])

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
  const needsSchedule = dates.start > today
  const pastValidity = Boolean(dates.end && dates.end < today)
  const missingMarket = !choices.markets.some(item => item.active && !item.deleted_at)
  const missingCategory = !choices.categories.some(item => item.active && !item.deleted_at)
  const quickPublish = Boolean(picked.length && record?.status !== 'published' && !pastValidity)

  async function readDocument(source: PickedFile[], fill: boolean) {
    if (!source.length) return
    analysis.current?.abort()
    const job = new AbortController()
    analysis.current = job
    setReading(true)
    setReadMessage('Lendo título e validade…')
    setSuggestion(undefined)
    try {
      const result = await extractFlyer(client, source, limits.max_validity_days, job.signal)
      if (job.signal.aborted) return
      if (fill) {
        const detectedMarket = findMarket(choices, source[0].name, result.text, result.market, result.city)
        const title = result.title || titleFromFilename(source[0].name) || 'Encarte de ofertas'
        const retainTitle = titleEdited.current
        const retainMarket = marketEdited.current
        const retainCategory = categoryEdited.current
        const theme = themedCategory(title, source[0].name)
        const existingTheme = choices.categories.find(item => item.active && !item.deleted_at && theme && toSlug(item.name) === toSlug(theme))
        if (!retainCategory) setCategoryName(theme)
        setFields(previous => ({
          ...previous,
          title: retainTitle ? previous.title : title,
          market: retainMarket ? previous.market : detectedMarket,
          category: retainCategory ? previous.category : existingTheme?.id ?? (theme ? createCategory : defaultCategory(choices, retainMarket ? previous.market : detectedMarket)),
        }))
      }
      setSuggestion(result.validity)
      if (fill && result.validity && !datesEdited.current) setDates(fromSuggestion(result.validity))
      setReadMessage(result.validity ? 'Leitura concluída. Confira os dados antes de publicar.' : 'Não encontrei a validade impressa. Preencha as datas abaixo.')
    } catch {
      if (!job.signal.aborted) setReadMessage('Não foi possível ler o arquivo. Preencha os dados abaixo.')
    } finally {
      if (!job.signal.aborted) setReading(false)
    }
  }

  function selectDocuments(next: PickedFile[]) {
    setPicked(next)
    if (!record) {
      if (!titleEdited.current) setFields(previous => ({ ...previous, title: next.length ? titleFromFilename(next[0].name) : '' }))
      if (!datesEdited.current) setDates(emptyDates)
    }
    if (next.length) { void readDocument(next, !record || record.status === 'draft'); return }
    analysis.current?.abort()
    setReading(false)
    setSuggestion(undefined)
    setReadMessage('')
  }

  async function chooseFiles(selected: File[]) {
    if (!selected.length || busy || locked) return
    setBusy(true)
    setError('')
    try { selectDocuments(await selectFiles(selected, limits)) }
    catch (reason) { setError(flyerError(reason)) }
    finally { setBusy(false) }
  }

  async function run(operation: FlyerOperation, event?: FormEvent) {
    event?.preventDefault()
    if (busy || reading) return
    const sending = picked
    const releasing = operation === 'publish' || operation === 'schedule'
    const sendAndRelease = releasing && sending.length > 0
    const slugPart = toSlug(fields.title).slice(0, 129).replace(/-$/, '') || 'encarte'
    const payload = { ...fields, slug: fields.slug.trim() || (dates.end ? `${slugPart}-${dates.end}` : slugPart) }
    if (releasing && (limits.require_manual_dates && !dates.end || operation === 'schedule' && !dates.start)) {
      setError('Preencha as datas de validade antes de continuar.')
      return
    }
    if (releasing && dates.end &&
      !validityInRange({ valid_from: dates.start || null, valid_until: dates.end, confidence: 0, evidence: '' }, today, limits.max_validity_days)) {
      setError('Confira a data de início, a de término e a duração máxima.')
      return
    }
    setError(''); setMessage(''); setBusy(true)
    try {
      if ((operation === 'save' || releasing) && payload.category === createCategory && categoryName) {
        payload.category = await ensureCategory(client, categoryName)
        onRefreshChoices()
        void cache.invalidateQueries({ queryKey: ['public-categories'] })
      }
      let updated = await saveFlyer(client, record, sendAndRelease ? 'save' : operation, payload, dates)
      setRecord(updated)
      if (operation === 'archive') { onChange(); onClose(); return }
      setFields(previous => ({ ...previous, slug: updated.slug, category: payload.category }))
      if ((operation === 'save' || sendAndRelease) && sending.length) {
        const upload = await uploadFlyer(client, updated, sending)
        updated = await reloadFlyer(client, updated.id)
        setRecord(updated)
        setPicked([])
        void cache.invalidateQueries({ queryKey: ['flyer-files', updated.id] })
        if (sendAndRelease) {
          updated = await saveFlyer(client, updated, operation, payload, dates)
          setRecord(updated)
        }
        setMessage(upload.thumbnailFailures ? 'Originais guardados. Você pode regerar as miniaturas que falharam.' : 'Originais e miniaturas salvos.')
      } else if (!releasing) setMessage(operation === 'unpublish' ? 'Encarte despublicado.' : 'Encarte salvo.')
      if (releasing) {
        void cache.invalidateQueries({ queryKey: ['public-catalog', choices.cities.find(item => item.id === updated.city_id)?.slug] })
        setReadMessage('')
        setDates(initialDates(updated))
        setMessage(operation === 'publish' ? 'Encarte publicado.' : 'Encarte agendado.')
      }
      setConfirmation(undefined)
      onChange()
      if (sendAndRelease && operation === 'publish') {
        const market = choices.markets.find(item => item.id === updated.supermarket_id)
        const city = choices.cities.find(item => item.id === updated.city_id)
        if (city?.slug && market?.slug) void navigate(`/${city.slug}/mercado/${market.slug}`)
      }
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

  async function readStored() {
    setBusy(true)
    setReadMessage('Preparando a leitura…')
    try { await readDocument(await storedPicks(), false) }
    catch { setReadMessage('Não foi possível abrir os originais.') }
    finally { setBusy(false) }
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
    datesEdited.current = true
    setDates(previous => ({ ...previous, [key]: value, source: 'manual', confidence: null, evidence: null }))
  }

  function confirm(operation: Confirmation) {
    if ((operation === 'publish' || operation === 'schedule') && !formRef.current?.reportValidity()) return
    setError('')
    setConfirmation(operation)
  }

  return (
    <main className="mx-auto max-w-4xl px-gutter py-6 sm:py-8">
      <button className="mb-3 inline-flex min-h-10 items-center gap-2 text-sm font-semibold underline underline-offset-4" type="button" disabled={busy} onClick={onClose}>
        <ArrowLeft aria-hidden="true" size={16} /> Voltar aos encartes
      </button>
      <h1 className="text-3xl font-bold tracking-tight">{record ? 'Editar encarte' : 'Novo encarte'}</h1>
      {locked && <p role="alert" className="mt-4 rounded-lg bg-ice p-3">Este encarte está em processo de purga.</p>}
      {message && <p role="status" className="mt-4 rounded-lg bg-ice p-3">{message}</p>}
      {error && !confirmation && <p role="alert" className="mt-4 text-red-800">{error}</p>}
      <form ref={formRef} className="mt-6 space-y-6" onSubmit={event => void run('save', event)}>
        <fieldset disabled={busy || locked} className="min-w-0 space-y-4">
          <legend className="mb-2 text-lg font-bold">Arquivo do encarte</legend>
          <label className="relative grid cursor-pointer justify-items-center gap-2 rounded-panel border-2 border-dashed border-ink/35 bg-ice px-4 py-6 text-center hover:border-ink focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink sm:py-8"
            onDragOver={event => event.preventDefault()}
            onDrop={event => {
              event.preventDefault()
              void chooseFiles(Array.from(event.dataTransfer.files))
            }}>
            <Upload aria-hidden="true" size={26} />
            <span className="font-semibold">{stored.length ? 'Substituir arquivos' : 'Selecionar arquivos'}</span>
            <span className="text-sm text-muted">Arraste um PDF ou imagens JPG, PNG ou WebP.</span>
            <input className="absolute inset-0 h-full w-full cursor-pointer opacity-0" type="file" aria-label={stored.length ? 'Substituir arquivos' : 'Selecionar arquivos'}
              aria-describedby="flyer-file-limits" accept=".pdf,.jpg,.jpeg,.png,.webp" multiple onChange={event => {
                const selected = Array.from(event.target.files ?? [])
                event.target.value = ''
                void chooseFiles(selected)
              }} />
          </label>
          <p id="flyer-file-limits" className="text-sm text-muted">PDF de até {limits.pdf_mb} MB ou imagens de até {limits.image_mb} MB cada. Até {limits.max_pages} páginas.</p>
          {picked.length ? (
            <FlyerFiles files={picked} disabled={busy || locked} allowRemove onPreview={setPreview}
              onChange={(from, to) => selectDocuments(reordered(picked, from, to))} />
          ) : stored.length ? (
            <FlyerFiles files={stored} disabled={busy || locked} allowRemove={false} onPreview={setPreview}
              onChange={(from, to) => void more('reorder', from, to)} onRegenerate={file => void more('regenerate', undefined, undefined, file)} />
          ) : files.isError ? <p role="alert">Não foi possível listar os arquivos.</p>
            : record && files.isPending ? <p role="status">Carregando arquivos…</p> : null}
        </fieldset>

        <fieldset disabled={busy || locked} className="min-w-0 rounded-panel border border-ink/15 p-4 sm:p-5">
          <legend className="px-2 text-lg font-bold">Confira os dados</legend>
          {readMessage && <p role="status" className="mb-4 rounded-lg bg-ice p-3 text-sm">{readMessage}</p>}
          {!record && (missingMarket || (missingCategory && fields.category !== createCategory)) && (
            <div className="mb-4 space-y-2 rounded-lg bg-ice p-3 text-sm">
              <p>Para salvar, complete o catálogo. Você pode continuar a leitura do arquivo nesta aba.</p>
              <div className="flex flex-wrap gap-2">
                {missingCategory && <Link target="_blank" rel="noopener" className={`${secondaryButton} inline-flex items-center`} to="/admin/categorias">Cadastrar categoria <span className="sr-only">(nova aba)</span></Link>}
                {missingMarket && <Link target="_blank" rel="noopener" className={`${secondaryButton} inline-flex items-center`} to="/admin/supermercados">Cadastrar supermercado <span className="sr-only">(nova aba)</span></Link>}
                <button type="button" className={secondaryButton} onClick={onRefreshChoices}>Atualizar opções</button>
              </div>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid min-w-0 gap-1 text-sm font-semibold sm:col-span-2">Título
              <input className={inputClass} value={fields.title} maxLength={160} required onChange={event => {
                titleEdited.current = true
                setFields({ ...fields, title: event.target.value })
              }} />
            </label>
            <label className="grid min-w-0 gap-1 text-sm font-semibold">Supermercado
              <select className={inputClass} value={fields.market} required disabled={Boolean(record)}
                onChange={event => {
                  const market = event.target.value
                  marketEdited.current = true
                  setFields({ ...fields, market, category: categoryEdited.current || categoryName ? fields.category : defaultCategory(choices, market) })
                }}>
                <option value="">Selecione</option>
                {choices.markets.filter(item => (item.active && !item.deleted_at) || item.id === fields.market).map(item => {
                  const city = choices.cities.find(city => city.id === item.city_id)
                  return <option key={item.id} value={item.id}>{item.name}{city ? ` · ${optionLabel(city)}` : ''}</option>
                })}
              </select>
            </label>
            <label className="grid min-w-0 gap-1 text-sm font-semibold">Categoria
              <select className={inputClass} value={fields.category} required onChange={event => {
                categoryEdited.current = true
                setFields({ ...fields, category: event.target.value })
              }}>
                <option value="">Selecione</option>
                {categoryName && (fields.category === createCategory || !choices.categories.some(item => item.active && !item.deleted_at && toSlug(item.name) === toSlug(categoryName))) &&
                  <option value={createCategory}>Criar categoria {categoryName}</option>}
                {choices.categories.filter(item => (item.active && !item.deleted_at) || item.id === fields.category)
                  .map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <label className="grid min-w-0 gap-1 text-sm font-semibold">Data de início
              <input className={inputClass} type="date" value={dates.start} onChange={e => editDates('start', e.target.value)} />
            </label>
            <label className="grid min-w-0 gap-1 text-sm font-semibold">Válido até
              <input className={inputClass} ref={endInput} type="date" value={dates.end} onChange={e => editDates('end', e.target.value)} />
            </label>
          </div>
          {(expired || pastValidity) && <p className="mt-3 text-sm text-amber-900">O encarte está vencido.</p>}
          {defaultValidity && record && !reading && <p className="mt-3 text-sm text-muted">Sem término informado, a publicação pode usar a validade padrão de até {Math.min(limits.default_validity_days, limits.max_validity_days)} dias.</p>}
          {dates.confidence !== null && (
            <p className="mt-3 break-words text-sm text-muted">{dates.source === 'ai' ? 'IA' : 'OCR local'} · {Math.round(dates.confidence * 100)}%{dates.evidence ? ` · ${dates.evidence}` : ''}</p>
          )}
          {suggestion && (suggestion.value.valid_from !== (dates.start || null) || suggestion.value.valid_until !== dates.end) && (
            <button type="button" className={`${secondaryButton} mt-3`} onClick={() => {
              datesEdited.current = true
              setDates(fromSuggestion(suggestion))
            }}>Usar datas sugeridas</button>
          )}
          <details className="mt-4 border-t border-ink/10 pt-3">
            <summary className="min-h-8 cursor-pointer text-sm font-semibold">Detalhes opcionais</summary>
            <div className="mt-3 grid gap-4">
              <label className="grid min-w-0 gap-1 text-sm font-semibold">Endereço na URL
                <input className={inputClass} value={fields.slug} maxLength={140} readOnly={Boolean(record && record.status !== 'draft')}
                  placeholder="Gerado automaticamente" onChange={e => setFields({ ...fields, slug: e.target.value })} />
              </label>
              <label className="grid min-w-0 gap-1 text-sm font-semibold">Descrição
                <textarea className={inputClass} rows={3} maxLength={2000} value={fields.description} onChange={e => setFields({ ...fields, description: e.target.value })} />
              </label>
              {stored.length > 0 && <div><button type="button" className={secondaryButton} disabled={reading} onClick={() => void readStored()}>Reler validade</button></div>}
              {record?.status === 'published' && !expired && dates.end && (
                <div><button type="button" className={secondaryButton} onClick={() => endInput.current?.focus()}>Renovar</button></div>
              )}
            </div>
          </details>
        </fieldset>

        <div className="flex flex-wrap items-start gap-2">
          {quickPublish && <button type="button" className={primaryButton} disabled={busy || reading || locked}
            onClick={() => confirm(needsSchedule ? 'schedule' : 'publish')}>{needsSchedule ? 'Enviar e agendar' : 'Enviar, publicar e ver supermercado'}</button>}
          {canPublish && record?.status !== 'published' && !pastValidity && (
            <button type="button" className={primaryButton} disabled={busy || reading} onClick={() => confirm(needsSchedule ? 'schedule' : 'publish')}>
              {needsSchedule ? 'Agendar' : 'Publicar agora'}
            </button>
          )}
          <button type="submit" className={quickPublish || (canPublish && record?.status !== 'published' && !pastValidity) ? secondaryButton : primaryButton} disabled={busy || reading || locked}>
            {busy ? 'Processando…' : record?.status === 'published' ? 'Salvar alterações' : 'Salvar encarte'}
          </button>
          {record && !locked && (
            <details className="group">
              <summary className={`${secondaryButton} flex cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden`}>
                Mais ações <ChevronDown aria-hidden="true" size={15} className="group-open:rotate-180" />
              </summary>
              <div className="mt-2 flex flex-wrap gap-2">
                {canPublish && !needsSchedule && !pastValidity && <button type="button" className={secondaryButton} disabled={busy || reading} onClick={() => confirm('schedule')}>Agendar</button>}
                {canPublish && record.status === 'published' && !pastValidity && <button type="button" className={secondaryButton} disabled={busy || reading} onClick={() => confirm('publish')}>Publicar agora</button>}
                {['published', 'scheduled'].includes(record.status) && <button type="button" className={secondaryButton} disabled={busy || reading} onClick={() => confirm('unpublish')}>Despublicar</button>}
                <button type="button" className={secondaryButton} disabled={busy || reading} onClick={() => confirm('duplicate')}>Duplicar</button>
                <button type="button" className={`${secondaryButton} text-red-800`} disabled={busy || reading} onClick={() => confirm('archive')}>Excluir</button>
              </div>
            </details>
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
