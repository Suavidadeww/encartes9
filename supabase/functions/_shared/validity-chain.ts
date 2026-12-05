import type { Provider, ProviderImage, ProviderResult } from './providers.ts'
import { validityInRange } from './validity.ts'

type ProviderAttempt = {
  key: (slot: Provider) => Promise<string | null>
  reserve: (slot: Provider) => Promise<boolean>
  read: (slot: Provider, key: string, image: ProviderImage, today: string) => Promise<ProviderResult>
  record: (slot: Provider, result: ProviderResult) => Promise<void>
}

export async function tryValiditySlots(
  slots: Provider[], images: ProviderImage[], today: string, maxDays: number, adapter: ProviderAttempt,
  onCover?: (cover: Pick<ProviderResult, 'title' | 'market' | 'city'>) => void, needsValidity = true,
) {
  for (const slot of slots) {
    const key = await adapter.key(slot)
    if (!key) continue
    for (const image of images) {
      if (!await adapter.reserve(slot)) break
      const result = await adapter.read(slot, key, image, today)
      await adapter.record(slot, result)
      if (result.status !== 'ok') break
      if (image === images[0]) {
        onCover?.(result)
        if (result.title && !needsValidity) return null
      }
      if (result.value && validityInRange(result.value, today, maxDays)) return result.value
    }
  }
  return null
}
