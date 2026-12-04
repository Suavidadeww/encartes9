function isPublicKey(key: string) {
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return true

  const jwt = key.split('.')
  if (jwt.length !== 3 || jwt.some(segment => !segment)) return false

  try {
    const payload: unknown = JSON.parse(Buffer.from(jwt[1], 'base64url').toString('utf8'))
    return !!payload && typeof payload === 'object' && 'role' in payload && payload.role === 'anon'
  } catch {
    return false
  }
}

export function validateSupabaseEnv(env: Record<string, string | undefined>) {
  const url = env.VITE_SUPABASE_URL?.trim()
  const key = env.VITE_SUPABASE_ANON_KEY?.trim()
  if (!url && !key) return

  if (!url || !key || !isPublicKey(key)) {
    throw new Error('Configure a URL e a chave pública do Supabase em VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY.')
  }

  const endpoint = URL.parse(url)
  const loopback = endpoint && ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)
  if (!endpoint || endpoint.username || endpoint.password || endpoint.pathname !== '/' || endpoint.search || endpoint.hash ||
    (endpoint.protocol !== 'https:' && (!loopback || endpoint.protocol !== 'http:'))) {
    throw new Error('VITE_SUPABASE_URL deve ser a URL base HTTPS do Supabase ou uma URL local de desenvolvimento.')
  }
}
