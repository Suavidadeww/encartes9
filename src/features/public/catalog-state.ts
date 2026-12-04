const cityKey = 'encarte:city'
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export const validSlug = (value: string | undefined) => Boolean(value && value.length <= 140 && slugPattern.test(value))
export const readTerm = (value: string | null) => value?.trim().slice(0, 120) ?? ''
export function readPage(value: string | null) {
  if (!value || !/^\d{1,4}$/.test(value)) return 1
  return Math.min(1001, Math.max(1, Number(value)))
}

export function updateParams(current: URLSearchParams, values: Record<string, string>) {
  const next = new URLSearchParams(current)
  for (const [name, value] of Object.entries(values)) {
    if (value) next.set(name, value)
    else next.delete(name)
  }
  const query = next.toString()
  return query ? '?' + query : ''
}

export function readCityPreference() {
  try { return localStorage.getItem(cityKey) ?? '' }
  catch { return '' }
}

export function saveCityPreference(slug: string) {
  try {
    if (slug) localStorage.setItem(cityKey, slug)
    else localStorage.removeItem(cityKey)
  } catch {
    // A blocked browser store does not prevent city selection.
  }
}

export function webLink(value: string | null) {
  if (!value) return null
  try {
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? url.href : null
  } catch { return null }
}

export function phoneLink(value: string | null, whatsapp = false) {
  if (!value) return null
  const digits = value.replace(/\D/g, '')
  if (!digits) return null
  if (!whatsapp) return 'tel:' + (value.trim().startsWith('+') ? '+' : '') + digits
  const international = !value.trim().startsWith('+') && (digits.length === 10 || digits.length === 11) ? '55' + digits : digits
  return international.length >= 10 && international.length <= 15 ? 'https://wa.me/' + international : null
}
