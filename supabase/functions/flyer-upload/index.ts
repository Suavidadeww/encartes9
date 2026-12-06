import { z } from 'npm:zod@4.6.7'
import { PDFDocument } from 'npm:pdf-lib@1.17.1'
import { imageSize } from 'npm:image-size@2.3.0'
import { detectFlyerMime, extensions, flyerMimeTypes } from '../_shared/file-signature.ts'
import { endpoint, readJson, RequestError, requireAdmin } from '../_shared/http.ts'

const bucketName = 'flyers'
const mb = 1024 ** 2
const sizeInput = z.object({ mime: z.enum(flyerMimeTypes), size: z.number().int().positive().max(50 * mb) })
const prepare = z.object({
  action: z.literal('prepare'),
  flyerId: z.uuid(),
  version: z.string().min(16).max(50),
  originalFileId: z.uuid().optional(),
  files: z.array(sizeInput).min(1).max(100).optional(),
})
const requestSchema = z.discriminatedUnion('action', [
  prepare, z.object({ action: z.literal('commit'), batchId: z.uuid() }),
])
const asset = z.object({
  id: z.uuid(), original: z.string().nullable(), mime: z.enum(flyerMimeTypes), size: z.number(),
  thumbs: z.object({ 480: z.string(), 960: z.string() }),
})
const manifestSchema = z.array(asset).min(1).max(100)
const limitSchema = z.object({ image_mb: z.number(), pdf_mb: z.number(), max_pages: z.number() })
type Bucket = ReturnType<Awaited<ReturnType<typeof requireAdmin>>['service']['storage']['from']>

async function signedTarget(bucket: Bucket, path: string) {
  const { data, error } = await bucket.createSignedUploadUrl(path, { upsert: false })
  if (error || !data) throw new RequestError(503, 'Não foi possível preparar o upload.')
  return { path, token: data.token }
}

async function validThumbs(bucket: Bucket, keys: z.infer<typeof asset>['thumbs']) {
  const valid: Record<string, string> = {}
  for (const [width, path] of Object.entries(keys)) {
    const { data: info, error } = await bucket.info(path)
    if (error || !info || (info.size ?? 0) > mb || info.contentType !== 'image/webp') continue
    const { data } = await bucket.download(path)
    if (!data) continue
    try {
      const bytes = new Uint8Array(await data.arrayBuffer())
      if (detectFlyerMime(bytes) !== 'image/webp') continue
      const dimensions = imageSize(bytes)
      if (dimensions.width > Number(width) || dimensions.height > 2400) continue
      valid[width] = path
    } catch {
      // A derivative failure must not reject a valid original.
    }
  }
  return valid
}

async function verifyStoredOriginal(bucket: Bucket, file: z.infer<typeof asset>) {
  if (!file.original) throw new RequestError(422, 'Arquivo original ausente.')
  const original = file.original
  const { data: info, error: infoError } = await bucket.info(original)
  if (infoError || info?.size !== file.size || info.contentType !== file.mime) {
    throw new RequestError(422, 'O arquivo enviado tem tamanho ou tipo diferente do esperado.')
  }
  const { data, error } = await bucket.download(original)
  if (error || !data) throw new RequestError(422, 'Não foi possível ler o arquivo enviado.')
  const bytes = new Uint8Array(await data.arrayBuffer())
  if (bytes.byteLength !== file.size || detectFlyerMime(bytes) !== file.mime) {
    throw new RequestError(422, 'O conteúdo não corresponde ao tipo informado.')
  }

  try {
    if (file.mime === 'application/pdf') {
      const document = await PDFDocument.load(bytes, { updateMetadata: false })
      const first = document.getPage(0)
      const { width, height } = first.getSize()
      const swap = Math.abs(first.getRotation().angle % 180) === 90
      return { width: Math.ceil(swap ? height : width), height: Math.ceil(swap ? width : height), page_count: document.getPageCount() }
    }
    const { width, height, orientation } = imageSize(bytes)
    if (width * height > 60_000_000) throw new Error('dimensions')
    return { width: orientation && orientation >= 5 ? height : width, height: orientation && orientation >= 5 ? width : height, page_count: 1 }
  } catch {
    throw new RequestError(422, 'Arquivo corrompido, protegido ou com dimensões não suportadas.')
  }
}

