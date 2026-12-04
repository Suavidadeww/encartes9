import { loadPdfBrowser } from '../../lib/pdf-browser'
import type { AdminSupabase } from '../../lib/admin-supabase'
import { detectFlyerMime } from '../../../supabase/functions/_shared/file-signature'
import type { FlyerMime } from '../../../supabase/functions/_shared/file-signature'
import type { FlyerLimits } from './flyer-data'

export type PickedFile = { id: string; name: string; mime: FlyerMime; blob: Blob; pages: number }
const mb = 1024 ** 2

async function openPdf(original: Blob) {
  const pdf = await loadPdfBrowser()
  const loading = pdf.getDocument({ data: new Uint8Array(await original.arrayBuffer()), useWasm: false })
  try {
    return { document: await loading.promise, loading }
  } catch (error) {
    await loading.destroy()
    throw error
  }
}

export async function readFlyerPdfText(original: Blob, pages: number[]) {
  const { document, loading } = await openPdf(original)
  try {
    return await Promise.all(pages.map(async page => {
      const entry = await document.getPage(page)
      const { items } = await entry.getTextContent()
      return items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('')
    }))
  } finally { await loading.destroy() }
}

export async function selectFiles(files: File[], limits: FlyerLimits): Promise<PickedFile[]> {
  if (!files.length || files.length > limits.max_pages) throw new Error(`Selecione até ${limits.max_pages} páginas.`)
  const picks: PickedFile[] = []
  for (const file of files) {
    const mime = detectFlyerMime(new Uint8Array(await file.slice(0, 16).arrayBuffer()))
    if (!mime || (file.type && mime !== file.type)) throw new Error(`Tipo de arquivo inválido em ${file.name}.`)
    if (file.size > (mime === 'application/pdf' ? limits.pdf_mb : limits.image_mb) * mb) {
      throw new Error(`${file.name} ultrapassa o limite de tamanho.`)
    }
    let pages = 1
    if (mime === 'application/pdf') {
      if (files.length !== 1) throw new Error('Selecione um único PDF ou várias imagens.')
      const { document, loading } = await openPdf(file)
      try { pages = document.numPages } finally { await loading.destroy() }
    } else {
      const image = await createImageBitmap(file)
      try { if (image.width * image.height > 60_000_000) throw new Error('Dimensões da imagem muito grandes.') }
      finally { image.close() }
    }
    if (pages > limits.max_pages) throw new Error(`O PDF ultrapassa ${limits.max_pages} páginas.`)
    picks.push({ id: crypto.randomUUID(), name: file.name, mime, blob: file, pages })
  }
  return picks
}

function makeCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

export function canvasBlob(canvas: HTMLCanvasElement, mime: string, quality = 0.86) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(
    blob => blob && blob.type === mime ? resolve(blob) : reject(new Error('Não foi possível gerar a imagem.')), mime, quality,
  ))
}

export async function renderFlyerPage(original: Blob, mime: FlyerMime, page: number, maxWidth: number) {
  if (mime === 'application/pdf') {
    const { document: pdf, loading } = await openPdf(original)
    try {
      if (page > pdf.numPages) return null
      const entry = await pdf.getPage(page)
      const base = entry.getViewport({ scale: 1 })
      const scale = Math.min(maxWidth / base.width, 2400 / base.height)
      const viewport = entry.getViewport({ scale })
      const canvas = makeCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
      await entry.render({ canvas, viewport }).promise
      return canvas
    } finally { await loading.destroy() }
  }
  if (page > 1) return null
  const image = await createImageBitmap(original)
  try {
    const scale = Math.min(1, maxWidth / image.width, 2400 / image.height)
    const canvas = makeCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Prévia indisponível.')
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas
  } finally { image.close() }
}

export function imagePayload(blob: Blob) {
  return new Promise<{ mime: string; data: string }>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = reject
    reader.onload = () => resolve({ mime: blob.type, data: String(reader.result).split(',')[1] ?? '' })
    reader.readAsDataURL(blob)
  })
}

export async function readOriginal(client: AdminSupabase, path: string) {
  const { data, error } = await client.storage.from('flyers').download(path)
  if (error || !data) throw new Error('Não foi possível abrir o arquivo do encarte.')
  return data
}
