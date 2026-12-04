import type { serviceClient } from './http.ts'
import type { Provider, ProviderResult } from './providers.ts'
import { addDays, saoPauloDay } from './validity.ts'

type Service = ReturnType<typeof serviceClient>
export async function recordProviderResult(service: Service, provider: Provider, result: ProviderResult) {
  const pause = result.status === 'quota_exhausted'
    ? result.daily ? `${addDays(saoPauloDay(), 1)}T00:00:00-03:00`
      : new Date(Date.now() + Math.max(60, Math.min(result.retry ?? 300, 3600)) * 1000).toISOString()
    : result.status === 'error' || result.status === 'invalid_key' || result.status === 'no_vision'
      ? new Date(Date.now() + 120000).toISOString() : null
  await service.rpc('record_ai_slot_result', {
    slot_id: provider.id, slot_provider: provider.provider, slot_model: provider.model,
    result_status: result.status, proposed_pause: pause,
  })
}
export async function providerSecret(service: Service, id: string) {
  const { data } = await service.rpc('ai_slot_key', { slot_id: id })
  return typeof data === 'string' && data ? data : null
}
