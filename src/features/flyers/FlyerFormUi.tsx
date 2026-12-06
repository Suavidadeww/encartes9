import { Upload } from 'lucide-react'

export type PublishProgress = { value: number; total: number; label: string }

export function PublishProgressBar({ progress }: { progress: PublishProgress }) {
  return (
    <div className="space-y-3 rounded-panel border border-ink/10 bg-ice p-4">
      <p role="status" className="flex items-center gap-2 text-sm font-semibold text-ink">
        <Upload aria-hidden="true" size={17} />{progress.label}
      </p>
      <progress className="block h-3 w-full rounded-full accent-brand" aria-label="Progresso da publicação"
        value={progress.value} max={progress.total} />
    </div>
  )
}

export function displayDay(day: string) {
  return day.split('-').reverse().join('/')
}
