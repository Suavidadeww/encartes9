import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { z } from 'zod'
import type { AdminSupabase } from '../../lib/admin-supabase'

const alertsSchema = z.object({ expires_soon: z.number(), failed_purge: z.number(), ai_unavailable: z.boolean() })

export function FlyerAlerts({ client, scope, aiOnly = false }: { client: AdminSupabase; scope: string; aiOnly?: boolean }) {
  const { data: alerts } = useQuery({
    queryKey: ['admin-flyers', scope, 'alerts'],
    queryFn: async ({ signal }) => {
      const { data, error } = await client.rpc('flyer_alerts').abortSignal(signal)
      if (error) throw error
      return alertsSchema.parse(data)
    },
    retry: false, gcTime: 0,
  })
  if (!alerts || !(alerts.ai_unavailable || (!aiOnly && (alerts.failed_purge || alerts.expires_soon)))) return null
  return (
    <ul className="mt-4 list-disc space-y-1 pl-5">
      {!aiOnly && alerts.expires_soon > 0 && <li><Link className="underline" to="/admin/encartes">{alerts.expires_soon} encarte(s) vencem em até 2 dias.</Link></li>}
      {!aiOnly && alerts.failed_purge > 0 && <li><Link className="underline" to="/admin/encartes?purga=1">{alerts.failed_purge} encarte(s) com falha na purga.</Link></li>}
      {alerts.ai_unavailable && <li><Link className="underline" to="/admin/configuracoes/ia">Slots de IA indisponíveis. OCR local e preenchimento manual continuam disponíveis.</Link></li>}
    </ul>
  )
}
