import { useState } from 'react'
import { ArrowLeft, Upload } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import type { AdminSupabase } from '../../lib/admin-supabase'
import { saoPauloDay, validityInRange } from '../../../supabase/functions/_shared/validity'
import { CatalogDialog, inputClass, primaryButton, secondaryButton } from '../catalog/CatalogDialog'
import { toSlug } from '../catalog/catalog-data'
import { findDirectFlyer, flyerError, loadFiles, reloadFlyer, saveFlyer } from './flyer-data'
import type { Dates, Fields, FlyerLimits } from './flyer-data'
import { FlyerPreview } from './FlyerFiles'
import { displayDay, PublishProgressBar } from './FlyerFormUi'
import type { PublishProgress } from './FlyerFormUi'
import { titleFromFilename } from './filename'
import { selectFiles } from './media'
import type { PickedFile } from './media'
import { uploadFlyer } from './upload'

type Job = {
  file: PickedFile
  fields: Fields
  id?: string
  done?: boolean
  error?: string
}

export function FlyerUploadForm({ client, limits, onClose, onPublished, onChange }: {
  client: AdminSupabase
  limits: FlyerLimits
  onClose: () => void
  onPublished: (count: number) => void
  onChange: () => void
}) {
  const cache = useQueryClient()
  const [picked, setPicked] = useState<PickedFile[]>([])
  const [until, setUntil] = useState('')
  const [preview, setPreview] = useState<PickedFile>()
  const [jobs, setJobs] = useState<Job[]>()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<PublishProgress>()
  const [error, setError] = useState('')
  const today = saoPauloDay()
  const complete = jobs?.filter(job => job.done).length ?? 0
  const total = picked.length
  const remaining = total - complete

  async function chooseFiles(selected: File[]) {
    if (!selected.length || busy || jobs) return
    setBusy(true)
    setError('')
    try {
      const additions: PickedFile[] = []
      for (const file of selected) {
        const [validated] = await selectFiles([file], limits)
        additions.push(validated)
      }
      setPicked(previous => [...previous, ...additions])
    } catch (reason) {
      setError(flyerError(reason))
    } finally {
      setBusy(false)
    }
  }

  function checkDate() {
    if (validityInRange({ valid_from: null, valid_until: until, confidence: 0, evidence: '' }, today, limits.max_validity_days)) return true
    setError('Confira a data de validade e o limite de dias.')
    return false
  }

  async function publish() {
    if (busy || !remaining || !checkDate()) return
    const dates: Dates = { start: '', end: until, source: 'manual', confidence: null, evidence: null }
    const batch: Job[] = jobs?.map(job => ({ ...job })) ?? picked.map(file => {
      const title = titleFromFilename(file.name) || 'Encarte de ofertas'
      const slugPart = toSlug(title).slice(0, 110).replace(/-$/, '') || 'encarte'
      const suffix = file.id.replaceAll('-', '').slice(0, 16)
      return { file, fields: { title, slug: [slugPart, until, suffix].join('-'), market: null, category: null, description: '' } }
    })
    setBusy(true)
    setError('')
    setJobs(batch.map(job => ({ ...job })))
    let published = complete
    try {
      for (const [index, job] of batch.entries()) {
        if (job.done) continue
        const retry = Boolean(job.error)
        const report = (step: string) => setProgress({
          value: published, total,
          label: total === 1 ? step : `Encarte ${index + 1} de ${total} · ${step}`,
        })
        delete job.error
        report('Preparando o envio…')
        try {
          const previous = job.id ? await reloadFlyer(client, job.id)
            : retry ? await findDirectFlyer(client, job.fields.slug) : null
          let record = previous ?? await saveFlyer(client, null, 'save', job.fields, dates)
          job.id = record.id
          if (record.status !== 'published') {
            if (!previous || !(await loadFiles(client, record.id)).length) {
              await uploadFlyer(client, record, [job.file], state =>
                report(state.phase === 'verifying' ? 'Verificando o arquivo…' : 'Enviando o arquivo…'))
              record = await reloadFlyer(client, record.id)
            }
            report('Publicando no catálogo…')
            await saveFlyer(client, record, 'publish', job.fields, dates)
          }
          job.done = true
          published++
        } catch (reason) {
          job.error = flyerError(reason)
        }
        setJobs(batch.map(item => ({ ...item })))
      }
      if (published === total) onPublished(total)
    } finally {
      setBusy(false)
      setProgress(undefined)
      onChange()
      void cache.invalidateQueries({ queryKey: ['public-catalog'] })
    }
  }

  const publishLabel = remaining > 1 ? `Publicar ${remaining} encartes` : 'Publicar encarte'

  return (
    <main className="mx-auto max-w-4xl px-gutter py-6 sm:py-8">
      <button type="button" className="mb-3 inline-flex min-h-10 items-center gap-2 text-sm font-semibold underline underline-offset-4"
        disabled={busy} onClick={onClose}><ArrowLeft aria-hidden="true" size={16} /> Voltar aos encartes</button>
      <header className="contrast-surface flex items-center gap-4 rounded-panel p-5 sm:p-6">
        <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-brand text-ink"><Upload aria-hidden="true" size={22} /></span>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Adicionar encartes</h1>
      </header>

      {error && !confirming && <p role="alert" className="mt-4 text-red-800">{error}</p>}
      <form className="mt-6 space-y-6" onSubmit={event => {
        event.preventDefault()
        if (remaining && checkDate()) {
          setError('')
          setConfirming(true)
        }
      }}>
        {!jobs && <fieldset disabled={busy} className="min-w-0 space-y-2">
          <legend className="mb-2 text-lg font-bold">Arquivos</legend>
          <label className="relative grid cursor-pointer justify-items-center gap-2 rounded-panel border-2 border-dashed border-ink/35 bg-ice px-4 py-6 text-center hover:border-ink focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink sm:py-8"
            onDragOver={event => event.preventDefault()} onDrop={event => {
              event.preventDefault()
              void chooseFiles(Array.from(event.dataTransfer.files))
            }}>
            <Upload aria-hidden="true" size={26} />
            <span className="font-semibold">{picked.length ? 'Adicionar mais arquivos' : 'Selecionar arquivos'}</span>
            <span className="text-sm text-muted">Cada PDF ou imagem vira um encarte separado.</span>
            <input className="absolute inset-0 h-full w-full cursor-pointer opacity-0" type="file" aria-label="Selecionar arquivos"
              aria-describedby="flyer-upload-limits" accept=".pdf,.jpg,.jpeg,.png,.webp" multiple onChange={event => {
                const selected = Array.from(event.target.files ?? [])
                event.target.value = ''
                void chooseFiles(selected)
              }} />
          </label>
          <p id="flyer-upload-limits" className="text-sm text-muted">PDF de até {limits.pdf_mb} MB e {limits.max_pages} páginas ou JPG, PNG e WebP de até {limits.image_mb} MB.</p>
        </fieldset>}

        {picked.length > 0 && (
          <ul className="divide-y divide-ink/10 rounded-lg border border-ink/10">
            {picked.map((file, index) => (
              <li key={file.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <span className="min-w-0 break-all text-sm">{file.name}
                  {jobs?.[index].done && <span className="ml-2 font-semibold">Publicado</span>}
                  {jobs?.[index].error && <span className="block text-red-800">{jobs[index].error}</span>}
                </span>
                {!jobs && <div className="flex gap-2">
                  <button type="button" className={secondaryButton} disabled={busy} onClick={() => setPreview(file)}>Prévia</button>
                  <button type="button" className={secondaryButton} disabled={busy}
                    aria-label={`Remover ${file.name}`} onClick={() => setPicked(previous => previous.filter(item => item.id !== file.id))}>Remover</button>
                </div>}
              </li>
            ))}
          </ul>
        )}

        <label className="grid max-w-xs gap-1 text-sm font-semibold">Disponível até
          <input className={inputClass} type="date" min={today} required disabled={busy || Boolean(jobs)}
            value={until} onChange={event => setUntil(event.target.value)} />
        </label>
        <button type="submit" className={primaryButton} disabled={busy || !remaining}>
          {jobs ? 'Tentar os pendentes novamente' : publishLabel}
        </button>
      </form>

      {preview && <FlyerPreview client={client} file={preview} onClose={() => setPreview(undefined)} />}
      {confirming && <CatalogDialog title={`${jobs ? 'Tentar publicar novamente' : publishLabel}?`} busy={busy} onClose={() => setConfirming(false)}>
        <p className="mb-3 font-semibold">{total === 1 ? titleFromFilename(picked[0].name) || 'Encarte de ofertas'
          : `${total} encartes com a mesma validade`}</p>
        <p className="mb-4 text-sm">Disponível até {displayDay(until)}.</p>
        {progress && <PublishProgressBar progress={progress} />}
        {!busy && jobs && remaining > 0 && <p role="alert" className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">
          {complete} de {total} publicados. Confira os arquivos pendentes na lista ou tente novamente.
        </p>}
        {error && <p role="alert" className="mb-3 text-sm text-red-800">{error}</p>}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button type="button" className={secondaryButton} disabled={busy} onClick={() => setConfirming(false)}>{jobs ? 'Ver lista' : 'Cancelar'}</button>
          <button type="button" className={primaryButton} disabled={busy} onClick={() => void publish()}>
            {busy ? 'Em andamento…' : jobs ? 'Tentar novamente' : 'Confirmar'}
          </button>
        </div>
      </CatalogDialog>}
    </main>
  )
}
