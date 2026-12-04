import { z } from 'zod'
import { getPublicData } from '../public/catalog-api'
import { adConfigSchema, positionSchema } from './ad-config'

const campaign = z.object({
  id: z.uuid(), name: z.string(), starts_at: z.string(), ends_at: z.string(), position: positionSchema,
})

export const loadAdConfig = (signal: AbortSignal) =>
  getPublicData('rpc/public_adsense', {}, adConfigSchema.nullable(), signal)

export const loadCampaigns = (signal: AbortSignal) =>
  getPublicData('public_ad_campaigns_v', {
    select: 'id,name,starts_at,ends_at,position', order: 'starts_at.asc,id.asc',
  }, z.array(campaign), signal)

export type PublicCampaign = z.infer<typeof campaign>

export function campaignUrl(id: string, action: 'mobile' | 'desktop' | 'click') {
  const url = new URL('/functions/v1/public-ad', import.meta.env.VITE_SUPABASE_URL)
  url.search = new URLSearchParams({ action, campaign: id }).toString()
  return url
}

