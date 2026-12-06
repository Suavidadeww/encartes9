import { z } from 'zod'

let statusJson = ''
process.stdin.setEncoding('utf8')
for await (const chunk of process.stdin) statusJson += chunk

const status = z.object({
  API_URL: z.url(),
  PUBLISHABLE_KEY: z.string().optional(),
  ANON_KEY: z.string().optional(),
}).parse(JSON.parse(statusJson))

const endpoint = new URL(status.API_URL)
if (!['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)) {
  throw new Error('The signup check requires a local Supabase instance.')
}
const key = status.PUBLISHABLE_KEY ?? status.ANON_KEY
if (!key) throw new Error('Supabase status did not include a public key.')

const response = await fetch(new URL('/auth/v1/signup', endpoint), {
  method: 'POST',
  headers: { apikey: key, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    email: 'public-signup-check@example.com',
    password: crypto.randomUUID(),
  }),
})
const result = z.object({ code: z.union([z.string(), z.number()]).optional(), error_code: z.string().optional() })
  .parse(await response.json())
if (response.ok || (result.error_code ?? result.code) !== 'signup_disabled') {
  throw new Error(`Public signup rejection was not verified (HTTP ${response.status}).`)
}
console.log('Supabase rejected public signup.')

