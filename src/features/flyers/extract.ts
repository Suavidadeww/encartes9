import { z } from 'zod'
import { parseFlyerValidity, saoPauloDay, validityInRange } from '../../../supabase/functions/_shared/validity'
import type { AdminSupabase } from '../../lib/admin-supabase'
import { edge } from './flyer-data'
import type { Suggestion } from './flyer-data'
import { canvasBlob, imagePayload, readFlyerPdfText, renderFlyerPage } from './media'
import type { PickedFile } from './media'

const response = z.object({ title: z.string().trim().min(4).max(52).nullish(), validity: z.object({
  valid_from: z.iso.date().nullable(), valid_until: z.iso.date().nullable(),
  confidence: z.number().min(0).max(1), evidence: z.string(),
}).nullable() })

function titleFromCover(text: string) {
  const lines = text.split(/\r?\n/).map(line => line.trim().replace(/\s+/g, ' '))
    .filter(line => line.length >= 6 && line.length <= 100)
    .slice(0, 10)
    .filter(line => {
      const letters = line.match(/\p{L}/gu)?.length ?? 0
      return letters >= line.length * 0.7 && /^\p{L}[\p{L}\p{N} ’'&-]*$/u.test(line) &&
        !/\b(?:valid[oa]s?|validade|estoque|whatsapp|cpf|cnpj|consulte|periodo|lojas|cartao|precos)\b|R\$|\d{1,2}\/\d{1,2}/i
          .test(line.normalize('NFD').replace(/\p{M}/gu, ''))
    })
  return lines.find(line => /\b(?:encarte|ofertas|feira|natal|festival|semana|hortifr[uú]ti)\b|promoç(?:ão|ões)/i.test(line)) ?? ''
}

export function titleFromFilename(filename: string) {
  const title = filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ')
    .replace(/\b(?:p[áa]g(?:ina)?\.?\s*\d+)\b/gi, '').replace(/\s*\(\d+\)\s*$/, '').replace(/\s+/g, ' ').trim()
  if (!title || /^(?:encarte|imagem|foto|scan|documento|img|dsc|flyer|file|pag|pdf)?\s*(?:[\d(). ]+)?$/i.test(title)) return ''
  if (/\bflv\b/i.test(title)) return 'Feira de hortifruti'
  if (/\bsemanal\b/i.test(title) && !/\b(?:ofertas|encarte)\b/i.test(title)) return 'Ofertas da semana'
  return (title[0].toLocaleUpperCase('pt-BR') + title.slice(1)).slice(0, 160)
}

async function pageSection(canvas: HTMLCanvasElement, start: number, end: number) {
  const top = Math.floor(canvas.height * start)
  const height = Math.ceil(canvas.height * end) - top
  const section = document.createElement('canvas')
  section.width = canvas.width
  section.height = height
  const context = section.getContext('2d')
  if (!context) return canvasBlob(canvas, 'image/jpeg', 0.78)
  context.drawImage(canvas, 0, top, canvas.width, height, 0, 0, canvas.width, height)
  return canvasBlob(section, 'image/jpeg', 0.87)
}

export async function extractFlyer(client: AdminSupabase, files: PickedFile[], maxDays: number, signal: AbortSignal) {
  const first = files[0]
  if (!first) return { title: '', validity: undefined, text: '' }
  const pdfPages = [...new Set([1, first.pages, Math.min(2, first.pages)])]
  const sources = first.mime === 'application/pdf'
    ? pdfPages.map(page => ({ file: first, page }))
    : [...new Set([first, files.at(-1), files[1]])].flatMap(file => file ? [{ file, page: 1 }] : [])
  const today = saoPauloDay()
  const texts = first.mime === 'application/pdf' ? await readFlyerPdfText(first.blob, pdfPages).catch(() => []) : []
  let title = titleFromCover(texts[0] ?? '')
  let validity: Suggestion | undefined
  const collectValidity = (text: string) => {
    const value = parseFlyerValidity(text, today, maxDays, true)
    if (value && (!validity || value.confidence > validity.value.confidence)) validity = { source: 'ocr', value }
  }
  texts.forEach(collectValidity)
  const hasReliablePdfText = Boolean(title && validity && validity.value.confidence >= 0.8)

  const images: Blob[] = []
  try {
    if (!hasReliablePdfText) {
      signal.throwIfAborted()
      const [{ createWorker, OEM }, { default: workerPath }, { default: corePath }] = await Promise.all([
        import('tesseract.js'),
        import('tesseract.js/dist/worker.min.js?url'),
        import('tesseract.js-core/tesseract-core-lstm.wasm.js?url'),
      ])
      signal.throwIfAborted()
      const worker = await createWorker('por', OEM.LSTM_ONLY, {
        workerPath, corePath, workerBlobURL: false, langPath: '/ocr', cacheMethod: 'none',
      })
      try {
        for (const [index, { file, page }] of sources.entries()) {
          signal.throwIfAborted()
          if (index > 0 && validity && validity.value.confidence >= 0.8) break
          const canvas = await renderFlyerPage(file.blob, file.mime, page, 1800)
          if (!canvas) continue
          const blob = await canvasBlob(canvas, 'image/jpeg', 0.78)
          if (images.length < 2) images.push(blob.size <= 1_200_000 ? blob : await canvasBlob(canvas, 'image/jpeg', 0.45))
          if (canvas.height >= 800) {
            if (index === 0 && !title) {
              const { data } = await worker.recognize(await pageSection(canvas, 0, 0.24))
              texts.push(data.text)
              title = titleFromCover(data.text)
              collectValidity(data.text)
            }
            if (!validity || validity.value.confidence < 0.8) {
              signal.throwIfAborted()
              const { data } = await worker.recognize(await pageSection(canvas, 0.74, 1))
              texts.push(data.text)
              collectValidity(data.text)
            }
            if (title && validity && validity.value.confidence >= 0.8) continue
          }
          signal.throwIfAborted()
          const { data } = await worker.recognize(blob)
          texts.push(data.text)
          if (index === 0 && !title) title = titleFromCover(data.text)
          collectValidity(data.text)
        }
      } finally { await worker.terminate() }
    }
  } catch {
    // Keep any results already found and let staff fill the remaining fields.
  }

  if (!signal.aborted) {
    try {
      if (!images.length) {
        const cover = await renderFlyerPage(first.blob, first.mime, 1, 1400)
        if (cover) images.push(await canvasBlob(cover, 'image/jpeg', 0.55))
      }
      if (images.length && !signal.aborted) {
        const selected = validity ? images.slice(0, 1) : images
        const result = await edge(client, 'extract-validity', {
          images: await Promise.all(selected.map(imagePayload)), needsValidity: !validity,
        }, response)
        if (result.title) title = result.title
        if (!validity && result.validity && validityInRange(result.validity, today, maxDays)) validity = { source: 'ai', value: result.validity }
      }
    } catch {
      // Local suggestions and manual review remain available when the provider is unavailable.
    }
  }
  return { title, validity, text: texts.join('\n') }
}
