import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { CatalogDialog, primaryButton, secondaryButton } from './CatalogDialog'

export function EditorForm({ title, children, onSave, onClose, submitLabel = 'Salvar' }: {
  title: string; children: ReactNode; submitLabel?: string; onSave: (form: FormData) => Promise<void>; onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try { await onSave(new FormData(event.currentTarget)); onClose() }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Não foi possível salvar. Tente novamente.') }
    finally { setBusy(false) }
  }
  return (
    <CatalogDialog title={title} onClose={onClose} busy={busy}>
      <form onSubmit={event => void submit(event)} className="space-y-4">
        {children}
        {error && <p role="alert" className="text-red-800">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button className={primaryButton} type="submit" disabled={busy}>{busy ? 'Salvando…' : submitLabel}</button>
          <button className={secondaryButton} type="button" onClick={onClose} disabled={busy}>Cancelar</button>
        </div>
      </form>
    </CatalogDialog>
  )
}

