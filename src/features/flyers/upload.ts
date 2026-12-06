import { z } from 'zod'
import type { AdminSupabase } from '../../lib/admin-supabase'
import { edge } from './flyer-data'
import type { Flyer, FlyerFile } from './flyer-data'
import { canvasBlob, readOriginal, renderFlyerPage } from './media'
import type { PickedFile } from './media'

const target = z.object({ path: z.string(), token: z.string() })
const prepared = z.object({
  batchId: z.uuid(),
  targets: z.array(z.object({ original: target.nullable(), thumbs: z.object({ 480: target, 960: target }) })),
})
const committed = z.object({ thumbnailFailures: z.number().nullable() })

async function send(client: AdminSupabase, upload: z.infer<typeof target>, blob: Blob, mime: string) {
  const { error } = await client.storage.from('flyers').uploadToSignedUrl(upload.path, upload.token, blob, {
    contentType: mime, upsert: false, cacheControl: '0',
  })
  if (error) throw new Error('Não foi possível enviar um dos arquivos.')
}

async function thumbnailBlob(canvas: HTMLCanvasElement, quality: number) {
  for (const compression of [quality, 0.82, 0.7]) {
    const blob = await canvasBlob(canvas, 'image/webp', compression)
    if (blob.size <= 1024 * 1024) return blob
  }
  throw new Error('Miniatura acima do limite de tamanho.')
}

async function uploadThumbs(client: AdminSupabase, file: PickedFile, thumbs: z.infer<typeof prepared>['targets'][number]['thumbs']) {
  const large = await renderFlyerPage(file.blob, file.mime, 1, 960).catch(() => null)
  if (!large) return
  const small = document.createElement('canvas')
  const ratio = Math.min(1, 480 / large.width)
  small.width = Math.max(1, Math.round(large.width * ratio))
  small.height = Math.max(1, Math.round(large.height * ratio))
  const context = small.getContext('2d')
  if (context) {
    context.imageSmoothingQuality = 'high'
    context.drawImage(large, 0, 0, small.width, small.height)
  }
  // Thumbnail failures must not reject a valid original.
  await Promise.allSettled([
    thumbnailBlob(large, 0.95).then(blob => send(client, thumbs[960], blob, 'image/webp')),
    context && thumbnailBlob(small, 0.91).then(blob => send(client, thumbs[480], blob, 'image/webp')),
  ])
}

export type UploadProgress = { phase: 'sending' | 'verifying'; completed: number; total: number }

export async function uploadFlyer(client: AdminSupabase, flyer: Flyer, files: PickedFile[], progress?: (state: UploadProgress) => void) {
  const batch = await edge(client, 'flyer-upload', {
    action: 'prepare', flyerId: flyer.id, version: flyer.updated_at,
    files: files.map(file => ({ mime: file.mime, size: file.blob.size })),
  }, prepared)
  if (batch.targets.length !== files.length) throw new Error('Envio incompleto.')
  let index = 0
  let completed = 0
  progress?.({ phase: 'sending', completed, total: files.length })
  async function uploadNext() {
    while (index < files.length) {
      const position = index++
      const file = files[position]
      const item = batch.targets[position]
      if (!item.original) throw new Error('O envio do original não foi autorizado.')
      const [original] = await Promise.allSettled([send(client, item.original, file.blob, file.mime), uploadThumbs(client, file, item.thumbs)])
      if (original.status === 'rejected') throw original.reason
      completed++
      progress?.({ phase: 'sending', completed, total: files.length })
    }
  }
  const results = await Promise.allSettled([uploadNext(), uploadNext()])
  if (results.some(result => result.status === 'rejected')) throw new Error('Envio incompleto. Os arquivos anteriores foram preservados.')
  progress?.({ phase: 'verifying', completed, total: files.length })
  return edge(client, 'flyer-upload', { action: 'commit', batchId: batch.batchId }, committed)
}

export async function regenerateThumbs(client: AdminSupabase, flyer: Flyer, file: FlyerFile) {
  const batch = await edge(client, 'flyer-upload', {
    action: 'prepare', flyerId: flyer.id, version: flyer.updated_at, originalFileId: file.id,
  }, prepared)
  const original = await readOriginal(client, file.storage_path)
  await uploadThumbs(client, {
    id: file.id, name: '', mime: file.mime_type, blob: original, pages: file.page_count,
  }, batch.targets[0].thumbs)
  return edge(client, 'flyer-upload', { action: 'commit', batchId: batch.batchId }, committed)
}
