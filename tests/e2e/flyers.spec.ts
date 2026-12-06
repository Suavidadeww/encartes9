import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import sharp from 'sharp'
import { addDays, saoPauloDay } from '../../supabase/functions/_shared/validity'
import { mockSupabase, submitLogin } from './admin-session'

const marketId = '30000000-0000-4000-8000-000000000051'
const cityId = '10000000-0000-4000-8000-000000000051'
const categoryId = '20000000-0000-4000-8000-000000000051'
const flyerId = '40000000-0000-4000-8000-000000000051'
const fileId = '50000000-0000-4000-8000-000000000051'
const batchId = '60000000-0000-4000-8000-000000000051'
const start = saoPauloDay()
const until = addDays(start, 5)

async function openFlyers(page: Page, original?: Buffer, multipleMarkets = false, waitForUpload?: () => Promise<void>) {
  let record: Record<string, unknown> | null = null
  let completed = false
  let receivedOriginal = false
  await mockSupabase(page, 'owner')
  await page.route(/https:\/\/encarte-test\.supabase\.co\/(?:rest\/v1\/(?!rpc\/current_admin_role)|storage\/v1\/object|functions\/v1\/)/, async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, PUT, OPTIONS',
      'access-control-allow-headers': request.headers()['access-control-request-headers'] ?? '*',
      'access-control-expose-headers': 'Content-Range',
      'content-range': record ? '0-0/1' : '*/0',
    }
    if (request.method() === 'OPTIONS') { await route.fulfill({ status: 204, headers }); return }
    if (path.includes('/storage/v1/object/upload/sign/')) {
      if (path.endsWith('original.png') && original) receivedOriginal = Boolean(request.postDataBuffer()?.includes(original))
      await route.fulfill({ json: { Key: path }, headers }); return
    }
    const result = await (async () => {
      switch (path.split('/').at(-1)) {
        case 'flyer_alerts': return { expires_soon: 0, failed_purge: 0, ai_unavailable: false }
        case 'flyer_limits':
          return { image_mb: 15, pdf_mb: 50, max_pages: 40, max_validity_days: 45, default_validity_days: 7, require_manual_dates: false }
        case 'cities': return [{ id: cityId, name: 'São José', slug: 'sao-jose', active: true, state: 'SP', deleted_at: null }]
        case 'categories':
          expect(request.method()).toBe('GET')
          return [{ id: categoryId, name: 'Mercados', active: true, deleted_at: null }]
        case 'supermarkets': return [{ id: marketId, city_id: cityId, category_id: categoryId, name: 'Mercado teste', slug: 'mercado-teste', active: true, deleted_at: null },
          ...(multipleMarkets ? [{ id: '30000000-0000-4000-8000-000000000052', city_id: cityId, category_id: categoryId,
            name: 'Outro mercado', slug: 'outro-mercado', active: true, deleted_at: null }] : [])]
        case 'admin_dashboard': return { visitors: 0, visits: 0, views: 0, published: 0, scheduled: 0, expiring: 0, removed: 0, failed: 0, markets: 1, flyer_due: [] }
        case 'flyers':
          return record && request.headers()['accept']?.includes('object') ? record : record ? [record] : []
        case 'flyer_files':
          return completed ? [{ id: fileId, storage_path: 'flyers/original.png', mime_type: 'image/png', size_bytes: original?.length ?? 1,
            width: 1100, height: 400, page_count: 1, sort_order: 0, thumb_paths: { 480: 'flyers/thumb480.webp', 960: 'flyers/thumb960.webp' } }] : []
        case 'write_flyer': {
          const input = request.postDataJSON()
          expect(input.fields).toMatchObject({ category_id: categoryId, supermarket_id: marketId, valid_from: null, valid_until: until })
          record = {
            id: flyerId, city_id: cityId, supermarket_id: marketId, category_id: input.fields.category_id,
            title: input.fields.title, slug: input.fields.slug, description: null,
            status: input.operation === 'publish' ? 'published' : 'draft',
            updated_at: '2026-12-03T12:00:00+00:00', purge_token: null, purge_failed_at: null,
            validity_source: input.fields.validity_source, validity_confidence: input.fields.validity_confidence,
            validity_evidence: input.fields.validity_evidence, valid_from: input.fields.valid_from,
            valid_until: input.fields.valid_until,
          }
          return record
        }
        case 'flyer-upload': {
          const input = request.postDataJSON()
          if (input.action === 'prepare') {
            await waitForUpload?.()
            return {
              batchId,
              targets: [{ original: { path: 'flyers/original.png', token: 'test' },
                thumbs: { 480: { path: 'flyers/thumb480.webp', token: 'test' }, 960: { path: 'flyers/thumb960.webp', token: 'test' } } }],
            }
          }
          completed = true
          return { thumbnailFailures: 0 }
        }
        default: return null
      }
    })()
    await route.fulfill({ json: result, headers })
  })
  await page.goto('/admin/login')
  await submitLogin(page)
  await page.getByRole('link', { name: 'Adicionar encarte' }).click()
  return () => receivedOriginal
}

