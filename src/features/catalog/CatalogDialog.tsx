import { useEffect, useId, useRef } from 'react'
import type { ReactNode } from 'react'

export const inputClass = 'min-h-10 w-full rounded-lg border border-ink/25 bg-paper px-3 py-2 text-base text-ink'
export const primaryButton = 'min-h-10 rounded-lg bg-brand px-4 py-2 font-semibold text-ink disabled:opacity-60'
export const secondaryButton = 'min-h-10 rounded-lg border border-ink/25 bg-paper px-3 py-2 font-semibold text-ink disabled:opacity-60'

export function CatalogDialog({ title, children, busy = false, onClose }: {
  title: string
  children: ReactNode
  busy?: boolean
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    const opener = document.activeElement
    dialog?.showModal()
    return () => {
      dialog?.close()
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [])

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="max-h-[85dvh] w-[min(38rem,calc(100%-2rem))] rounded-panel bg-paper p-5 text-ink shadow-panel backdrop:bg-ink/60 sm:p-7"
      onCancel={event => { event.preventDefault(); if (!busy) onClose() }}
    >
      <h2 id={titleId} className="text-xl font-bold tracking-tight">{title}</h2>
      <div className="mt-5">{children}</div>
    </dialog>
  )
}
