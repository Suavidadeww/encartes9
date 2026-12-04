import { z } from 'zod'
import type { Json } from '../../types/database'
import { toSlug } from './catalog-data'
import type { CatalogKind, EntityInput, EntityRow } from './catalog-data'

export const brazilianStates = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG',
  'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
] as const

export const socialNetworks = { instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok' } as const

const commonFields = z.object({
  name: z.string().trim().min(1, 'Informe o nome.').max(120, 'Use até 120 caracteres no nome.'),
  slug: z.string().max(120, 'Use até 120 caracteres no endereço.').regex(
    /^[a-z0-9]+(-[a-z0-9]+)*$/,
    'Use letras minúsculas, números e hifens no endereço.',
  ),
  active: z.boolean(),
})

const optionalText = (limit: number, label: string) =>
  z.string().trim().max(limit, `Use até ${limit} caracteres em ${label}.`).transform(value => value || null)

const optionalUrl = (label: string) =>
  z.string().trim().max(2048, `O endereço de ${label} é muito longo.`).refine(value => {
    if (!value) return true
    try {
      const url = new URL(value)
      return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password
    } catch {
      return false
    }
  }, `Informe um link HTTP ou HTTPS válido em ${label}.`).transform(value => value || null)

const cityFields = commonFields.extend({ state: z.enum(brazilianStates, { error: 'Selecione a UF.' }) })
const categoryFields = commonFields.extend({
  sort_order: z.string().trim().regex(/^-?\d+$/, 'Informe uma ordem inteira.').transform(Number).pipe(
    z.number().int().min(-2147483648, 'A ordem é muito baixa.').max(2147483647, 'A ordem é muito alta.'),
  ),
})
const marketFields = commonFields.extend({
  city_id: z.uuid({ error: 'Selecione uma cidade.' }),
  category_id: z.uuid({ error: 'Selecione uma categoria.' }),
  logo_url: optionalUrl('logotipo'),
  address: optionalText(300, 'endereço físico'),
  phone: optionalText(50, 'telefone'),
  whatsapp: optionalText(50, 'WhatsApp'),
  website_url: optionalUrl('site'),
  description: optionalText(2000, 'descrição'),
})
const socialFields = z.object({
  instagram: optionalUrl('Instagram'),
  facebook: optionalUrl('Facebook'),
  tiktok: optionalUrl('TikTok'),
})

export function socialLinks(value: Json | undefined) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

type ValidationResult = { input: EntityInput } | { error: string }

export function readCatalogForm(kind: CatalogKind, form: FormData, existing: EntityRow | null): ValidationResult {
  const fields = Object.fromEntries(form.entries())
  const slug = String(fields.slug ?? '').trim()
  const common = { ...fields, slug: slug || toSlug(String(fields.name ?? '')), active: form.has('active') }

  if (kind === 'cities') {
    const validated = cityFields.safeParse(common)
    return validated.success ? { input: { kind, values: validated.data } } : { error: validated.error.issues[0].message }
  }
  if (kind === 'categories') {
    const validated = categoryFields.safeParse(common)
    return validated.success ? { input: { kind, values: validated.data } } : { error: validated.error.issues[0].message }
  }

  const market = marketFields.safeParse(common)
  if (!market.success) return { error: market.error.issues[0].message }
  const links = socialFields.safeParse(common)
  if (!links.success) return { error: links.error.issues[0].message }

  const merged = { ...socialLinks(existing && 'social_links' in existing ? existing.social_links : undefined) }
  for (const [name, url] of Object.entries(links.data)) {
    if (url) merged[name] = url
    else delete merged[name]
  }
  return { input: { kind, values: { ...market.data, social_links: merged } } }
}
