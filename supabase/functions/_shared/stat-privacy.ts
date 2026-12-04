import ipaddr from 'npm:ipaddr.js@2.3.0'

const encoder = new TextEncoder()
const localDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', dateStyle: 'short' })

export const signingKey = (secret: string) =>
  crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])

export async function digest(key: CryptoKey, ...parts: (string | number)[]) {
  const bytes = await crypto.subtle.sign('HMAC', key, encoder.encode(JSON.stringify(parts)))
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function cleanSource(value: string | null | undefined) {
  const label = value?.trim().toLowerCase()
  return label && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(label) && !ipaddr.isValid(label) ? label : null
}

export function localDay(now: number) {
  return localDate.format(new Date(now))
}

export function rateBucket(key: CryptoKey, request: Request, session: string, now: number) {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim()
  const candidate = forwarded || request.headers.get('cf-connecting-ip')?.trim()
  const address = candidate && ipaddr.isValid(candidate) ? ipaddr.process(candidate).toString() : null
  return digest(key, 'rate', Math.floor(now / 60_000), address ? 'network' : 'session', address ?? session)
}

