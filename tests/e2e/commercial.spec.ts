import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { mockSupabase, submitLogin } from './admin-session'
import type { FinanceRecord, Plan, Subscription } from '../../src/features/commercial/types'

const market = '93000000-0000-4000-8000-000000000001'
const planId = '95000000-0000-4000-8000-000000000002'
const subId = '95000000-0000-4000-8000-000000000003'
const financeId = '96000000-0000-4000-8000-000000000001'
const stamp = '2026-12-03T12:00:00Z'

async function mockCommercial(page: Page) {
  await mockSupabase(page, 'owner')
  const plans: Plan[] = [
    { id: '95000000-0000-4000-8000-000000000001', name: 'Gratuito', slug: 'gratuito', price_cents: 0, billing_period: 'monthly',
      benefits: {}, active: true, max_active_flyers: 5, deleted_at: null, updated_at: stamp },
    { id: planId, name: 'Destaque', slug: 'destaque', price_cents: 0, billing_period: 'monthly',
      benefits: { commercial_page: true, home_featured: true }, active: false, max_active_flyers: 20, deleted_at: null, updated_at: stamp },
  ]
  let row: FinanceRecord | undefined
  let subscription: Subscription | undefined
  const calls: string[] = []
  await page.route(/(?:\/rest\/v1\/(?:plans|subscriptions|supermarkets|advertisers|ad_campaigns|financial_records_v|admin_logs)\?|\/rest\/v1\/rpc\/write_subscription$|\/functions\/v1\/finance-record$)/, async route => {
    const request = route.request()
    const method = request.method()
    const url = new URL(request.url())
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*',
      'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS' }
    if (method === 'OPTIONS') { await route.fulfill({ status: 204, headers }); return }
    const reply = async (json: unknown) => { await route.fulfill({ headers, json }) }
    switch (url.pathname.split('/').at(-1)) {
      case 'plans':
        if (method === 'PATCH') {
          plans[1] = { ...plans[1], ...request.postDataJSON() }
          await reply({ id: planId })
        } else await reply(plans)
        return
      case 'supermarkets': await reply([{ id: market, name: 'Mercado Teste', active: true, deleted_at: null }]); return
      case 'subscriptions': await reply(subscription ? [subscription] : []); return
      case 'write_subscription': {
        const payload = request.postDataJSON()
        calls.push(payload.operation)
        if (payload.operation === 'save') {
          expect(payload.fields.plan_id).toBe(planId)
          expect(payload.fields.starts_on).toBe('2026-12-01')
          expect(payload.fields.ends_on).toBe('2030-12-03')
          subscription = { id: subId, ...payload.fields, starts_at: '2026-12-01T03:00:00Z',
            ends_at: '2030-12-04T03:00:00Z', status: 'pending', approved_by: null, approved_at: null, updated_at: stamp }
        } else if (subscription && payload.operation === 'approve') {
          expect(payload.target).toBe(subId)
          subscription = { ...subscription, status: 'active', approved_at: stamp }
        }
        await reply(subId)
        return
      }
      case 'finance-record': {
        const payload = request.postDataJSON()
        if (payload.action === 'receipt') {
          expect(payload.id).toBe(financeId)
          await reply({ url: 'https://signed.test/receipt.pdf?token=temporary' })
          return
        }
        if (payload.id === null) expect(payload.receipt).toMatch(/^JVBERi0/)
        row = { ...payload.fields, id: financeId, receipt_path: financeId + '/receipt.pdf', created_at: stamp, updated_at: stamp }
        await reply({ id: financeId })
        return
      }
      case 'financial_records_v': {
        const status = row?.status === 'pending' ? 'overdue' : row?.status
        const matching = !url.searchParams.has('status') || url.searchParams.get('status') === 'eq.' + status
        await reply(row && matching ? [{ ...row, status }] : [])
        return
      }
      case 'admin_logs':
        await reply([{ id: 'event', action: 'update', created_at: stamp, before_data: { status: 'pending' }, after_data: { status: 'paid' } }])
        return
      default: await reply([])
    }
  })
  return { calls }
}

test('edits a plan and requires a separate owner approval for a subscription', async ({ page }) => {
  const { calls } = await mockCommercial(page)
  await page.goto('/admin/login')
  await submitLogin(page)
  await page.getByRole('link', { name: 'Planos', exact: true }).click()
  await page.getByRole('button', { name: 'Editar Destaque' }).click()
  const edit = page.getByRole('dialog', { name: 'Editar plano' })
  await edit.getByLabel('Preço (R$)').fill('149,90')
  await edit.getByRole('checkbox', { name: 'Plano ativo' }).check()
  await edit.getByRole('button', { name: 'Salvar' }).click()
  await expect(page.getByText('Plano salvo.')).toBeVisible()
  await expect(page.getByText(/149,90/)).toBeVisible()
  await page.getByRole('link', { name: 'Assinaturas' }).click()
  await page.getByRole('button', { name: 'Nova assinatura' }).click()
  const create = page.getByRole('dialog', { name: 'Nova assinatura' })
  await create.getByRole('combobox', { name: 'Supermercado' }).selectOption(market)
  await create.getByRole('combobox', { name: 'Plano', exact: true }).selectOption(planId)
  await create.getByLabel('Início (São Paulo)').fill('2026-12-01')
  await create.getByLabel('Último dia de vigência').fill('2030-12-03')
  await create.getByLabel('Texto da página comercial').fill('Promoções e serviços locais.')
  await create.getByRole('button', { name: 'Salvar' }).click()
  await expect(page.getByText(/Aguardando aprovação/)).toBeVisible()
  expect(calls).toEqual(['save'])
  await page.getByRole('button', { name: 'Aprovar', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: 'Aprovar' })
  await confirm.getByRole('button', { name: 'Aprovar', exact: true }).click()
  await expect(page.getByText('Assinatura aprovada.')).toBeVisible()
  await expect(page.getByText(/^Ativa ·/)).toBeVisible()
  expect(calls).toEqual(['save', 'approve'])
})

