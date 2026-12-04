import { useEffect, useState } from 'react'
import type { AdminSupabase } from '../../lib/admin-supabase'
import { CatalogDialog, secondaryButton } from '../catalog/CatalogDialog'
import { canvasBlob, readOriginal, renderFlyerPage } from './media'
import type { PickedFile } from './media'
import type { FlyerFile } from './flyer-data'

type VisibleFile = PickedFile | FlyerFile
const isLocal = (file: VisibleFile): file is PickedFile => 'blob' in file

export function FlyerFiles({ files, disabled, allowRemove, onChange, onPreview, onRegenerate }: {
  files: VisibleFile[]
  disabled: boolean
  allowRemove: boolean
  onChange: (from: number, to: number) => void
  onPreview: (file: VisibleFile) => void
  onRegenerate?: (file: FlyerFile) => void
}) {
  const [dragged, setDragged] = useState<number | null>(null)
  return (
    <ol className="divide-y divide-ink/10 rounded-lg border border-ink/10">
      {files.map((file, index) => (
        <li
          key={file.id}
          className="flex flex-wrap items-center justify-between gap-2 p-3"
          draggable={!disabled && files.length > 1}
          onDragStart={event => {
            event.dataTransfer.setData('text/plain', String(index))
            event.dataTransfer.effectAllowed = 'move'
            setDragged(index)
          }}
          onDragEnd={() => setDragged(null)}
          onDragOver={event => { if (dragged !== null && !disabled) event.preventDefault() }}
          onDrop={event => {
            event.preventDefault()
            if (!disabled && dragged !== null && dragged !== index) onChange(dragged, index)
            setDragged(null)
          }}
        >
          <span className="min-w-0 break-all text-sm">
            {isLocal(file) ? file.name : file.mime_type === 'application/pdf' ? 'PDF original' : `Imagem ${index + 1}`}
            <span className="ml-2 text-muted">
              {isLocal(file) ? file.pages : file.page_count} {(isLocal(file) ? file.pages : file.page_count) === 1 ? 'página' : 'páginas'}
            </span>
          </span>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={secondaryButton} onClick={() => onPreview(file)}>Prévia</button>
            {files.length > 1 && (
              <>
                <button type="button" className={secondaryButton} aria-label={`Subir arquivo ${index + 1}`}
                  disabled={disabled || index === 0} onClick={() => onChange(index, index - 1)}>↑</button>
                <button type="button" className={secondaryButton} aria-label={`Descer arquivo ${index + 1}`}
                  disabled={disabled || index === files.length - 1} onClick={() => onChange(index, index + 1)}>↓</button>
              </>
            )}
            {!isLocal(file) && onRegenerate && (
              <button type="button" className={secondaryButton} disabled={disabled} onClick={() => onRegenerate(file)}>Regerar miniaturas</button>
            )}
            {allowRemove && <button type="button" className={secondaryButton} onClick={() => onChange(index, -1)} disabled={disabled}>Remover da seleção</button>}
          </div>
        </li>
      ))}
    </ol>
  )
}

export function FlyerPreview({ client, file, onClose }: { client: AdminSupabase; file: VisibleFile; onClose: () => void }) {
  const [page, setPage] = useState(1)
  const [preview, setPreview] = useState<{ page: number; url?: string; error?: string }>()
  const pages = isLocal(file) ? file.pages : file.page_count
  useEffect(() => {
    let active = true
    let objectUrl: string | undefined
    async function load() {
      try {
        const original = isLocal(file) ? file.blob : await readOriginal(client, file.storage_path)
        const mime = isLocal(file) ? file.mime : file.mime_type
        const canvas = mime === 'application/pdf' ? await renderFlyerPage(original, mime, page, 1200) : null
        const blob = canvas ? await canvasBlob(canvas, 'image/png') : original
        if (active) {
          objectUrl = URL.createObjectURL(blob)
          setPreview({ page, url: objectUrl })
        }
      } catch {
        if (active) setPreview({ page, error: 'Não foi possível abrir a prévia.' })
      }
    }
    void load()
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [client, file, page])

  return (
    <CatalogDialog title="Prévia do encarte" onClose={onClose}>
      {preview?.page !== page ? <p role="status">Carregando prévia…</p>
        : preview.error ? <p role="alert">{preview.error}</p>
          : <img src={preview.url} alt={`Encarte, página ${page}`} className="mx-auto max-h-[55dvh] max-w-full object-contain" />}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        {pages > 1 && (
          <>
            <button className={secondaryButton} type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>Anterior</button>
            <span>Página {page} de {pages}</span>
            <button className={secondaryButton} type="button" disabled={page === pages} onClick={() => setPage(page + 1)}>Próxima</button>
          </>
        )}
        <button className={secondaryButton} type="button" onClick={onClose}>Fechar</button>
      </div>
    </CatalogDialog>
  )
}
