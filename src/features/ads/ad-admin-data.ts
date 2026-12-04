import { z } from 'zod'
import type { AdminSupabase } from '../../lib/admin-supabase'
import { edge } from '../flyers/flyer-data'
import { adConfigSchema, defaultAdConfig } from './ad-config'
import type { AdPosition } from './ad-config'

type Timestamps = { id: string; created_at: string; updated_at: string; deleted_at: string | null }
export type AdvertiserFields = {
  name: string; logo_url: string | null; phone: string | null; email: string | null
  contact_name: string | null; website_url: string | null; notes: string | null; active: boolean
}
export type Advertiser = AdvertiserFields & Timestamps

export const campaignStatuses = ['draft', 'active', 'paused', 'ended'] as const
export const financialStatuses = ['pending', 'paid', 'cancelled'] as const
export const statusLabel: Record<typeof campaignStatuses[number], string> = {
  draft: 'Rascunho', active: 'Ativa', paused: 'Pausada', ended: 'Encerrada',
}
export const financialLabel: Record<typeof financialStatuses[number], string> = {
  pending: 'Pendente', paid: 'Pago', cancelled: 'Cancelado',
}

export type Campaign = Timestamps & {
  name: string; advertiser_id: string; slot_id: string; destination_url: string
  starts_at: string; ends_at: string; contracted_value_cents: number
  supermarket_id: string | null
  status: typeof campaignStatuses[number]; financial_status: typeof financialStatuses[number]
  mobile_banner_path: string | null; desktop_banner_path: string | null
}
export type SponsoredSlot = Pick<Timestamps, 'id' | 'updated_at' | 'deleted_at'> & {
  position: AdPosition; kind: 'adsense' | 'sponsored'; enabled: boolean
}

export async function loadAdvertising(client: AdminSupabase, signal: AbortSignal) {
  const [settings, spaces] = await Promise.all([
    client.from('site_settings').select('value,updated_at').eq('setting_key', 'adsense').abortSignal(signal).maybeSingle(),
    client.from('ad_slots').select('id,kind,position,enabled,updated_at,deleted_at').eq('kind', 'sponsored').is('deleted_at', null).abortSignal(signal),
  ])
  if (settings.error || spaces.error) throw settings.error ?? spaces.error
  return { config: settings.data ? adConfigSchema.parse(settings.data.value) : defaultAdConfig, version: settings.data?.updated_at, spaces: spaces.data }
}

export async function loadCampaignsAdmin(client: AdminSupabase, signal: AbortSignal) {
  const [advertisers, campaigns, spaces] = await Promise.all([
    client.from('advertisers').select().order('name').abortSignal(signal),
    client.from('ad_campaigns').select().order('created_at', { ascending: false }).abortSignal(signal),
    client.from('ad_slots').select('id,kind,position,enabled,updated_at,deleted_at').eq('kind', 'sponsored').is('deleted_at', null).abortSignal(signal),
  ])
  if (advertisers.error || campaigns.error || spaces.error) throw advertisers.error ?? campaigns.error ?? spaces.error
  return { advertisers: advertisers.data, campaigns: campaigns.data, spaces: spaces.data }
}

export function readText(fields: FormData, name: string) { return String(fields.get(name) ?? '').trim() }

export function parseLink(input: string) {
  if (!input) return null
  try {
    const url = new URL(input)
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href
  } catch { /* Show a message appropriate for the form. */ }
  throw new Error('Informe links completos com https:// ou http://.')
}

async function bannerValue(form: FormData, key: string) {
  const file = form.get(key)
  if (!(file instanceof File) || !file.size) return undefined
  if (file.size > 3 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Use imagens JPEG, PNG ou WebP de até 3 MB.')
  }
  try {
    const image = await createImageBitmap(file)
    image.close()
  } catch { throw new Error('Um dos arquivos de banner não pôde ser aberto.') }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(new Error('Não foi possível ler o banner.'))
    reader.readAsDataURL(file)
  })
}

const fixedZone = '-03:00'
const local = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
export const localDate = (value?: string) => value ? local.format(new Date(value)).replace(' ', 'T') : ''

export function brlCents(value: string) {
  const match = /^(\d+)(?:[,.](\d{1,2}))?$/.exec(value)
  const cents = match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : NaN
  if (!Number.isInteger(cents) || cents > 2_147_483_647) throw new Error('Informe um valor válido em reais, com até dois centavos.')
  return cents
}

export async function saveCampaign(client: AdminSupabase, campaign: Campaign | undefined, form: FormData) {
  const start = readText(form, 'starts_at')
  const end = readText(form, 'ends_at')
  const startValue = campaign && localDate(campaign.starts_at) === start ? campaign.starts_at : start + fixedZone
  const endValue = campaign && localDate(campaign.ends_at) === end ? campaign.ends_at : end + fixedZone
  if (!Number.isFinite(Date.parse(startValue)) || !Number.isFinite(Date.parse(endValue)) || Date.parse(endValue) <= Date.parse(startValue)) {
    throw new Error('Escolha um término posterior ao início.')
  }
  const destination = parseLink(readText(form, 'destination_url'))
  if (!destination) throw new Error('Informe o endereço de destino.')
  const [mobile, desktop] = await Promise.all([bannerValue(form, 'mobile'), bannerValue(form, 'desktop')])
  return edge(client, 'ad-campaign-save', {
    id: campaign?.id ?? null, version: campaign?.updated_at ?? null,
    fields: {
      name: readText(form, 'name'), advertiser_id: readText(form, 'advertiser_id'), slot_id: readText(form, 'slot_id'),
      destination_url: destination, starts_at: new Date(startValue).toISOString(), ends_at: new Date(endValue).toISOString(),
      contracted_value_cents: brlCents(readText(form, 'value')),
      supermarket_id: readText(form, 'supermarket_id') || null,
      status: readText(form, 'status'), financial_status: readText(form, 'financial_status'),
    },
    mobile, desktop,
  }, z.object({ id: z.uuid() }))
}

