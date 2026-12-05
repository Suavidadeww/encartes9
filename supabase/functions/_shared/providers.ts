import { lookup } from 'node:dns/promises'
import { request as httpsRequest } from 'node:https'
import ipaddr from 'npm:ipaddr.js@2.3.0'
import { z } from 'npm:zod@4.6.7'

export const providers = ['gemini', 'groq', 'openrouter', 'mistral', 'custom_openai'] as const
export const providerSchema = z.object({
  id: z.uuid(), provider: z.enum(providers), model: z.string().nullable(), base_url: z.string().nullable(),
  priority: z.number(), active: z.boolean(),
})
export type Provider = z.infer<typeof providerSchema>

export const validitySchema = z.object({
  valid_from: z.iso.date().nullable(),
  valid_until: z.iso.date().nullable(),
  confidence: z.number().min(0).max(1),
  evidence: z.string().max(180),
})

const origins = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta/',
  groq: 'https://api.groq.com/openai/v1/',
  openrouter: 'https://openrouter.ai/api/v1/',
  mistral: 'https://api.mistral.ai/v1/',
}
const maxResponse = 1024 * 1024

export function customUrl(value: string) {
  const url = new URL(value)
  const host = url.hostname.replace(/\.$/, '')
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') ||
    host !== url.hostname || !host.includes('.') || /\.(?:local|internal|localhost|test|invalid)$/.test(host) ||
    ipaddr.isValid(host) || url.search || url.hash) throw new Error('unsafe_endpoint')
  return url
}

async function requestCustom(url: URL, headers: Record<string, string>, body?: string) {
  customUrl(url.href)
  const answers = await lookup(url.hostname, { all: true })
  if (!answers.length || answers.some(answer => ipaddr.process(answer.address).range() !== 'unicast')) {
    throw new Error('unsafe_endpoint')
  }
  const target = answers.find(answer => answer.family === 4) ?? answers[0]
  return await new Promise<{ status: number; body: string; retry: string | null }>((resolve, reject) => {
    const req = httpsRequest(url, {
      headers,
      method: body ? 'POST' : 'GET',
      agent: false,
      family: target.family,
      signal: AbortSignal.timeout(10000),
      lookup: (_host, _opts, callback) => callback(null, target.address, target.family),
    }, res => {
      let length = 0
      const chunks: Uint8Array[] = []
      res.on('data', (chunk: Uint8Array) => {
        length += chunk.byteLength
        if (length > maxResponse) req.destroy(new Error('response_too_large'))
        else chunks.push(chunk)
      })
      res.on('error', reject)
      res.on('end', () => {
        const buffer = new Uint8Array(length)
        let offset = 0
        for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.byteLength }
        resolve({ status: res.statusCode ?? 502, body: new TextDecoder().decode(buffer), retry: res.headers['retry-after'] ?? null })
      })
    })
    req.on('error', reject)
    req.end(body)
  })
}

async function callProvider(provider: Provider, secret: string, endpoint: string, body?: unknown) {
  const base = provider.provider === 'custom_openai'
    ? customUrl(provider.base_url ?? '')
    : new URL(origins[provider.provider])
  base.pathname = base.pathname.replace(/\/?$/, '/')
  const url = new URL(endpoint, base)
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (provider.provider === 'gemini') headers['x-goog-api-key'] = secret
  else headers.Authorization = `Bearer ${secret}`
  const payload = body ? JSON.stringify(body) : undefined
  if (provider.provider === 'custom_openai') return requestCustom(url, headers, payload)
  const response = await fetch(url, {
    headers, method: payload ? 'POST' : 'GET', body: payload,
    redirect: 'error', signal: AbortSignal.timeout(10000),
  })
  const stream = response.body?.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let length = 0
  if (stream) {
    for (;;) {
      const { value, done } = await stream.read()
      if (done) break
      length += value.byteLength
      if (length > maxResponse) {
        await stream.cancel()
        throw new Error('response_too_large')
      }
      text += decoder.decode(value, { stream: true })
    }
    text += decoder.decode()
  }
  return { status: response.status, body: text, retry: response.headers.get('retry-after') }
}

export const providerImage = z.object({
  mime: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  data: z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/).max(1_600_000),
})
export type ProviderImage = z.infer<typeof providerImage>

type Status = 'ok' | 'invalid_key' | 'quota_exhausted' | 'no_vision' | 'error'
export type ProviderResult = {
  status: Status
  value: z.infer<typeof validitySchema> | null
  title?: string
  market?: string
  city?: string
  daily?: boolean
  retry?: number
}

