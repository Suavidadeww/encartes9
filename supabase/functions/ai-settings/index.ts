import { z } from 'npm:zod@4.6.7'
import { endpoint, readJson, RequestError, requireAdmin } from '../_shared/http.ts'
import { customUrl, listVisionModels, providerImage, providerSchema, providers, readProvider } from '../_shared/providers.ts'
import { providerSecret, recordProviderResult } from '../_shared/provider-state.ts'
import { saoPauloDay } from '../_shared/validity.ts'

const priority = z.number().int().min(1).max(3)
const slotConfig = z.object({
  provider: z.enum(providers),
  model: z.string().trim().max(180).nullable(),
  base_url: z.string().trim().max(500).nullable(),
  active: z.boolean(), free_confirmed: z.boolean(), daily_limit: z.number().int().min(1).max(100000).nullable(),
})
const inputs = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list') }),
  z.object({ action: z.literal('save'), priority, config: slotConfig, key: z.string().trim().min(4).max(540).optional() }),
  z.object({ action: z.literal('remove'), priority }),
  z.object({ action: z.literal('reorder'), priorities: z.array(priority).min(1).max(3) }),
  z.object({ action: z.literal('models'), priority }),
  z.object({ action: z.literal('test'), priority, free_confirmed: z.literal(true), image: providerImage }),
])

Deno.serve(endpoint(async request => {
  const { actor, service } = await requireAdmin(request, true)
  const parsed = inputs.safeParse(await readJson(request, 1_700_000))
  if (!parsed.success) throw new RequestError(400, 'Configuração inválida.')
  const input = parsed.data

  if (input.action === 'list') {
    const { data, error } = await service.from('ai_providers')
      .select('priority,provider,model,base_url,key_last4,active,daily_limit,status,usage_count,usage_date,last_used_at,paused_until')
      .order('priority')
    if (error) throw new RequestError(503, 'Não foi possível ler os slots.')
    return { slots: data }
  }
  if (input.action === 'save' || input.action === 'remove') {
    if (input.action === 'save') {
      const config = input.config
      if (config.active && (!config.free_confirmed || !config.model || (config.provider === 'openrouter' && !config.model.endsWith(':free')))) {
        throw new RequestError(422, 'Escolha um modelo gratuito antes de ativar o slot.')
      }
      if (config.provider === 'custom_openai') {
        try { customUrl(config.base_url ?? '') } catch { throw new RequestError(422, 'Informe um endereço HTTPS público e sem credenciais.') }
      } else config.base_url = null
    }
    const { error } = await service.rpc('save_ai_slot', {
      slot_priority: input.priority,
      config: input.action === 'save' ? input.config : null,
      new_key: input.action === 'save' ? input.key ?? null : null,
      actor,
    })
    if (error) throw new RequestError(422, 'Não foi possível salvar o slot. Confira o modelo e a chave.')
    return { ok: true }
  }
  if (input.action === 'reorder') {
    const { error } = await service.rpc('reorder_ai_slots', { priorities: input.priorities, actor })
    if (error) throw new RequestError(409, 'Atualize os slots antes de reorganizar.')
    return { ok: true }
  }
  const access = await service.rpc('allow_validity_request', { actor })
  if (!access.data || access.error) throw new RequestError(429, 'Aguarde um minuto antes de testar novamente.')
  const result = await service.from('ai_providers').select('id,priority,provider,model,base_url,active')
    .eq('priority', input.priority).maybeSingle()
  const slot = providerSchema.safeParse(result.data)
  if (!slot.success) throw new RequestError(404, 'Salve a configuração antes de continuar.')
  const secret = await providerSecret(service, slot.data.id)
  if (!secret) throw new RequestError(422, 'Salve uma chave antes de conectar.')
  if (input.action === 'models') {
    try { return { models: await listVisionModels(slot.data, secret) } }
    catch { throw new RequestError(422, 'O provedor não retornou um catálogo de modelos.') }
  }
  const reserve = await service.rpc('reserve_ai_slot', { slot_id: slot.data.id, tested: true })
  if (!reserve.data || reserve.error) throw new RequestError(429, 'Modelo ausente ou limite diário atingido.')
  const read = await readProvider(slot.data, secret, input.image, saoPauloDay())
  const correct = read.value?.valid_from === '2030-01-12' && read.value.valid_until === '2030-01-16'
  const evaluated = correct || read.status !== 'ok' ? read : { ...read, status: 'error' as const }
  await recordProviderResult(service, slot.data, evaluated)
  return { ok: correct, status: evaluated.status }
}))
