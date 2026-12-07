import * as z from 'zod/mini'

const itemSchema = z.object({
  id: z.string(),
  name: z.string(),
  barcode: z.optional(z.string()),
  detail: z.optional(z.string()),
  unit: z.enum(['un', 'kg']),
  quantity: z.number().check(z.int(), z.minimum(1), z.maximum(10_000_000)),
  shelf: z.number().check(z.int(), z.minimum(0), z.maximum(99_999_999)),
  paid: z.nullable(z.number().check(z.int(), z.minimum(0), z.maximum(99_999_999))),
})

export type CheckoutItem = z.infer<typeof itemSchema>
export type CheckoutUnit = CheckoutItem['unit']
export type ProductMatch = { code: string; name: string; detail: string }
const storageKey = 'encarte:checkout:v1'
const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 })

export function readCheckout(): CheckoutItem[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    const parsed = z.array(itemSchema).safeParse(value)
    return parsed.success ? parsed.data : []
  } catch {
    return []
  }
}

export function storeCheckout(items: CheckoutItem[]): boolean {
  try {
    if (items.length) localStorage.setItem(storageKey, JSON.stringify(items))
    else localStorage.removeItem(storageKey)
    return true
  } catch {
    return false
  }
}

function scaledNumber(value: string, decimals: number) {
  const text = value.trim()
  const formatted = text.includes(',') && /^\d{1,3}(?:\.\d{3})+,\d+$/.test(text)
    ? text.replaceAll('.', '') : text
  const [whole, fraction] = formatted.split(/[,.]/)
  if (!/^\d+(?:[,.]\d+)?$/.test(formatted) || (fraction?.length ?? 0) > decimals) return null
  const scaled = Number(whole) * 10 ** decimals + Number((fraction ?? '').padEnd(decimals, '0'))
  return Number.isSafeInteger(scaled) ? scaled : null
}

export function parseMoney(value: string) {
  const cents = scaledNumber(value, 2)
  return cents !== null && cents <= 99_999_999 ? cents : null
}

export function parseQuantity(value: string, unit: CheckoutUnit) {
  const parsed = scaledNumber(value, unit === 'kg' ? 3 : 0)
  if (parsed === null) return null
  const milli = unit === 'kg' ? parsed : parsed * 1000
  return milli > 0 && milli <= 10_000_000 ? milli : null
}

export function money(cents: number) {
  return currency.format(cents / 100)
}

export function quantityLabel(item: CheckoutItem) {
  return `${number.format(item.quantity / 1000)} ${item.unit}`
}

export function expectedTotal(item: CheckoutItem) {
  return Math.round(item.quantity * item.shelf / 1000)
}

export function checkoutTotals(items: CheckoutItem[]) {
  return items.reduce((totals, item) => {
    const expected = expectedTotal(item)
    totals.expected += expected
    if (item.paid === null) totals.pending++
    else {
      totals.paid += item.paid
      totals.difference += item.paid - expected
    }
    return totals
  }, { expected: 0, paid: 0, pending: 0, difference: 0 })
}

const productSchema = z.object({
  product: z.optional(z.object({
    product_name_pt: z.optional(z.string()), product_name: z.optional(z.string()),
    brands: z.optional(z.string()), quantity: z.optional(z.string()),
  })),
})

export function isBarcode(value: string) {
  return /^(?:\d{8}|\d{12,14})$/.test(value)
}

export async function lookupProduct(code: string, signal: AbortSignal): Promise<ProductMatch | null> {
  const url = new URL(`https://world.openfoodfacts.org/api/v2/product/${code}`)
  url.searchParams.set('fields', 'product_name_pt,product_name,brands,quantity')
  const response = await fetch(url, { signal, credentials: 'omit' })
  if (response.status === 404) return null
  if (!response.ok) throw new Error('Consulta indisponível')
  const result = productSchema.safeParse(await response.json())
  const product = result.success ? result.data.product : undefined
  const name = product?.product_name_pt?.trim() || product?.product_name?.trim()
  if (!product || !name) return null
  return {
    code, name: name.slice(0, 100),
    detail: [product.brands?.trim(), product.quantity?.trim()].filter(Boolean).join(' / ').slice(0, 120),
  }
}
