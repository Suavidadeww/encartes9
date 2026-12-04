import type { Provider, ProviderResult } from './providers.ts'
import { customUrl } from './providers.ts'
import { tryValiditySlots } from './validity-chain.ts'

const slots: Provider[] = (['gemini', 'groq', 'openrouter'] as const).map((provider, index) => ({
  id: crypto.randomUUID(), provider, priority: index + 1, active: true, base_url: null, model: 'fixture',
}))
const images = [{ mime: 'image/jpeg' as const, data: 'fixture' }]
const suggestion = { valid_from: '2026-12-03', valid_until: '2026-12-08', confidence: 0.93, evidence: 'fixture' }

Deno.test('configured priority survives exhausted quota and an invalid key', async () => {
  const attempts: string[] = []
  const statuses: ProviderResult[] = [
    { status: 'quota_exhausted', value: null }, { status: 'invalid_key', value: null }, { status: 'ok', value: suggestion },
  ]
  const result = await tryValiditySlots(slots, images, '2026-12-03', 45, {
    key: () => Promise.resolve('fixture-key'),
    reserve: () => Promise.resolve(true),
    read: slot => Promise.resolve(statuses[slot.priority - 1]),
    record: (slot, response) => { attempts.push(`${slot.priority}:${response.status}`); return Promise.resolve() },
  })
  if (attempts.join(',') !== '1:quota_exhausted,2:invalid_key,3:ok' || result?.valid_until !== suggestion.valid_until) {
    throw new Error('Unexpected fallback order or result')
  }
})

Deno.test('when every slot is rate-limited the browser receives no AI suggestion', async () => {
  const result = await tryValiditySlots(slots, images, '2026-12-03', 45, {
    key: () => Promise.resolve('fixture-key'),
    reserve: () => Promise.resolve(true),
    read: () => Promise.resolve({ status: 'quota_exhausted', value: null }),
    record: () => Promise.resolve(),
  })
  if (result !== null) throw new Error('No suggestion was expected')
})

Deno.test('custom providers reject non-HTTPS, local and credential-bearing addresses', () => {
  for (const address of ['http://example.org/v1', 'https://127.0.0.1/v1', 'https://api.internal/v1', 'https://user:secret@example.org/v1']) {
    let denied = false
    try { customUrl(address) } catch { denied = true }
    if (!denied) throw new Error('Unsafe endpoint was accepted')
  }
  if (customUrl('https://example.org/v1').hostname !== 'example.org') throw new Error('Public HTTPS endpoint was rejected')
})