test('registers a manual payment, requests a signed receipt and exports filtered CSV', async ({ page }) => {
  await mockCommercial(page)
  await page.goto('/admin/login')
  await submitLogin(page)
  await page.getByRole('link', { name: 'Financeiro' }).click()
  await page.getByRole('button', { name: 'Novo lançamento' }).click()
  const create = page.getByRole('dialog', { name: 'Novo lançamento' })
  await create.getByRole('combobox', { name: 'Supermercado', exact: true }).selectOption(market)
  await create.getByLabel('Valor (R$)').fill('128,50')
  await create.getByLabel('Vencimento').fill('2026-12-02')
  await create.getByLabel('Observações').fill('=1+1')
  await create.getByLabel(/Comprovante/).setInputFiles({
    name: 'comprovante.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n% public test bytes\n'),
  })
  await create.getByRole('button', { name: 'Salvar' }).click()
  await expect(page.getByText(/Vencido · Vence/)).toBeVisible()
  await page.getByRole('button', { name: 'Registrar recebimento' }).click()
  const receive = page.getByRole('dialog', { name: 'Registrar recebimento' })
  await receive.getByLabel('Data de recebimento').fill('2026-12-03')
  await receive.getByRole('combobox', { name: 'Forma de pagamento informada' }).selectOption('Pix')
  await receive.getByRole('button', { name: 'Registrar', exact: true }).click()
  await expect(page.getByText('Recebimento registrado.')).toBeVisible()

  await page.getByRole('button', { name: 'Comprovante', exact: true }).click()
  const receipt = page.getByRole('dialog', { name: 'Comprovante' })
  await expect(receipt.getByRole('link', { name: 'Abrir arquivo' })).toHaveAttribute('href', /^https:\/\/signed.test\/receipt.pdf\?token=/)
  await receipt.getByRole('button', { name: 'Fechar' }).click()
  await page.getByRole('button', { name: 'Histórico' }).click()
  await expect(page.getByText('Situação alterada para Recebido')).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).click()

  const filter = page.getByRole('combobox', { name: 'Status', exact: true })
  await filter.selectOption('pending')
  await page.getByRole('button', { name: 'Filtrar' }).click()
  await expect(page.getByText('Nenhum lançamento neste período.')).toBeVisible()
  await filter.selectOption('paid')
  await page.getByRole('button', { name: 'Filtrar' }).click()
  await expect(page.getByText(/Recebido · Vence/)).toBeVisible()
  const pendingDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Exportar CSV' }).click()
  const download = await pendingDownload
  expect(download.suggestedFilename()).toBe('encarte-financeiro.csv')
  const spreadsheet = await readFile((await download.path())!, 'utf8')
  expect(spreadsheet).toContain('"128,50"')
  expect(spreadsheet).toContain('"\'=1+1"')
})

test('blocks editors from plans, subscriptions and finance', async ({ page }) => {
  await mockSupabase(page, 'editor')
  await page.goto('/admin/login')
  await submitLogin(page)
  await expect(page.getByText('Perfil editor')).toBeVisible()
  for (const resource of ['planos', 'assinaturas', 'financeiro']) {
    await page.goto('/admin/' + resource)
    await expect(page.getByRole('heading', { name: 'Acesso restrito' })).toBeVisible()
  }
})


test.describe('public commercial profile', () => {
  // This test changes the mocked API response across a reload.
  test.use({ serviceWorkers: 'block' })

  test('shows commercial profile only while the public plan benefit is available', async ({ page }) => {
    let enabled = false
    await page.route('https://encarte-test.supabase.co/**', async route => {
      const url = new URL(route.request().url())
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }
      if (route.request().method() === 'OPTIONS') { await route.fulfill({ headers, status: 204 }); return }
      switch (url.pathname.split('/').at(-1)) {
        case 'public_supermarkets_v':
          await route.fulfill({ headers, json: [{ id: market, name: 'Mercado Teste', slug: 'mercado-teste', city_slug: 'castro',
            city_name: 'Castro', state: 'PR', address: null, phone: null, whatsapp: null, website_url: null, description: null }] })
          return
        case 'public_market_commercial':
          expect(url.searchParams.get('target')).toBe(market)
          await route.fulfill({ headers, json: enabled ? { commercial_page: true, commercial_text: 'Serviços do Mercado Teste' } : null })
          return
        case 'public_adsense': await route.fulfill({ headers, json: null }); return
        default: await route.fulfill({ headers, json: [] })
      }
    })
    const pathname = '/castro/mercado/mercado-teste'
    const profile = page.getByRole('heading', { name: 'Página comercial' })
    const first = page.waitForResponse(response => response.url().includes('/rpc/public_market_commercial'))
    await page.goto(pathname)
    await first
    await expect(profile).toHaveCount(0)
    enabled = true
    await page.reload()
    await expect(profile).toBeVisible()
    await expect(page.getByText('Serviços do Mercado Teste')).toBeVisible()
  })
})
