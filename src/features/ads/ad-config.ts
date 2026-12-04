import { z } from 'zod'

export const positions = ['after_categories', 'between_flyers', 'footer'] as const
export const positionSchema = z.enum(positions)
export type AdPosition = z.infer<typeof positionSchema>

export const positionLabel: Record<AdPosition, string> = {
  after_categories: 'Abaixo das categorias',
  between_flyers: 'Entre os encartes',
  footer: 'Rodapé',
}

const placementSchema = z.object({
  position: positionSchema, enabled: z.boolean(), slot_id: z.string().regex(/^\d{0,20}$/),
}).refine(item => !item.enabled || item.slot_id.length > 0, 'Informe o ID do bloco para os espaços ativos.')

export const adConfigSchema = z.object({
  enabled: z.boolean(), publisher_id: z.string().regex(/^(?:pub-\d{16})?$/),
  interval: z.number().int().min(1).max(12),
  placements: z.array(placementSchema).length(positions.length),
}).refine(value => new Set(value.placements.map(item => item.position)).size === positions.length,
  'Configure cada posição uma vez.')
  .refine(value => !value.enabled || value.publisher_id !== '', 'Informe o Publisher ID para ativar o AdSense.')

export type AdConfig = z.infer<typeof adConfigSchema>
export const defaultAdConfig: AdConfig = {
  enabled: false, publisher_id: '', interval: 4,
  placements: positions.map(position => ({ position, enabled: false, slot_id: '' })),
}

