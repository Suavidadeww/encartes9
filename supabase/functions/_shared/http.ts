import { createClient } from 'npm:@supabase/supabase-js@2.120.0'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-encarte-job-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
}
const options = { auth: { persistSession: false, autoRefreshToken: false } }

export class RequestError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

export function serviceClient() {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, options)
}

export async function requireAdmin(request: Request, ownerOnly = false) {
  const token = /^Bearer (\S+)$/.exec(request.headers.get('Authorization') ?? '')?.[1]
  if (!token) throw new RequestError(401, 'Sessão necessária.')
  const scoped = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    ...options,
    global: { headers: { Authorization: `Bearer ${token}` } },
  })
  const { data: { user }, error } = await scoped.auth.getUser(token)
  if (error || !user) throw new RequestError(401, 'Sessão inválida.')
  const role = await scoped.rpc('current_admin_role')
  if (role.error || (role.data !== 'owner' && (ownerOnly || role.data !== 'editor'))) {
    throw new RequestError(403, 'Acesso restrito.')
  }
  return { actor: user.id, scoped, service: serviceClient() }
}

export async function readJson(request: Request, maxSize = 32768): Promise<unknown> {
  if (!request.body) throw new RequestError(400, 'Envie os dados da operação.')
  if (Number(request.headers.get('Content-Length')) > maxSize) throw new RequestError(413, 'Arquivo de dados muito grande.')
  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  let size = 0
  let text = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxSize) {
        await reader.cancel()
        throw new RequestError(413, 'Arquivo de dados muito grande.')
      }
      text += decoder.decode(value, { stream: true })
    }
    return JSON.parse(text + decoder.decode())
  } catch (error) {
    if (error instanceof RequestError) throw error
    throw new RequestError(400, 'Dados inválidos.')
  }
}

export function endpoint(handler: (request: Request) => Promise<unknown>) {
  return async (request: Request) => {
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors })
    if (request.method !== 'POST') return Response.json({ error: 'Método inválido.' }, { status: 405, headers: cors })
    try {
      return Response.json(await handler(request), { headers: cors })
    } catch (error) {
      if (error instanceof RequestError) {
        return Response.json({ error: error.message }, { status: error.status, headers: cors })
      }
      return Response.json({ error: 'Não foi possível concluir a operação.' }, { status: 500, headers: cors })
    }
  }
}
