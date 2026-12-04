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

async function uploadThumbs(client: AdminSupabase, file: PickedFile, thumbs: z.infer<typeof prepared>['targets'][number]['thumbs']) {
  for (const width of [480, 960] as const) {
    try {
      const image = await renderFlyerPage(file.blob, file.mime, 1, width)
      if (image) await send(client, thumbs[width], await canvasBlob(image, 'image/webp'), 'image/webp')
    } catch {
      // A thumbnail is optional; the server validates and keeps the original.
    }
  }
}

export async function uploadFlyer(client: AdminSupabase, flyer: Flyer, files: PickedFile[]) {
  const batch = await edge(client, 'flyer-upload', {
    action: 'prepare', flyerId: flyer.id, version: flyer.updated_at,
    files: files.map(file => ({ mime: file.mime, size: file.blob.size })),
  }, prepared)
  if (batch.targets.length !== files.length) throw new Error('Envio incompleto.')
  let index = 0
  async function uploadNext() {
    while (index < files.length) {
      const position = index++
      const file = files[position]
      const item = batch.targets[position]
      if (!item.original) throw new Error('O envio do original não foi autorizado.')
      await send(client, item.original, file.blob, file.mime)
      await uploadThumbs(client, file, item.thumbs)
    }
  }
  const results = await Promise.allSettled([uploadNext(), uploadNext()])
  if (results.some(result => result.status === 'rejected')) throw new Error('Envio incompleto. Os arquivos anteriores foram preservados.')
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
