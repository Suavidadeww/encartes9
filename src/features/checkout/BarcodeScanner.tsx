import { useCallback, useEffect, useRef, useState } from 'react'
import { Barcode, Camera, Search, X } from 'lucide-react'
import { CatalogDialog } from '../catalog/CatalogDialog'
import { isBarcode, lookupProduct } from './checkout-data'
import type { ProductMatch } from './checkout-data'

export type ScanResult = { code: string; product: ProductMatch | null; message: string }

export function BarcodeScanner({ onClose, onResult }: {
  onClose: () => void
  onResult: (result: ScanResult) => void
}) {
  const [camera, setCamera] = useState(true)
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [opening, setOpening] = useState(true)
  const [looking, setLooking] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  const request = useRef<AbortController>()
  const active = useRef(true)

  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
      request.current?.abort()
    }
  }, [])

  const search = useCallback(async (rawCode: string) => {
    const value = rawCode.trim()
    if (!isBarcode(value)) {
      setError('Digite um código de 8, 12, 13 ou 14 dígitos.')
      return
    }
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setLooking(true)
    setCamera(false)
    setError('')
    const timeout = window.setTimeout(() => controller.abort(), 8000)
    try {
      const product = await lookupProduct(value, controller.signal)
      if (active.current) onResult({
        code: value, product, message: product ? 'Produto identificado pelo código.' : 'Código lido. Preencha o nome do produto para continuar.',
      })
    } catch {
      if (active.current) {
        onResult({ code: value, product: null, message: 'A consulta está indisponível. Digite o nome para continuar.' })
      }
    } finally {
      window.clearTimeout(timeout)
      request.current = undefined
      if (active.current) setLooking(false)
    }
  }, [onResult])

  useEffect(() => {
    if (!camera || !video.current) return
    const preview = video.current
    let stopped = false
    let stream: MediaStream | undefined
    let stopReader: (() => void) | undefined

    async function start() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('camera unavailable')
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' } } })
        if (stopped) {
          stream.getTracks().forEach(track => track.stop())
          return
        }
        const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
          import('@zxing/browser'), import('@zxing/library'),
        ])
        if (stopped) return
        const reader = new BrowserMultiFormatReader(new Map([
          [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_8, BarcodeFormat.EAN_13, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E]],
        ]))
        const controls = await reader.decodeFromStream(stream, preview, (result, _, current) => {
          if (stopped || !result || !isBarcode(result.getText())) return
          current.stop()
          void search(result.getText())
        })
        if (stopped) controls.stop()
        else {
          stopReader = () => controls.stop()
          setOpening(false)
        }
      } catch {
        stream?.getTracks().forEach(track => track.stop())
        if (!stopped) {
          setOpening(false)
          setCamera(false)
          setError('Não foi possível abrir a câmera. Digite o código ou volte para adicionar o produto pelo nome.')
        }
      }
    }

    const timer = window.setTimeout(() => void start(), 0)
    return () => {
      window.clearTimeout(timer)
      stopped = true
      stopReader?.()
      stream?.getTracks().forEach(track => track.stop())
    }
  }, [camera, search])

  return (
    <CatalogDialog title="Ler código de barras" onClose={onClose}>
      {camera && <div className="checkout-camera">
        <video ref={video} muted playsInline aria-label="Prévia da câmera" />
        <div aria-hidden="true" className="checkout-camera-guide"><Barcode size={32} /></div>
      </div>}
      {camera && <p className="checkout-copy" role="status">
        {opening ? 'Aguardando acesso à câmera…' : 'Posicione o código de barras dentro da marcação.'}
      </p>}
      {error && <p role="alert" className="checkout-error">{error}</p>}
      {looking && <p role="status" className="checkout-copy">Consultando o produto…</p>}
      <form className="checkout-code-form" onSubmit={event => { event.preventDefault(); void search(code) }}>
        <label className="checkout-field">Código de barras
          <input className="checkout-input" inputMode="numeric" autoComplete="off" maxLength={14}
            placeholder="Digite os números do código" value={code} onChange={event => setCode(event.target.value)} />
        </label>
        <button className="checkout-button checkout-primary" type="submit" disabled={looking || !code.trim()}>
          <Search size={17} aria-hidden="true" /> Buscar
        </button>
      </form>
      <p className="checkout-copy">Dados de produtos por{' '}
        <a href="https://world.openfoodfacts.org/" target="_blank" rel="noreferrer" className="underline underline-offset-4">Open Food Facts</a>.
      </p>
      <div className="checkout-dialog-actions">
        {!camera && !looking && <button type="button" className="checkout-button checkout-secondary" onClick={() => {
          setOpening(true)
          setError('')
          setCamera(true)
        }}><Camera size={18} aria-hidden="true" /> Tentar câmera</button>}
        <button type="button" className="checkout-button checkout-secondary" onClick={onClose}><X size={18} aria-hidden="true" /> Fechar</button>
      </div>
    </CatalogDialog>
  )
}
