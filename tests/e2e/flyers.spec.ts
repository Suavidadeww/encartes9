import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import sharp from 'sharp'
import { addDays, saoPauloDay } from '../../supabase/functions/_shared/validity'
import { mockSupabase, submitLogin } from './admin-session'

const marketId = '30000000-0000-4000-8000-000000000051'
const cityId = '10000000-0000-4000-8000-000000000051'
const categoryId = '20000000-0000-4000-8000-000000000051'
const seasonalId = '20000000-0000-4000-8000-000000000052'
const flyerId = '40000000-0000-4000-8000-000000000051'
const fileId = '50000000-0000-4000-8000-000000000051'
const batchId = '60000000-0000-4000-8000-000000000051'
const start = saoPauloDay()
const until = addDays(start, 5)
const formatted = (day: string) => day.split('-').reverse().join('/')

async function openFlyers(page: Page, original?: Buffer, suggestedTitle?: string) {
  let record: Record<string, unknown> | null = null
  let completed = false
  let receivedOriginal = false
  let seasonal = false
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
    const result = (() => {
      switch (path.split('/').at(-1)) {
        case 'flyer_alerts': return { expires_soon: 0, failed_purge: 0, ai_unavailable: false }
        case 'flyer_limits':
          return { image_mb: 15, pdf_mb: 50, max_pages: 40, max_validity_days: 45, default_validity_days: 7, require_manual_dates: false }
        case 'cities': return [{ id: cityId, name: 'São José', slug: 'sao-jose', active: true, state: 'SP', deleted_at: null }]
        case 'categories': {
          if (request.method() === 'POST') {
            expect(request.postDataJSON()).toMatchObject({ slug: 'hortifruti' })
            seasonal = true
            return { id: seasonalId }
          }
          return [{ id: categoryId, name: 'Mercados', active: true, deleted_at: null },
            ...(seasonal ? [{ id: seasonalId, name: 'Hortifrúti', slug: 'hortifruti', active: true, deleted_at: null }] : [])]
        }
        case 'supermarkets': return [{ id: marketId, city_id: cityId, category_id: categoryId, name: 'Mercado teste', slug: 'mercado-teste', active: true, deleted_at: null },
          ...(suggestedTitle ? [{ id: '30000000-0000-4000-8000-000000000052', city_id: cityId, category_id: categoryId,
            name: 'Outro mercado', slug: 'outro-mercado', active: true, deleted_at: null }] : [])]
        case 'admin_dashboard': return { visitors: 0, visits: 0, views: 0, published: 0, scheduled: 0, expiring: 0, removed: 0, failed: 0, markets: 1, flyer_due: [] }
        case 'flyers':
          return record && request.headers()['accept']?.includes('object') ? record : record ? [record] : []
        case 'flyer_files':
          return completed ? [{ id: fileId, storage_path: 'flyers/original.png', mime_type: 'image/png', size_bytes: original?.length ?? 1,
            width: 1100, height: 400, page_count: 1, sort_order: 0, thumb_paths: { 480: 'flyers/thumb480.webp', 960: 'flyers/thumb960.webp' } }] : []
        case 'write_flyer': {
          const input = request.postDataJSON()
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
          if (input.action === 'prepare') return {
            batchId,
            targets: [{ original: { path: 'flyers/original.png', token: 'test' },
              thumbs: { 480: { path: 'flyers/thumb480.webp', token: 'test' }, 960: { path: 'flyers/thumb960.webp', token: 'test' } } }],
          }
          completed = true
          return { thumbnailFailures: 0 }
        }
        case 'extract-validity': return { title: suggestedTitle, market: suggestedTitle ? 'Mercado teste' : undefined, validity: null }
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

test('preserves uploaded bytes, falls back to local OCR and publishes confirmed validity', async ({ page }) => {
  test.setTimeout(60000)
  const original = await sharp(Buffer.from(`<svg width="1100" height="400" xmlns="http://www.w3.org/2000/svg"><rect width="1100" height="400" fill="white"/><text x="35" y="86" font-family="Arial" font-size="58" fill="black" font-weight="bold">FEIRA DE DEZEMBRO</text><text x="35" y="285" font-family="Arial" font-size="45" fill="black" font-weight="bold">VALIDO DE ${formatted(start)} A ${formatted(until)}</text></svg>`)).png().toBuffer()
  const uploaded = await openFlyers(page, original)
  await page.locator('input[type=file]').setInputFiles({ name: 'encarte.png', mimeType: 'image/png', buffer: original })
  await expect(page.getByText('encarte.png')).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Título' })).toHaveValue('FEIRA DE DEZEMBRO', { timeout: 20000 })
  await expect(page.getByLabel('Data de início')).toHaveValue(start)
  await expect(page.getByLabel('Válido até')).toHaveValue(until)
  await expect(page.getByRole('combobox', { name: 'Supermercado' })).toHaveValue(marketId)
  await expect(page.getByRole('combobox', { name: 'Categoria' })).toHaveValue(categoryId)
  await expect(page.getByText(/OCR local ·/)).toBeVisible()
  await page.getByRole('button', { name: 'Salvar encarte' }).click()
  await expect(page.getByText('Originais e miniaturas salvos.')).toBeVisible()
  expect(uploaded()).toBe(true)
  await page.getByRole('button', { name: 'Publicar agora' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Confirmar' }).click()
  await expect(page.getByText('Encarte publicado.')).toBeVisible()
})

test('uses the generated title, creates the category and opens the market after publishing', async ({ page }) => {
  const original = await sharp(Buffer.from(`<svg width="1100" height="380" xmlns="http://www.w3.org/2000/svg"><rect width="1100" height="380" fill="white"/><text x="35" y="90" font-size="55">OFERTAS DA SEMANA</text><text x="35" y="285" font-size="48">VALIDO DE ${formatted(start)} A ${formatted(until)}</text></svg>`)).png().toBuffer()
  await openFlyers(page, original, 'Hortifruti da semana')
  await page.getByLabel('Selecionar arquivos').setInputFiles({ name: 'encarte.png', mimeType: 'image/png', buffer: original })
  await expect(page.getByRole('textbox', { name: 'Título' })).toHaveValue('Hortifruti da semana', { timeout: 20000 })
  await expect(page.getByLabel('Válido até')).toHaveValue(until)
  await expect(page.getByRole('combobox', { name: 'Supermercado' })).toHaveValue(marketId)
  await expect(page.getByRole('combobox', { name: 'Categoria' })).toHaveValue('auto-category')
  await page.getByRole('button', { name: 'Enviar, publicar e ver supermercado' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Confirmar' }).click()
  await expect(page).toHaveURL(/\/sao-jose\/mercado\/mercado-teste$/)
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
