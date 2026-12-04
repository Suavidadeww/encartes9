import { describe, expect, it } from 'vitest'
import { validateSupabaseEnv } from '../../scripts/supabase-env'

const url = 'https://example.supabase.co'

describe('Supabase build environment', () => {
  it('supports an unconfigured public shell and a configured frontend', () => {
    expect(() => validateSupabaseEnv({})).not.toThrow()
    expect(() => validateSupabaseEnv({
      VITE_SUPABASE_URL: url,
      VITE_SUPABASE_ANON_KEY: 'sb_publishable_example',
    })).not.toThrow()
  })

  it('accepts only the anonymous role in a legacy JWT', () => {
    const key = (role: string) => ['header', Buffer.from(JSON.stringify({ role })).toString('base64url'), 'signature'].join('.')
    expect(() => validateSupabaseEnv({ VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: key('anon') })).not.toThrow()
    expect(() => validateSupabaseEnv({ VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: key('service_role') })).toThrow()
  })

  it('rejects server keys, incomplete settings and non-HTTPS remote endpoints', () => {
    expect(() => validateSupabaseEnv({ VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: 'sb_secret_example' })).toThrow()
    expect(() => validateSupabaseEnv({ VITE_SUPABASE_URL: url })).toThrow()
    expect(() => validateSupabaseEnv({
      VITE_SUPABASE_URL: 'http://example.supabase.co',
      VITE_SUPABASE_ANON_KEY: 'sb_publishable_example',
    })).toThrow()
  })
})
