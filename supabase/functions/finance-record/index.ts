import { z } from 'npm:zod@4.6.7'
import { endpoint, readJson, RequestError, requireAdmin } from '../_shared/http.ts'
import { detectFlyerMime, extensions } from '../_shared/file-signature.ts'

const maxReceipt = 8 * 1024 * 1024
const uuid = z.uuid()
const fields = z.object({
  supermarket_id: uuid.nullable(), advertiser_id: uuid.nullable(),
  subscription_id: uuid.nullable(), campaign_id: uuid.nullable(),
  value_cents: z.number().int().min(1).max(2_147_483_647),
  due_on: z.iso.date(), received_on: z.iso.date().nullable(),
  payment_method: z.string().trim().max(80).nullable(), notes: z.string().trim().max(2000).nullable(),
  status: z.enum(['pending', 'paid', 'cancelled']),
})
const payloadSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('receipt'), id: uuid }),
  z.object({
    action: z.literal('save'), id: uuid.nullable(), version: z.iso.datetime({ offset: true }).nullable(),
    fields, receipt: z.string().min(1).max(Math.ceil(maxReceipt * 4 / 3) + 4).optional(), remove_receipt: z.boolean(),
  }),
])

function decodeReceipt(encoded: string) {
  try {
    const data = Uint8Array.fromBase64(encoded)
    const mime = detectFlyerMime(data)
    if (mime && data.length <= maxReceipt) return { data, mime }
  } catch { /* All unsupported files use the same message. */ }
  throw new RequestError(400, 'Use um comprovante PDF, JPEG, PNG ou WebP de até 8 MB.')
}

Deno.serve(endpoint(async request => {
  const { scoped, service } = await requireAdmin(request, true)
  const parsed = payloadSchema.safeParse(await readJson(request, Math.ceil(maxReceipt * 4 / 3) + 8192))
  if (!parsed.success) throw new RequestError(400, 'Confira os campos e o comprovante do lançamento.')
  const input = parsed.data
  const bucket = service.storage.from('receipts')
  let current: { updated_at: string; receipt_path: string | null } | null = null
  if (input.id) {
    const { data, error } = await scoped.from('financial_records').select('updated_at,receipt_path')
      .eq('id', input.id).is('deleted_at', null).maybeSingle()
    if (error) throw error
    if (!data) throw new RequestError(404, 'Lançamento não encontrado.')
    current = data
  }

  if (input.action === 'receipt') {
    if (!current?.receipt_path) throw new RequestError(404, 'O lançamento não tem comprovante.')
    const { data, error } = await bucket.createSignedUrl(current.receipt_path, 60)
    if (error || !data?.signedUrl) throw new RequestError(404, 'Comprovante indisponível.')
    const configuredOrigin = Deno.env.get('ENCARTE_RECEIPT_PUBLIC_URL')
    if (!configuredOrigin) return { url: data.signedUrl }
    const origin = new URL(configuredOrigin)
    const signed = new URL(data.signedUrl)
    if (!['https:', 'http:'].includes(origin.protocol) || origin.username || origin.password) {
      throw new RequestError(500, 'A origem pública dos comprovantes precisa ser configurada.')
    }
    origin.pathname = signed.pathname
    origin.search = signed.search
    origin.hash = ''
    return { url: origin.href }
  }

  if (current && current.updated_at !== input.version) throw new RequestError(409, 'O lançamento mudou. Reabra antes de salvar.')
  if (input.fields.status === 'paid' && !input.fields.received_on) {
    throw new RequestError(400, 'Informe a data em que o valor foi recebido.')
  }
  if (input.remove_receipt && input.receipt) throw new RequestError(400, 'Escolha substituir ou remover o comprovante.')
  const id = input.id ?? crypto.randomUUID()
  const oldPath = current?.receipt_path ?? null
  let path = input.remove_receipt ? null : oldPath
  let uploaded: string | undefined
  let mayHaveCommitted = false
  try {
    if (input.receipt) {
      const image = decodeReceipt(input.receipt)
      const newPath = id + '/' + crypto.randomUUID() + '.' + extensions[image.mime]
      const { error } = await bucket.upload(newPath, image.data, { contentType: image.mime, cacheControl: '0' })
      if (error) throw new RequestError(503, 'Não foi possível armazenar o comprovante.')
      uploaded = newPath
      path = newPath
    }
    const row = {
      ...input.fields,
      received_on: input.fields.status === 'paid' ? input.fields.received_on : null,
      receipt_path: path,
    }
    const query = current
      ? scoped.from('financial_records').update(row).eq('id', id).eq('updated_at', current.updated_at).is('deleted_at', null)
      : scoped.from('financial_records').insert({ ...row, id })
    mayHaveCommitted = true
    const { data, error } = await query.select('id').maybeSingle()
    if (error) {
      if (/^[0-9A-Z]{5}$/.test(error.code)) mayHaveCommitted = false
      if (error.message === 'invalid_finance_reference' || error.code === '23503') {
        throw new RequestError(400, 'Confira o vínculo do lançamento com a empresa, assinatura ou campanha.')
      }
      throw error
    }
    if (!data) {
      mayHaveCommitted = false
      throw new RequestError(409, 'O lançamento mudou. Reabra antes de salvar.')
    }
  } catch (error) {
    if (uploaded && !mayHaveCommitted) await bucket.remove([uploaded]).catch(() => undefined)
    throw error
  }

  if (oldPath && oldPath !== path && oldPath.startsWith(id + '/')) await bucket.remove([oldPath]).catch(() => undefined)
  return { id }
}))