test('preserves uploaded bytes and publishes with dates entered by hand', async ({ page }) => {
  test.setTimeout(60000)
  const original = await sharp({ create: { width: 1100, height: 400, channels: 3, background: '#356653' } }).png().toBuffer()
  const analysisRequests: string[] = []
  page.on('request', request => {
    if (/extract-validity|ai-settings|tesseract|\/ocr\//.test(request.url())) analysisRequests.push(request.url())
  })
  const uploaded = await openFlyers(page, original)
  await page.locator('input[type=file]').setInputFiles({ name: 'encarte.png', mimeType: 'image/png', buffer: original })
  await expect(page.getByText('encarte.png')).toBeVisible()
  await expect(page.getByText('Detalhes opcionais')).toHaveCount(0)
  await expect(page.getByLabel('Disponível a partir de')).toHaveCount(0)
  await expect(page.getByRole('combobox')).toHaveCount(0)
  await expect(page.locator('input[type=file]')).not.toHaveAttribute('multiple', '')
  await page.getByRole('button', { name: 'Publicar encarte' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByLabel('Disponível até').fill(until)
  await page.getByRole('button', { name: 'Publicar encarte' }).click()
  const confirmation = page.getByRole('dialog')
  await expect(confirmation.getByText('Encarte de ofertas', { exact: true })).toBeVisible()
  await confirmation.getByRole('button', { name: 'Confirmar' }).click()
  await expect(page).toHaveURL(/\/sao-jose\/mercado\/mercado-teste$/)
  expect(uploaded()).toBe(true)
  expect(analysisRequests).toEqual([])
})

test('publishes two flyers with the same name and dates under different addresses', async ({ page }) => {
  const original = await sharp({ create: { width: 1100, height: 400, channels: 3, background: '#356653' } }).png().toBuffer()
  const newAddresses: string[] = []
  page.on('request', request => {
    if (!request.url().endsWith('/rpc/write_flyer')) return
    const input = request.postDataJSON()
    if (input.flyer_id === null) newAddresses.push(input.fields.slug)
  })
  let resumeUpload = () => {}
  const pendingUpload = new Promise<void>(resolve => { resumeUpload = resolve })
  await openFlyers(page, original, true, () => pendingUpload)
  for (let index = 0; index < 2; index++) {
    if (index) {
      await page.goto('/admin')
      await page.getByRole('link', { name: 'Adicionar encarte' }).click()
    }
    await page.getByLabel('Selecionar arquivo', { exact: true }).setInputFiles({ name: 'mercado-teste.png', mimeType: 'image/png', buffer: original })
    await expect(page.getByRole('combobox')).toHaveCount(0)
    await expect(page.locator('main header').getByText('Mercado teste · São José (SP)')).toBeVisible()
    await page.getByLabel('Disponível até').fill(until)
    await page.getByRole('button', { name: 'Publicar encarte' }).click()
    const confirmation = page.getByRole('dialog')
    await confirmation.getByRole('button', { name: 'Confirmar' }).click()
    if (!index) {
      await expect(confirmation.getByRole('progressbar', { name: 'Progresso da publicação' })).toBeVisible()
      await expect(confirmation.getByRole('status')).toHaveText('Preparando o envio…')
      resumeUpload()
    }
    await expect(page).toHaveURL(/\/sao-jose\/mercado\/mercado-teste$/)
  }
  expect(newAddresses).toHaveLength(2)
  expect(new Set(newAddresses).size).toBe(2)
  expect(newAddresses.every(value => value.startsWith(`mercado-teste-${until}-`))).toBe(true)
})

function pdfFixture() {
  const stream = '0 0 1 rg 30 30 140 220 re f'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] /Resources << >> /Contents 4 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((value, index) => {
    const offset = pdf.length
    pdf += `${index + 1} 0 obj\n${value}\nendobj\n`
    return offset
  })
  const trailer = pdf.length
  return Buffer.from(pdf + `xref\n0 5\n0000000000 65535 f \n${offsets.map(value => String(value).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${trailer}\n%%EOF\n`)
}

test('rejects a disguised file and previews a real PDF with the local worker', async ({ page }) => {
  await openFlyers(page)
  await page.locator('input[type=file]').setInputFiles({ name: 'encarte.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('fake') })
  await expect(page.getByText('Tipo de arquivo inválido em encarte.jpg.')).toBeVisible()
  await page.locator('input[type=file]').setInputFiles({ name: 'encarte.pdf', mimeType: 'application/pdf', buffer: pdfFixture() })
  await expect(page.getByText('encarte.pdf')).toBeVisible()
  await page.getByRole('button', { name: 'Prévia' }).click()
  await expect(page.getByRole('dialog').getByRole('img', { name: 'Encarte, página 1' })).toBeVisible()
})


test('uses the originating supermarket for a single file with a generic name', async ({ page }) => {
  const original = await sharp({ create: { width: 160, height: 240, channels: 3, background: '#356653' } }).png().toBuffer()
  await openFlyers(page, original, true)
  await page.getByLabel('Selecionar arquivo', { exact: true }).setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: original })
  await expect(page.getByRole('button', { name: 'Publicar encarte' })).toBeDisabled()
  await page.getByRole('link', { name: 'Abrir supermercados' }).click()
  await page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: /Mercado teste/i }) })
    .getByRole('link', { name: 'Adicionar encarte' }).click()
  await expect(page.locator('main header').getByText('Mercado teste · São José (SP)')).toBeVisible()
  const input = page.getByLabel('Selecionar arquivo', { exact: true })
  const dropped = await page.evaluateHandle(bytes => {
    const data = new DataTransfer()
    for (const name of ['foto.png', 'outro-mercado.png']) {
      data.items.add(new File([new Uint8Array(bytes)], name, { type: 'image/png' }))
    }
    return data
  }, Array.from(original))
  await input.dispatchEvent('drop', { dataTransfer: dropped })
  await expect(page.getByRole('alert')).toHaveText('Envie um encarte por vez, com a data de validade dele.')
  await input.setInputFiles({ name: 'outro-mercado.png', mimeType: 'image/png', buffer: original })
  await page.getByLabel('Disponível até').fill(until)
  await page.getByRole('button', { name: 'Publicar encarte' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Confirmar' }).click()
  await expect(page).toHaveURL(/\/sao-jose\/mercado\/mercado-teste$/)
})
