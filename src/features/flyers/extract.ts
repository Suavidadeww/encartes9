import { z } from 'zod'
import { parseFlyerValidity, saoPauloDay } from '../../../supabase/functions/_shared/validity'
import type { AdminSupabase } from '../../lib/admin-supabase'
import { edge } from './flyer-data'
import type { Suggestion } from './flyer-data'
import { canvasBlob, imagePayload, renderFlyerPage } from './media'
import type { PickedFile } from './media'

const response = z.object({ validity: z.object({
  valid_from: z.iso.date().nullable(), valid_until: z.iso.date().nullable(),
  confidence: z.number().min(0).max(1), evidence: z.string(),
}).nullable() })

export async function extractValidity(client: AdminSupabase, files: PickedFile[], maxDays: number): Promise<Suggestion | null> {
  const images: Blob[] = []
  const first = files[0]
  for (const [item, page] of [[first, 1], [first?.pages > 1 ? first : files[1], first?.pages > 1 ? 2 : 1]] as const) {
    if (!item) continue
    const canvas = await renderFlyerPage(item.blob, item.mime, page, 1600)
    if (!canvas) continue
    const blob = await canvasBlob(canvas, 'image/jpeg', 0.78)
    images.push(blob.size <= 1_200_000 ? blob : await canvasBlob(canvas, 'image/jpeg', 0.45))
  }
  if (!images.length) return null
  try {
    const result = await edge(client, 'extract-validity', { images: await Promise.all(images.map(imagePayload)) }, response)
    if (result.validity?.valid_until) return { source: 'ai', value: result.validity }
  } catch {
    // Provider failures and quota limits fall through to local recognition.
  }
  try {
    const [{ createWorker, OEM }, { default: workerPath }, { default: corePath }] = await Promise.all([
      import('tesseract.js'),
      import('tesseract.js/dist/worker.min.js?url'),
      import('tesseract.js-core/tesseract-core-lstm.wasm.js?url'),
    ])
    const worker = await createWorker('por', OEM.LSTM_ONLY, {
      workerPath, corePath, workerBlobURL: false, langPath: '/ocr', cacheMethod: 'none',
    })
    try {
      for (const image of images) {
        const { data } = await worker.recognize(image)
        const parsed = parseFlyerValidity(data.text, saoPauloDay(), maxDays)
        if (parsed) return { source: 'ocr', value: parsed }
      }
    } finally { await worker.terminate() }
  } catch {
    // Manual dates remain available if local recognition fails.
  }
  return null
}
