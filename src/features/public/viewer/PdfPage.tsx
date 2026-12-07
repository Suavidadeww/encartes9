import { useEffect, useRef, useState } from 'react'
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import { loadPdfBrowser } from '../../../lib/pdf-browser'

export function usePdfDocument(url: string | null, attempt: number) {
  const [state, setState] = useState<{
    url: string; attempt: number; pdf?: PDFDocumentProxy; error?: boolean; progress?: number
  }>()
  useEffect(() => {
    if (!url) return
    let active = true
    let task: PDFDocumentLoadingTask | undefined
    void loadPdfBrowser().then(async library => {
      if (!active) return
      const resources = new URL('/pdf/', window.location.origin)
      task = library.getDocument({
        url, disableAutoFetch: true, disableStream: true,
        cMapUrl: new URL('cmaps/', resources).href,
        standardFontDataUrl: new URL('standard_fonts/', resources).href,
        wasmUrl: new URL('wasm/', resources).href,
        iccUrl: new URL('iccs/', resources).href,
        enableXfa: false,
      })
      task.onProgress = ({ loaded, total }: { loaded: number; total: number }) => {
        if (active && total > 0) setState(previous => previous?.pdf && previous.url === url && previous.attempt === attempt
          ? previous : { url, attempt, progress: Math.min(100, (loaded / total) * 100) })
      }
      const pdf = await task.promise
      if (active) setState({ url, attempt, pdf })
    }).catch(() => { if (active) setState({ url, attempt, error: true }) })
    return () => { active = false; void task?.destroy().catch(() => undefined) }
  }, [url, attempt])
  return state?.url === url && state.attempt === attempt ? state : undefined
}

const maxCanvasPixels = 12_000_000
const maxCanvasSide = 6144

function displayDensity() {
  const zoom = window.visualViewport?.scale ?? 1
  const density = (window.devicePixelRatio || 1) * zoom
  return Math.min(6, Math.max(1, Math.round(density * 4) / 4))
}

export function PdfPage({ pdf, page, width, label, onError, onReady, onRatio }: {
  pdf: PDFDocumentProxy; page: number; width: number; label: string; onError: () => void
  onReady: () => void; onRatio: (ratio: number) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const [density, setDensity] = useState(displayDensity)
  useEffect(() => {
    const viewport = window.visualViewport
    const measure = () => setDensity(displayDensity())
    window.addEventListener('resize', measure)
    viewport?.addEventListener('resize', measure)
    return () => {
      window.removeEventListener('resize', measure)
      viewport?.removeEventListener('resize', measure)
    }
  }, [])
  useEffect(() => {
    const container = host.current
    if (!container || width <= 1) return
    let active = true
    let task: RenderTask | undefined
    let rendered: HTMLCanvasElement | undefined
    const timer = window.setTimeout(() => {
      void pdf.getPage(page).then(async entry => {
        if (!active) return
        const base = entry.getViewport({ scale: 1 })
        onRatio(base.width / base.height)
        const scale = Math.min(
          width * density / base.width,
          Math.sqrt(maxCanvasPixels / (base.width * base.height)),
          maxCanvasSide / Math.max(base.width, base.height),
        )
        const viewport = entry.getViewport({ scale })
        const canvas = document.createElement('canvas')
        canvas.width = Math.ceil(viewport.width)
        canvas.height = Math.ceil(viewport.height)
        canvas.className = 'block h-auto w-full'
        task = entry.render({ canvas, viewport })
        await task.promise
        if (active) {
          rendered = canvas
          container.replaceChildren(canvas)
          onReady()
        }
      }).catch(() => { if (active && !container.firstElementChild) onError() })
    }, 120)
    return () => {
      active = false
      window.clearTimeout(timer)
      if (!rendered) task?.cancel()
    }
  }, [pdf, page, width, density, onError, onReady, onRatio])
  return <div ref={host} role="img" aria-label={label} />
}
