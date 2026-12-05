import { z } from 'npm:zod@4.6.7'
import { endpoint, readJson, RequestError, requireAdmin } from '../_shared/http.ts'
import { providerImage, providerSchema, readProvider } from '../_shared/providers.ts'
import type { ProviderResult } from '../_shared/providers.ts'
import { providerSecret, recordProviderResult } from '../_shared/provider-state.ts'
import { detectFlyerMime } from '../_shared/file-signature.ts'
import { saoPauloDay } from '../_shared/validity.ts'
import { tryValiditySlots } from '../_shared/validity-chain.ts'

const payload = z.object({ images: z.array(providerImage).min(1).max(2), needsValidity: z.boolean().default(true) })

Deno.serve(endpoint(async request => {
  const { actor, scoped, service } = await requireAdmin(request)
  const input = payload.safeParse(await readJson(request, 3_300_000))
  if (!input.success) throw new RequestError(400, 'Envie até duas imagens do encarte.')
  for (const image of input.data.images) {
    const bytes = Uint8Array.from(atob(image.data.slice(0, 16)), byte => byte.charCodeAt(0))
    if (detectFlyerMime(bytes) !== image.mime) throw new RequestError(400, 'Conteúdo de imagem inválido.')
  }
  const allowed = await service.rpc('allow_validity_request', { actor })
  if (!allowed.data || allowed.error) throw new RequestError(429, 'Limite de leituras atingido. Use o reconhecimento local.')
  const [catalog, settings] = await Promise.all([
    service.from('ai_providers').select('id,priority,provider,model,base_url,active').eq('active', true).order('priority'),
    scoped.rpc('flyer_limits'),
  ])
  if (catalog.error || settings.error) return { validity: null }
  const slots = z.array(providerSchema).parse(catalog.data)
  const today = saoPauloDay()
  const maxDays = z.object({ max_validity_days: z.number() }).parse(settings.data).max_validity_days

  const cover: Pick<ProviderResult, 'title' | 'market' | 'city'> = {}
  const validity = await tryValiditySlots(slots, input.data.images, today, maxDays, {
    key: slot => providerSecret(service, slot.id),
    reserve: async slot => {
      const reserved = await service.rpc('reserve_ai_slot', { slot_id: slot.id })
      return !reserved.error && reserved.data === true
    },
    read: readProvider,
    record: (slot, result) => recordProviderResult(service, slot, result),
  }, value => {
    cover.title ??= value.title
    cover.market ??= value.market
    cover.city ??= value.city
  }, input.data.needsValidity)
  return { ...cover, validity }
}))
