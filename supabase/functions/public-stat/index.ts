import { serviceClient } from '../_shared/http.ts'
import { publicStatHandler } from './serve.ts'

Deno.serve(publicStatHandler({
  async write(values) {
    const { data, error } = await serviceClient().rpc('write_public_stat', values)
    if (error) throw error
    return String(data)
  },
  secret: () => Deno.env.get('ENCARTE_ANALYTICS_SECRET'),
  origins: () => Deno.env.get('ENCARTE_ANALYTICS_ORIGINS'),
}))

