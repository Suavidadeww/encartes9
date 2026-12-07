import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { mediaUrl } from '../catalog-api'
import type { PublicFlyerFile } from '../catalog-api'
import { PdfPage, usePdfDocument } from './PdfPage'
import './reader.css'

const clampZoom = (value: number) => Math.min(4, Math.max(0.5, value))
type Point = { x: number; y: number }
type Swipe = { id: number; start: Point; axis?: 'horizontal' | 'vertical' }

export default function FlyerReader({ files, title, closeTo, quick = false, onSwipe }: {
  files: PublicFlyerFile[]; title: string; closeTo: string; quick?: boolean; onSwipe?: (direction: -1 | 1) => void
}) {
  const navigate = useNavigate()
  const reader = useRef<HTMLElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const fullButton = useRef<HTMLButtonElement>(null)
  const pointers = useRef(new Map<number, Point>())
  const swipe = useRef<Swipe>()
  const zoomValue = useRef(1)
  const anchor = useRef<{ x: number; y: number; fx: number; fy: number }>()
  const [index, setIndex] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [fit, setFit] = useState<'width' | 'height'>('width')
  const [bounds, setBounds] = useState({ width: 0, height: 0 })
  const [ratio, setRatio] = useState<{ key: string; value: number }>()
  const [attempt, setAttempt] = useState(0)
  const [ready, setReady] = useState('')
  const [failed, setFailed] = useState('')
  const [nativeFull, setNativeFull] = useState(false)
  const [expanded, setExpanded] = useState(false)

  let start = 0
  let file = files[0]
  for (const item of files) {
    file = item
    if (index < start + item.page_count) break
    start += item.page_count
  }
  const total = files.reduce((sum, item) => sum + item.page_count, 0)
  const page = index - start + 1
  const key = `${file.id}:${page}:${attempt}`
  const url = mediaUrl(file.id, 'original', true)
  const isPdf = file.mime_type === 'application/pdf'
  const pdf = usePdfDocument(isPdf ? url : null, attempt)
  const aspect = ratio?.key === key ? ratio.value : file.width / file.height
  const full = nativeFull || expanded
  const available = Math.max(1, bounds.width - (quick ? 0 : 24))
  const width = Math.max(1, Math.round((fit === 'height' ? Math.min(available, Math.max(1, bounds.height - 24) * aspect) : available) * zoom))
  const label = `Página ${index + 1} de ${total}`
  const error = failed === key || pdf?.error
  const markReady = useCallback(() => setReady(key), [key])
  const markError = useCallback(() => setFailed(key), [key])
  const markRatio = useCallback((value: number) => setRatio({ key, value }), [key])

  useEffect(() => {
    const element = viewport.current
    if (!element) return
    const observer = new ResizeObserver(() => setBounds({ width: element.clientWidth, height: element.clientHeight }))
    observer.observe(element)
    return () => observer.disconnect()
  }, [error])

  useEffect(() => {
    const change = () => setNativeFull(document.fullscreenElement === reader.current)
    document.addEventListener('fullscreenchange', change)
    return () => document.removeEventListener('fullscreenchange', change)
  }, [])

  const changePage = useCallback((movement: number) => {
    setIndex(previous => Math.min(total - 1, Math.max(0, previous + movement)))
    viewport.current?.scrollTo(0, 0)
    if (quick) reader.current?.closest('dialog')?.scrollTo(0, 0)
  }, [quick, total])

  const changeZoom = useCallback((value: number, point?: Point) => {
    const element = viewport.current
    const paper = box.current
    const next = clampZoom(value)
    if (next === zoomValue.current) return
    if (element && paper) {
      const rect = element.getBoundingClientRect()
      const picture = paper.getBoundingClientRect()
      const x = point?.x ?? rect.left + element.clientWidth / 2
      const y = point?.y ?? rect.top + element.clientHeight / 2
      anchor.current = { x, y, fx: (x - picture.left) / picture.width, fy: (y - picture.top) / picture.height }
    }
    zoomValue.current = next
    setZoom(next)
  }, [])

  useLayoutEffect(() => {
    if (!anchor.current || !viewport.current || !box.current) return
    const point = anchor.current
    const picture = box.current.getBoundingClientRect()
    viewport.current.scrollLeft += picture.left + point.fx * picture.width - point.x
    viewport.current.scrollTop += picture.top + point.fy * picture.height - point.y
    anchor.current = undefined
  }, [width, zoom])

  const leave = useCallback(() => { void navigate(closeTo) }, [navigate, closeTo])
  const exitFull = useCallback(() => {
    if (document.fullscreenElement === reader.current) void document.exitFullscreen().catch(() => undefined)
    setExpanded(false)
    fullButton.current?.focus()
  }, [])

  useEffect(() => {
    function keyDown(event: KeyboardEvent) {
      if (event.target instanceof HTMLElement) {
        if (event.target.closest('input, textarea, select, [contenteditable]')) return
        if (event.target.closest('dialog[open]') && !(quick && reader.current?.contains(event.target))) return
      }
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
      if (event.key === 'Tab' && expanded) {
        const items = reader.current?.querySelectorAll<HTMLElement>('a[href],button:enabled,[tabindex="0"]')
        if (items?.length && (event.shiftKey ? document.activeElement === items[0] : document.activeElement === items[items.length - 1])) {
          event.preventDefault()
          items[event.shiftKey ? items.length - 1 : 0].focus()
        }
        return
      }
      if (event.key === 'Escape') {
        if (quick && !full) return
        if (full) exitFull()
        else leave()
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        if (quick && onSwipe) return
        changePage(event.key === 'ArrowRight' ? 1 : -1)
      } else if (event.key === '+' || event.key === '=' || event.key === '-') {
        changeZoom(zoomValue.current * (event.key === '-' ? 1 / 1.25 : 1.25))
      } else return
      event.preventDefault()
    }
    document.addEventListener('keydown', keyDown)
    return () => document.removeEventListener('keydown', keyDown)
  }, [changePage, changeZoom, expanded, exitFull, full, leave, onSwipe, quick])

  async function fullscreen() {
    if (full) { exitFull(); return }
    try {
      if (!reader.current?.requestFullscreen) throw new Error()
      await reader.current.requestFullscreen()
    } catch {
      if (reader.current?.isConnected) setExpanded(true)
    }
  }

  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    if (event.pointerType === 'mouse' && event.target === event.currentTarget) return
    const point = { x: event.clientX, y: event.clientY }
    pointers.current.set(event.pointerId, point)
    if (pointers.current.size > 1) swipe.current = undefined
    else if (onSwipe && event.pointerType !== 'mouse' && zoomValue.current <= 1) {
      swipe.current = { id: event.pointerId, start: point }
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  function pointerMove(event: PointerEvent<HTMLDivElement>) {
    const before = pointers.current.get(event.pointerId)
    if (!before) return
    const after = { x: event.clientX, y: event.clientY }
    pointers.current.set(event.pointerId, after)
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1]
    if (other) {
      const previousDistance = Math.hypot(before.x - other.x, before.y - other.y)
      if (previousDistance > 0) {
        changeZoom(zoomValue.current * Math.hypot(after.x - other.x, after.y - other.y) / previousDistance,
          { x: (after.x + other.x) / 2, y: (after.y + other.y) / 2 })
      }
    } else {
      const gesture = swipe.current
      if (gesture?.id === event.pointerId) {
        const x = Math.abs(after.x - gesture.start.x)
        const y = Math.abs(after.y - gesture.start.y)
        if (!gesture.axis && Math.max(x, y) >= 12) gesture.axis = x > y * 1.35 ? 'horizontal' : 'vertical'
        if (gesture.axis !== 'vertical') return
      }
      const element = event.currentTarget
      const previousTop = element.scrollTop
      const movement = before.y - after.y
      element.scrollLeft -= after.x - before.x
      element.scrollTop += movement
      if (!full && event.pointerType === 'touch') {
        const unconsumed = movement - (element.scrollTop - previousTop)
        if (Math.abs(unconsumed) >= 1) {
          if (quick) element.closest('dialog')?.scrollBy(0, unconsumed)
          else window.scrollBy(0, unconsumed)
        }
      }
    }
  }
  function pointerEnd(event: PointerEvent<HTMLDivElement>) {
    pointers.current.delete(event.pointerId)
    const gesture = swipe.current
    if (gesture?.id !== event.pointerId) return
    swipe.current = undefined
    if (event.type !== 'pointerup' || gesture.axis !== 'horizontal') return
    const distance = event.clientX - gesture.start.x
    if (Math.abs(distance) >= 55) onSwipe?.(distance < 0 ? 1 : -1)
  }
  function adjust(mode: 'width' | 'height') {
    setFit(mode)
    changeZoom(1)
    anchor.current = undefined
    viewport.current?.scrollTo(0, 0)
  }

  const thumbnail = (!isPdf || page === 1) && (file.thumbnail_480 || file.thumbnail_960)
    ? mediaUrl(file.id, file.thumbnail_960 ? '960' : '480') : null

  return (
    <section ref={reader} className={`flyer-reader${expanded ? ' flyer-reader-expanded' : ''}`} aria-label={`Visualizador de ${title}`}>
      {quick ? total > 1 && (
        <nav className="flyer-quick-pagination" aria-label="Páginas do encarte">
          <button type="button" aria-label="Página anterior" onClick={() => changePage(-1)} disabled={index === 0}><ChevronLeft aria-hidden="true" size={22} /></button>
          <span role="status">{label}</span>
          <button type="button" aria-label="Próxima página" onClick={() => changePage(1)} disabled={index === total - 1}><ChevronRight aria-hidden="true" size={22} /></button>
        </nav>
      ) : <div className="flyer-toolbar contrast-surface">
        <Link to={closeTo} className="public-button">Fechar</Link>
        <button type="button" className="public-button" onClick={() => changePage(-1)} disabled={index === 0}>Anterior</button>
        <span role="status" className="flyer-page-count">{label}</span>
        <button type="button" className="public-button" onClick={() => changePage(1)} disabled={index === total - 1}>Próxima</button>
        <button type="button" className="public-button" aria-label="Diminuir zoom" onClick={() => changeZoom(zoom / 1.25)} disabled={zoom <= 0.5}>−</button>
        <button type="button" className="public-button" aria-label="Aumentar zoom" onClick={() => changeZoom(zoom * 1.25)} disabled={zoom >= 4}>+</button>
        <button type="button" className="public-button" aria-pressed={fit === 'width' && zoom === 1} onClick={() => adjust('width')}>Ajustar à largura</button>
        <button type="button" className="public-button" aria-pressed={fit === 'height' && zoom === 1} onClick={() => adjust('height')}>Ajustar à altura</button>
        <button ref={fullButton} type="button" className="public-button" aria-pressed={full} onClick={() => void fullscreen()}>{full ? 'Sair da tela cheia' : 'Tela cheia'}</button>
        <a className="public-button" href={url} target="_blank" rel="noopener noreferrer">
          {isPdf ? 'Abrir PDF original' : 'Abrir imagem original'}<span className="sr-only"> (abre em nova aba)</span>
        </a>
      </div>}
      {error ? (
        <div className="public-message m-3">
          <p role="alert">Não foi possível carregar esta página do encarte.</p>
          <button type="button" className="public-button public-button-primary" onClick={() => setAttempt(previous => previous + 1)}>Tentar novamente</button>
        </div>
      ) : (
        <>
          {ready !== key && <progress className={quick ? 'sr-only' : 'flyer-progress'} aria-label="Carregamento da página" max={100}
            value={pdf?.progress && pdf.progress < 100 ? pdf.progress : undefined} />}
          <div className={`flyer-viewport contrast-surface${quick ? ' flyer-viewport-quick' : ''}`} ref={viewport} tabIndex={0} role="region" aria-label="Área de leitura"
            onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerEnd}
            onPointerCancel={pointerEnd} onLostPointerCapture={pointerEnd}>
            <div key={key} ref={box} className="flyer-paper" style={{ width: bounds.width ? width : '100%', aspectRatio: aspect }}>
              {thumbnail && ready !== key && <img crossOrigin="anonymous" className="flyer-placeholder" src={thumbnail} alt="" draggable={false} />}
              {isPdf ? pdf?.pdf && <PdfPage pdf={pdf.pdf} page={page} width={width} label={label}
                onError={markError} onReady={markReady} onRatio={markRatio} /> : (
                <img crossOrigin="anonymous" src={url} alt={label} width={file.width} height={file.height} decoding="async" draggable={false}
                  className={`block h-auto w-full object-contain${ready !== key ? ' invisible' : ''}`}
                  onLoad={markReady} onError={markError} />
              )}
            </div>
          </div>
        </>
      )}
    </section>
  )
}
