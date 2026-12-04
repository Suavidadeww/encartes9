import { z } from 'npm:zod@4.6.7'
import { serviceClient } from '../_shared/http.ts'
import { flyerMimeTypes } from '../_shared/file-signature.ts'
import { publicMediaHandler } from './serve.ts'

const assetSchema = z.object({ storage_path: z.string().min(1), mime_type: z.enum(flyerMimeTypes), valid_until: z.string() })

Deno.serve(publicMediaHandler(async (file, variant) => {
  const service = serviceClient()
  const path = await service.rpc('resolve_flyer_media_lease', { target_file: file, asset_variant: variant }).maybeSingle()
  if (path.error) throw path.error
  const asset = assetSchema.safeParse(path.data)
  if (!asset.success) return null
  const signed = await service.storage.from('flyers').createSignedUrl(asset.data.storage_path, 60)
  if (signed.error) throw signed.error
  const url = signed.data?.signedUrl
  if (!url) return null
  return { url, mime: asset.data.mime_type, validUntil: asset.data.valid_until }
}))