function prompt(today: string) {
  return `Hoje é ${today} em America/Sao_Paulo. Analise a capa do encarte. Crie um título editorial novo, em português do Brasil, de 2 a 6 palavras e até 52 caracteres, como "Hortifruti da semana" ou "Sabores para a ceia". Não copie a manchete, o slogan ou a marca. Retorne SOMENTE JSON: {"title":"título curto","market":"nome do supermercado que publicou o encarte"|null,"city":"cidade explicitamente indicada"|null,"validity":{"valid_from":"YYYY-MM-DD"|null,"valid_until":"YYYY-MM-DD"|null,"confidence":0-1,"evidence":"trecho curto literal"}|null}. Nunca invente supermercado, cidade ou validade. Se houver várias cidades ou nenhuma indicada, use city null. Se a validade não estiver clara, use validity null.`
}

function notOk(status: Status): ProviderResult { return { status, value: null } }

export async function readProvider(provider: Provider, secret: string, image: ProviderImage, today: string): Promise<ProviderResult> {
  const model = provider.model
  if (!model || (provider.provider === 'openrouter' && !model.endsWith(':free'))) return notOk('error')
  try {
    const response = provider.provider === 'gemini'
      ? await callProvider(provider, secret, `models/${encodeURIComponent(model.replace(/^models\//, ''))}:generateContent`, {
        contents: [{ parts: [{ text: prompt(today) }, { inline_data: { mime_type: image.mime, data: image.data } }] }],
        generationConfig: { responseMimeType: 'application/json' },
      })
      : await callProvider(provider, secret, 'chat/completions', {
        model, max_tokens: 300, temperature: 0,
        messages: [{ role: 'user', content: [
          { type: 'text', text: prompt(today) },
          { type: 'image_url', image_url: { url: `data:${image.mime};base64,${image.data}` } },
        ] }],
      })
    if (response.status === 401 || response.status === 403 ||
      (response.status === 400 && /api_key_invalid|invalid.{0,20}api.{0,3}key/i.test(response.body))) return notOk('invalid_key')
    if (response.status === 429 || response.status === 402) {
      const daily = /per.day|daily|requests.per.day/i.test(response.body)
      return { ...notOk('quota_exhausted'), daily, retry: Number(response.retry) || 300 }
    }
    if (response.status >= 400 && /vision|image|multimodal/i.test(response.body)) return notOk('no_vision')
    if (response.status < 200 || response.status >= 300) return notOk('error')
    const result = z.object({
      candidates: z.array(z.object({ content: z.object({ parts: z.array(z.object({ text: z.string().optional() })) }) })).optional(),
      choices: z.array(z.object({ message: z.object({ content: z.string() }) })).optional(),
    }).parse(JSON.parse(response.body))
    const text = result.candidates?.[0]?.content.parts.find(part => part.text)?.text ?? result.choices?.[0]?.message.content ?? ''
    const data: unknown = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''))
    const metadata = z.object({ title: z.unknown(), market: z.unknown(), city: z.unknown(), validity: z.unknown() }).safeParse(data)
    if (!metadata.success) return notOk('error')
    const value = validitySchema.safeParse(metadata.data.validity === undefined ? data : metadata.data.validity)
    const title = typeof metadata.data.title === 'string' ? metadata.data.title.replace(/\s+/g, ' ').trim() : ''
    const shortTitle = title.length >= 4 && title.length <= 52 && title.split(' ').length <= 6 ? title : undefined
    if (!value.success && !shortTitle && metadata.data.validity !== null) return notOk('error')
    const label = z.string().trim().min(2).max(100)
    return { status: 'ok', value: value.data ?? null, title: shortTitle,
      market: label.safeParse(metadata.data.market).data, city: label.safeParse(metadata.data.city).data }
  } catch {
    return notOk('error')
  }
}

export async function listVisionModels(provider: Provider, secret: string) {
  const result = await callProvider(provider, secret, 'models')
  if (result.status < 200 || result.status >= 300) throw new Error('catalog_unavailable')
  const item = z.object({
    id: z.string().optional(), name: z.string().optional(), supportedGenerationMethods: z.array(z.string()).optional(),
    architecture: z.object({ input_modalities: z.array(z.string()).optional() }).optional(),
    capabilities: z.object({ vision: z.boolean().optional() }).optional(),
    input_modalities: z.array(z.string()).optional(),
  })
  const catalog = z.object({ models: z.array(item).optional(), data: z.array(item).optional() }).parse(JSON.parse(result.body))
  return (catalog.models ?? catalog.data ?? []).flatMap(entry => {
    const name = entry.id ?? entry.name?.replace(/^models\//, '')
    if (!name || (provider.provider === 'openrouter' && !name.endsWith(':free'))) return []
    const vision = entry.architecture?.input_modalities?.includes('image') ||
      entry.input_modalities?.includes('image') || entry.capabilities?.vision ||
      /vision|multimodal/i.test(name) ||
      (provider.provider === 'gemini' && name.startsWith('gemini-') && entry.supportedGenerationMethods?.includes('generateContent'))
    return vision ? [name] : []
  }).slice(0, 150)
}
