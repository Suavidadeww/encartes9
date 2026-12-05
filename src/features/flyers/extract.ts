import { z } from 'zod'
import { parseFlyerValidity, saoPauloDay, validityInRange } from '../../../supabase/functions/_shared/validity'
import type { AdminSupabase } from '../../lib/admin-supabase'
import { edge } from './flyer-data'
import type { Suggestion } from './flyer-data'
import { canvasBlob, imagePayload, readFlyerPdfText, renderFlyerPage } from './media'
import type { PickedFile } from './media'

const response = z.object({ title: z.string().trim().min(4).max(52).nullish(),
  market: z.string().max(100).optional(), city: z.string().max(100).optional(), validity: z.object({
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
  if (!first) return { title: '', validity: undefined, text: '', market: undefined, city: undefined }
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

  const stopLocal = new AbortController()
  const localSignal = AbortSignal.any([signal, stopLocal.signal])
  async function fromVision() {
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(11000)])
    try {
      const cover = await renderFlyerPage(first.blob, first.mime, 1, 1400)
      if (!cover || requestSignal.aborted) return undefined
      const image = await canvasBlob(cover, 'image/jpeg', 0.68)
      return await edge(client, 'extract-validity', {
        images: [await imagePayload(image)], needsValidity: !hasReliablePdfText,
      }, response, requestSignal)
    } catch { return undefined }
  }

  async function fromLocal() {
    try {
      if (!hasReliablePdfText) {
        localSignal.throwIfAborted()
        const [{ createWorker, OEM }, { default: workerPath }, { default: corePath }] = await Promise.all([
          import('tesseract.js'),
          import('tesseract.js/dist/worker.min.js?url'),
          import('tesseract.js-core/tesseract-core-lstm.wasm.js?url'),
        ])
        localSignal.throwIfAborted()
        const worker = await createWorker('por', OEM.LSTM_ONLY, {
          workerPath, corePath, workerBlobURL: false, langPath: '/ocr', cacheMethod: 'none',
        })
        try {
          for (const [index, { file, page }] of sources.entries()) {
            localSignal.throwIfAborted()
            if (index > 0 && validity && validity.value.confidence >= 0.8) break
            const canvas = await renderFlyerPage(file.blob, file.mime, page, 1800)
            if (!canvas) continue
            if (canvas.height >= 800) {
              if (index === 0 && !title) {
                const { data } = await worker.recognize(await pageSection(canvas, 0, 0.24))
                texts.push(data.text)
                title = titleFromCover(data.text)
                collectValidity(data.text)
              }
              if (!validity || validity.value.confidence < 0.8) {
                localSignal.throwIfAborted()
                const { data } = await worker.recognize(await pageSection(canvas, 0.74, 1))
                texts.push(data.text)
                collectValidity(data.text)
              }
              if (title && validity && validity.value.confidence >= 0.8) continue
            }
            localSignal.throwIfAborted()
            const { data } = await worker.recognize(await canvasBlob(canvas, 'image/jpeg', 0.78))
            texts.push(data.text)
            if (index === 0 && !title) title = titleFromCover(data.text)
            collectValidity(data.text)
          }
        } finally { await worker.terminate() }
      }
    } catch {
      // Keep any results already found and let staff fill the remaining fields.
    }
  }

  const vision = fromVision()
  const local = fromLocal()
  const ai = await vision
  const aiValidity = ai?.validity && validityInRange(ai.validity, today, maxDays) ? ai.validity : undefined
  if (ai?.title && ai.market && aiValidity && aiValidity.confidence >= 0.85 && aiValidity.valid_from) {
    stopLocal.abort()
    return { title: ai.title, validity: validity ?? { source: 'ai' as const, value: aiValidity }, text: texts.join('\n'),
      market: ai.market, city: ai.city }
  }
  await local
  return {
    title: ai?.title || title,
    validity: validity ?? (aiValidity ? { source: 'ai' as const, value: aiValidity } : undefined),
    text: texts.join('\n'),
    market: ai?.market,
    city: ai?.city,
  }
}
