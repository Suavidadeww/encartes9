import { timingSafeEqual } from 'node:crypto'
import { z } from 'npm:zod@4.6.7'
import { endpoint, readJson, RequestError, serviceClient } from '../_shared/http.ts'

const bodySchema = z.object({
  mode: z.enum(['expired', 'orphans']).default('expired'),
  dryRun: z.boolean().default(false),
  expiredOnly: z.boolean().default(false),
})
const batchSchema = z.array(z.object({ id: z.uuid(), token: z.uuid().nullable(), paths: z.array(z.string()) }))
const encoder = new TextEncoder()

Deno.serve(endpoint(async request => {
  const expected = Deno.env.get('ENCARTE_PURGE_SECRET') ?? ''
  const actual = request.headers.get('x-encarte-job-secret') ?? ''
  if (expected.length < 32 || !actual || encoder.encode(actual).byteLength !== encoder.encode(expected).byteLength ||
    !timingSafeEqual(encoder.encode(expected), encoder.encode(actual))) throw new RequestError(401, 'Acesso restrito.')
  const input = bodySchema.safeParse(await readJson(request))
  if (!input.success) throw new RequestError(400, 'Rotina inválida.')

  const service = serviceClient()
  const { data: settings, error: settingsError } = await service.from('site_settings')
    .select('value').eq('setting_key', 'purge_dry_run').maybeSingle()
  if (settingsError) throw new RequestError(503, 'Configuração de purga indisponível.')
  const dryRun = input.data.dryRun || settings?.value === true
  const bucket = service.storage.from('flyers')

  if (input.data.mode === 'orphans') {
    if (dryRun) {
      const { data, error } = await service.rpc('flyer_orphans')
      if (error) throw new RequestError(503, 'Não foi possível localizar arquivos órfãos.')
      return { dryRun, candidates: (data ?? []).length }
    }
    let removed = 0
    for (let page = 0; page < 5; page++) {
      const { data, error } = await service.rpc('flyer_orphans')
      if (error) throw new RequestError(503, 'Não foi possível localizar arquivos órfãos.')
      const paths = z.array(z.string()).parse(data ?? [])
      if (!paths.length) break
      const result = await bucket.remove(paths)
      if (result.error) throw new RequestError(503, 'A limpeza será retomada na próxima execução.')
      removed += paths.length
      if (paths.length < 200) break
    }
    return { removed }
  }

  const { data, error } = await service.rpc('expired_flyer_batch', { dry_run: dryRun, expired_only: input.data.expiredOnly })
  if (error) throw new RequestError(503, 'Não foi possível iniciar a purga.')
  const batch = batchSchema.parse(data)
  if (dryRun) return { dryRun, candidates: batch.length }

  let removed = 0
  let failed = 0
  for (const flyer of batch) {
    let storageRemoved = true
    try {
      for (let index = 0; index < flyer.paths.length; index += 100) {
        const result = await bucket.remove(flyer.paths.slice(index, index + 100))
        if (result.error) { storageRemoved = false; break }
      }
    } catch {
      storageRemoved = false
    }
    const result = await service.rpc('finish_flyer_purge', {
      target: flyer.id, lease: flyer.token, storage_removed: storageRemoved,
    })
    if (!storageRemoved || result.error || !result.data) failed++
    else removed++
  }
  return { removed, failed }
}))
