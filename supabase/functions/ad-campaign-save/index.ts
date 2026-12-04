import { z } from 'npm:zod@4.6.7'
import { endpoint, readJson, RequestError, requireAdmin } from '../_shared/http.ts'
import { detectFlyerMime, extensions } from '../_shared/file-signature.ts'

const maxBanner = 3 * 1024 * 1024
const textImage = z.string().min(4).max(maxBanner * 4 / 3 + 4)
const dto = z.object({
  id: z.uuid().nullable(), version: z.iso.datetime({ offset: true }).nullable(),
  fields: z.object({
    name: z.string().trim().min(1).max(150), advertiser_id: z.uuid(), slot_id: z.uuid(),
    supermarket_id: z.uuid().nullable().optional(),
    destination_url: z.url({ protocol: /^https?$/i }).max(2048),
    starts_at: z.iso.datetime({ offset: true }), ends_at: z.iso.datetime({ offset: true }),
    contracted_value_cents: z.number().int().min(0).max(2_147_483_647),
    status: z.enum(['draft', 'active', 'paused', 'ended']),
    financial_status: z.enum(['pending', 'paid', 'cancelled']),
  }),
  mobile: textImage.optional(), desktop: textImage.optional(),
})

function decodeBanner(encoded?: string) {
  if (!encoded) return
  try {
    const data = Uint8Array.fromBase64(encoded)
    const mime = detectFlyerMime(data)
    if (data.length <= maxBanner && mime && mime !== 'application/pdf') return { data, mime }
  } catch { /* Invalid base64 is reported with the other image validation errors. */ }
  throw new RequestError(400, 'Use uma imagem JPEG, PNG ou WebP de até 3 MB.')
}

Deno.serve(endpoint(async request => {
  const { scoped, service } = await requireAdmin(request, true)
  const payload = dto.safeParse(await readJson(request, Math.ceil(maxBanner * 8 / 3) + 8192))
  if (!payload.success) throw new RequestError(400, 'Confira os dados obrigatórios da campanha.')
  const { id, version, fields, mobile, desktop } = payload.data
  const destination = new URL(fields.destination_url)
  if (destination.username || destination.password || Date.parse(fields.ends_at) <= Date.parse(fields.starts_at)) {
    throw new RequestError(400, 'Informe um link sem credenciais e um término posterior ao início.')
  }
  if (fields.status === 'active' && Date.parse(fields.ends_at) < Date.now()) {
    throw new RequestError(400, 'A vigência terminou. Atualize as datas antes de ativar.')
  }

  const { data: slot, error: slotError } = await scoped.from('ad_slots').select('id')
    .eq('id', fields.slot_id).eq('kind', 'sponsored').is('deleted_at', null).maybeSingle()
  if (slotError) throw slotError
  if (!slot) throw new RequestError(400, 'Escolha uma posição patrocinada válida.')

  const { data: advertiser, error: advertiserError } = await scoped.from('advertisers').select('id,active')
    .eq('id', fields.advertiser_id).is('deleted_at', null).maybeSingle()
  if (advertiserError) throw advertiserError
  if (!advertiser || (!advertiser.active && fields.status === 'active')) {
    throw new RequestError(400, 'Selecione um anunciante ativo para publicar a campanha.')
  }

  if (fields.supermarket_id) {
    const { data, error } = await scoped.from('supermarkets').select('id')
      .eq('id', fields.supermarket_id).is('deleted_at', null).maybeSingle()
    if (error) throw error
    if (!data) throw new RequestError(400, 'Selecione um supermercado válido.')
  }

  const campaignId = id ?? crypto.randomUUID()
  let old: { desktop_banner_path: string | null; mobile_banner_path: string | null } | null = null
  if (id) {
    if (!version) throw new RequestError(400, 'Reabra a campanha antes de salvar.')
    const { data, error } = await scoped.from('ad_campaigns').select('updated_at,desktop_banner_path,mobile_banner_path')
      .eq('id', id).is('deleted_at', null).maybeSingle()
    if (error) throw error
    if (!data || data.updated_at !== version) throw new RequestError(409, 'A campanha mudou. Reabra antes de salvar.')
    old = data
  }

  const mobileImage = decodeBanner(mobile)
  const desktopImage = decodeBanner(desktop)
  if (fields.status === 'active' && (!(mobileImage || old?.mobile_banner_path) || !(desktopImage || old?.desktop_banner_path))) {
    throw new RequestError(400, 'Envie os banners de celular e computador antes de ativar.')
  }

  const uploaded: string[] = []
  const bucket = service.storage.from('ad-assets-private')
  async function upload(name: string, image: NonNullable<ReturnType<typeof decodeBanner>>) {
    const path = campaignId + '/' + name + '-' + crypto.randomUUID() + '.' + extensions[image.mime]
    const { error } = await bucket.upload(path, image.data, { contentType: image.mime })
    if (error) throw error
    uploaded.push(path)
    return path
  }

  let saveMayHaveCommitted = false
  let result: string
  let mobilePath = old?.mobile_banner_path ?? null
  let desktopPath = old?.desktop_banner_path ?? null
  try {
    if (mobileImage) mobilePath = await upload('mobile', mobileImage)
    if (desktopImage) desktopPath = await upload('desktop', desktopImage)
    const row = { ...fields, destination_url: destination.href, mobile_banner_path: mobilePath, desktop_banner_path: desktopPath }
    const mutation = id
      ? scoped.from('ad_campaigns').update(row).eq('id', id).eq('updated_at', version!).is('deleted_at', null)
      : scoped.from('ad_campaigns').insert({ ...row, id: campaignId })
    saveMayHaveCommitted = true
    const { data, error } = await mutation.select('id').maybeSingle()
    if (error) {
      // PostgreSQL errors roll back the mutation. Transport errors can arrive after it committed.
      if (/^[0-9A-Z]{5}$/.test(error.code)) saveMayHaveCommitted = false
      throw error
    }
    if (!data) {
      saveMayHaveCommitted = false
      throw new RequestError(409, 'A campanha mudou. Reabra antes de salvar.')
    }
    result = data.id as string
  } catch (error) {
    if (uploaded.length && !saveMayHaveCommitted) await bucket.remove(uploaded).catch(() => undefined)
    throw error
  }
  const replaced = [
    mobileImage && old?.mobile_banner_path,
    desktopImage && old?.desktop_banner_path,
  ].filter((path): path is string => Boolean(path && path.startsWith(campaignId + '/') && path !== mobilePath && path !== desktopPath))
  if (replaced.length) await bucket.remove(replaced).catch(() => undefined)
  return { id: result }
}))