Deno.serve(endpoint(async request => {
  const { actor, scoped, service } = await requireAdmin(request)
  const parsed = requestSchema.safeParse(await readJson(request))
  if (!parsed.success) throw new RequestError(400, 'Dados de upload inválidos.')
  const input = parsed.data
  const { data: settings } = await scoped.rpc('flyer_limits')
  const limits = limitSchema.parse(settings)
  const bucket = service.storage.from(bucketName)

  if (input.action === 'prepare') {
    const { data: record, error } = await scoped.from('flyers')
      .select('id,city_id,supermarket_id,updated_at,deleted_at,purge_token').eq('id', input.flyerId).maybeSingle()
    if (error || !record || record.deleted_at || record.purge_token || record.updated_at !== input.version) {
      throw new RequestError(409, 'Reabra o encarte antes de enviar arquivos.')
    }

    let files = input.files
    const originalId = input.originalFileId
    if (originalId) {
      const { data, error: fileError } = await scoped.from('flyer_files')
        .select('mime_type,size_bytes').eq('id', originalId).eq('flyer_id', record.id).maybeSingle()
      if (fileError || !data) throw new RequestError(404, 'Original não encontrado.')
      files = [sizeInput.parse({ mime: data.mime_type, size: data.size_bytes })]
    }
    if (!files?.length || files.length > limits.max_pages || files.some(file =>
      file.size > (file.mime === 'application/pdf' ? limits.pdf_mb : limits.image_mb) * mb) ||
      (files.some(file => file.mime === 'application/pdf') && files.length !== 1)) {
      throw new RequestError(422, 'Envie um PDF ou um conjunto de imagens dentro dos limites.')
    }

    const prefix = `flyers/${record.city_id}/${record.supermarket_id ?? 'direto'}/${record.id}`
    const manifest = files.map(file => {
      const id = crypto.randomUUID()
      const stem = `${prefix}/${id}`
      return {
        ...file, id,
        original: originalId ? null : `${stem}.${extensions[file.mime]}`,
        thumbs: { 480: `${stem}-480.webp`, 960: `${stem}-960.webp` },
      }
    })
    const { data: batch, error: batchError } = await service.from('flyer_upload_batches').insert({
      flyer_id: record.id, actor_id: actor, expected_version: record.updated_at,
      manifest, thumbnail_file_id: originalId ?? null,
    }).select('id').single()
    if (batchError) throw new RequestError(503, 'Não foi possível iniciar o upload.')
    const targets = []
    for (const item of manifest) {
      targets.push({
        original: item.original ? await signedTarget(bucket, item.original) : null,
        thumbs: {
          480: await signedTarget(bucket, item.thumbs[480]),
          960: await signedTarget(bucket, item.thumbs[960]),
        },
      })
    }
    return { batchId: batch.id, targets }
  }

  const { data: batch, error } = await service.from('flyer_upload_batches')
    .select('manifest,created_at,committed_at').eq('id', input.batchId).eq('actor_id', actor).maybeSingle()
  if (error || !batch || Date.now() - Date.parse(batch.created_at) > 7_200_000) {
    throw new RequestError(409, 'Envio expirado. Selecione os arquivos novamente.')
  }
  if (batch.committed_at) return { thumbnailFailures: null }

  const stored = []
  let pages = 0
  let thumbnailFailures = 0
  for (const item of manifestSchema.parse(batch.manifest)) {
    const dimensions = item.original ? await verifyStoredOriginal(bucket, item) : null
    if (dimensions) {
      pages += dimensions.page_count
      if (pages > limits.max_pages) throw new RequestError(422, 'O encarte ultrapassou o limite de páginas.')
      if (dimensions.width <= 0 || dimensions.height <= 0 ||
        dimensions.width > 60000 || dimensions.height > 60000) throw new RequestError(422, 'Dimensões do encarte inválidas.')
    }
    const thumb_paths = await validThumbs(bucket, item.thumbs)
    if (Object.keys(thumb_paths).length < 2) thumbnailFailures++
    stored.push({
      id: item.id, storage_path: item.original, mime_type: item.mime, size_bytes: item.size,
      ...dimensions, thumb_paths,
    })
  }

  const result = await service.rpc('commit_flyer_upload', { batch_id: input.batchId, actor, files: stored })
  if (result.error || !result.data) throw new RequestError(409, 'O encarte mudou durante o envio. Seus arquivos anteriores foram preservados.')
  return { thumbnailFailures }
}))
