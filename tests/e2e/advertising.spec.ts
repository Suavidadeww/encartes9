import { expect, test } from '@playwright/test'
import type { BrowserContext, Page } from '@playwright/test'
import sharp from 'sharp'
import { mockSupabase, submitLogin } from './admin-session'
import { defaultAdConfig } from '../../src/features/ads/ad-config'

const api = 'https://encarte-test.supabase.co'
const campaignId = '81000000-0000-4000-8000-000000000001'
const advertiserId = '80000000-0000-4000-8000-000000000001'
const slotId = '83000000-0000-4000-8000-000000000001'
const now = '2026-12-03T15:00:00Z'
const png = () => sharp({ create: { width: 32, height: 20, channels: 3, background: '#eaaa22' } }).png().toBuffer()
const enabled = {
  ...defaultAdConfig, enabled: true, publisher_id: 'pub-0000000000000001', interval: 1,
  placements: defaultAdConfig.placements.map((item, index) => ({ ...item, enabled: true, slot_id: String(index + 1) })),
}

async function servePublicAds(page: Page, context: BrowserContext) {
  const visits: URL[] = []
  const scripts: string[] = []
  const image = await png()
  await page.clock.setFixedTime(new Date(now))
  await context.route(api + '/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }
    if (request.method() === 'OPTIONS') { await route.fulfill({ status: 204, headers }); return }
    switch (url.pathname.split('/').at(-1)) {
      case 'cities':
        await route.fulfill({ headers, json: [{
          id: '10000000-0000-4000-8000-000000000001', slug: 'castro', name: 'Castro', state: 'PR', is_default: true,
        }] })
        return
      case 'flyer_catalog_page':
        await route.fulfill({ headers, json: [1, 2, 3].map(index => ({
          id: '40000000-0000-4000-8000-00000000000' + index, slug: 'encarte-' + index,
          title: 'Encartes de teste ' + index, valid_until: '2026-12-09T00:00:00Z', city_slug: 'castro',
          supermarket_slug: 'mercado-teste', supermarket_name: 'Mercado Teste', category_name: null, page_count: 1,
          cover_id: null, cover_mime_type: null, cover_width: null, cover_height: null, thumbnail_480: null, thumbnail_960: null,
        })) })
        return
      case 'public_adsense': await route.fulfill({ headers, json: enabled }); return
      case 'public_ad_campaigns_v':
        await route.fulfill({ headers, json: [
          { id: campaignId, name: 'Empresa local', starts_at: now, ends_at: '2026-12-09T00:00:00Z', position: 'after_categories' },
          { id: '81000000-0000-4000-8000-000000000009', name: 'Empresa vencida', starts_at: '2026-11-20T00:00:00Z',
            ends_at: '2026-12-02T00:00:00Z', position: 'after_categories' },
        ] })
        return
      case 'public-ad':
        if (url.searchParams.get('action') === 'click') {
          visits.push(url)
          await route.fulfill({ status: 302, headers: { location: 'https://destination.test/' } })
        } else {
          await route.fulfill({ status: 200, contentType: 'image/png', body: image })
        }
        return
      default: await route.fulfill({ headers, json: [] })
    }
  })
  await context.route('https://destination.test/', route => route.fulfill({ body: 'Destino' }))
  await context.route('https://pagead2.googlesyndication.com/**', route => {
    scripts.push(route.request().url())
    return route.fulfill({ contentType: 'application/javascript', body: 'window.adsbygoogle = window.adsbygoogle || []' })
  })
  return { visits, scripts }
}

test('gates Google requests, stores preferences and allows withdrawal from the footer', async ({ page, context }) => {
  const { visits, scripts } = await servePublicAds(page, context)
  await page.goto('/')
  const notice = page.getByRole('region', { name: 'Escolhas de privacidade' })
  await expect(notice).toBeVisible()
  const sponsor = page.getByRole('link', { name: 'Empresa local' })
  await expect(sponsor).toHaveAttribute('rel', 'sponsored noopener')
  await page.setViewportSize({ width: 390, height: 844 })
  const banner = sponsor.getByRole('img')
  await expect.poll(() => banner.evaluate((image: HTMLImageElement) => image.currentSrc && new URL(image.currentSrc).searchParams.get('action'))).toBe('mobile')
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect.poll(() => banner.evaluate((image: HTMLImageElement) => image.currentSrc && new URL(image.currentSrc).searchParams.get('action'))).toBe('desktop')
  await expect(page.getByRole('link', { name: 'Empresa vencida' })).toHaveCount(0)
  expect(scripts).toHaveLength(0)
  await notice.getByRole('button', { name: 'Recusar' }).click()
  await page.reload()
  await expect(sponsor).toBeVisible()
  await expect(notice).toHaveCount(0)
  expect(scripts).toHaveLength(0)
  const popup = page.waitForEvent('popup')
  await sponsor.click()
  await (await popup).close()
  expect(visits[0].searchParams.has('session')).toBe(false)

  const footer = page.getByRole('button', { name: 'Preferências de privacidade' })
  await footer.click()
  const dialog = page.getByRole('dialog', { name: 'Preferências de privacidade' })
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(footer).toBeFocused()
  await footer.click()
  await dialog.getByRole('checkbox', { name: /Anúncios do Google/ }).check()
  await dialog.getByRole('checkbox', { name: /Cliques em patrocinadores/ }).check()
  await dialog.getByRole('button', { name: 'Salvar escolhas' }).click()
  await expect(page.getByRole('complementary', { name: 'Publicidade', exact: true })).toHaveCount(2)
  await expect(page.locator('.public-grid').getByRole('complementary', { name: 'Publicidade' })).toHaveCount(0)
  await expect.poll(() => scripts.length).toBe(1)
  expect(scripts[0]).toContain('client=ca-pub-0000000000000001')
  const measuredPopup = page.waitForEvent('popup')
  await sponsor.click()
  await (await measuredPopup).close()
  expect(visits[1].searchParams.get('session')).toMatch(/^[a-f0-9-]{36}$/)

  await footer.click()
  await dialog.getByRole('checkbox', { name: /Anúncios do Google/ }).uncheck()
  await dialog.getByRole('checkbox', { name: /Cliques em patrocinadores/ }).uncheck()
  const reloaded = page.waitForEvent('load')
  await dialog.getByRole('button', { name: 'Salvar escolhas' }).click()
  await reloaded
  await expect(sponsor).toBeVisible()
  await expect(page.locator('script[data-encarte-adsense]')).toHaveCount(0)
  expect(scripts).toHaveLength(1)
  expect(await page.evaluate(() => sessionStorage.getItem('encarte.patrocinio.sessao'))).toBeNull()
})

test('lets an owner configure the publisher and individual slots', async ({ page }) => {
  await mockSupabase(page, 'owner')
  let saved: unknown = null
  await page.route(/\/rest\/v1\/(?:site_settings|ad_slots)\?/, async route => {
    const request = route.request()
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS' }
    if (request.method() === 'OPTIONS') { await route.fulfill({ status: 204, headers }); return }
    if (new URL(request.url()).pathname.endsWith('/ad_slots')) {
      await route.fulfill({ headers, json: [] })
      return
    }
    if (request.method() === 'POST') {
      saved = request.postDataJSON().value
      await route.fulfill({ headers, json: { updated_at: now } })
      return
    }
    await route.fulfill({ headers, json: saved ? [{ updated_at: now, value: saved }] : [] })
  })
  await page.goto('/admin/login')
  await submitLogin(page)
  await page.getByRole('link', { name: 'Publicidade', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Ativar Google AdSense' }).check()
  await page.getByLabel('Publisher ID').fill('ca-pub-0000000000000001')
  const slot = page.getByRole('group', { name: 'Entre os encartes', exact: true })
  await slot.getByRole('checkbox', { name: 'Ativar espaço' }).check()
  await slot.getByLabel('ID numérico do bloco').fill('12345')
  await page.getByRole('button', { name: 'Salvar AdSense' }).click()
  await expect(page.getByText('Configuração salva.')).toBeVisible()
  expect(saved).toMatchObject({ enabled: true, publisher_id: 'pub-0000000000000001',
    placements: expect.arrayContaining([{ position: 'between_flyers', enabled: true, slot_id: '12345' }]) })
})

test('creates a campaign with both formats, pauses and archives it, and reads the audit history', async ({ page }) => {
  await mockSupabase(page, 'owner')
  const timestamp = { created_at: now, updated_at: now, deleted_at: null }
  const slots = [{ id: slotId, kind: 'sponsored', position: 'footer', enabled: true, ...timestamp }]
  let advertiser: Record<string, unknown> | undefined
  let campaign: Record<string, unknown> | undefined
  await page.route(/(?:\/rest\/v1\/(?:advertisers|ad_campaigns|ad_slots|admin_logs)\?|\/rest\/v1\/rpc\/campaign_click_total$|\/functions\/v1\/ad-campaign-save$)/, async route => {
    const request = route.request()
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*',
      'access-control-expose-headers': 'content-range', 'access-control-allow-methods': 'GET, POST, PATCH, HEAD, OPTIONS' }
    const method = request.method()
    if (method === 'OPTIONS') { await route.fulfill({ status: 204, headers }); return }
    const resource = new URL(request.url()).pathname.split('/').at(-1)
    switch (resource) {
      case 'advertisers':
        if (method === 'POST') advertiser = { ...request.postDataJSON(), ...timestamp, id: advertiserId }
        await route.fulfill({ headers, json: method === 'POST' ? { id: advertiserId } : advertiser ? [advertiser] : [] })
        return
      case 'ad_slots': await route.fulfill({ headers, json: slots }); return
      case 'ad-campaign-save': {
        const data = request.postDataJSON()
        expect(data.mobile).toMatch(/^iVBORw0KGgo/)
        expect(data.desktop).toMatch(/^iVBORw0KGgo/)
        expect(data.fields).toMatchObject({ advertiser_id: advertiserId, slot_id: slotId, contracted_value_cents: 22599 })
        campaign = { ...data.fields, ...timestamp, id: campaignId, mobile_banner_path: 'm.png', desktop_banner_path: 'd.png' }
        await route.fulfill({ headers, json: { id: campaignId } })
        return
      }
      case 'ad_campaigns':
        if (method === 'PATCH') campaign = { ...campaign, ...request.postDataJSON() }
        await route.fulfill({ headers, json: method === 'PATCH' ? { id: campaignId } : campaign ? [campaign] : [] })
        return
      case 'campaign_click_total':
        await route.fulfill({ headers, json: 3 })
        return
      case 'admin_logs':
        await route.fulfill({ headers, json: [{ id: 'audit', action: 'insert', created_at: now }] })
        return
      default: await route.abort()
    }
  })
  await page.goto('/admin/login')
  await submitLogin(page)
  await page.getByRole('link', { name: 'Anunciantes e campanhas' }).click()
  await page.getByRole('button', { name: 'Novo anunciante' }).click()
  let dialog = page.getByRole('dialog', { name: 'Novo anunciante' })
  await dialog.getByLabel('Nome', { exact: true }).fill('Mercado Teste')
  await dialog.getByLabel('E-mail').fill('contato@example.test')
  await dialog.getByRole('button', { name: 'Salvar' }).click()
  await expect(dialog).toHaveCount(0)

  await page.getByRole('button', { name: 'Nova campanha' }).click()
  dialog = page.getByRole('dialog', { name: 'Nova campanha' })
  await dialog.getByLabel('Nome', { exact: true }).fill('Campanha de dezembro')
  await dialog.getByLabel('Anunciante').selectOption(advertiserId)
  await dialog.getByLabel('Posição').selectOption(slotId)
  await dialog.getByLabel('Link de destino').fill('https://destination.test/oferta')
  await dialog.getByLabel('Início (São Paulo)').fill('2026-12-03T08:00')
  await dialog.getByLabel('Término (São Paulo)').fill('2030-12-03T18:00')
  await dialog.getByLabel('Valor contratado (R$)').fill('225,99')
  await dialog.getByRole('combobox', { name: 'Status', exact: true }).selectOption('active')
  const file = { name: 'banner.png', mimeType: 'image/png', buffer: await png() }
  await dialog.getByLabel('Celular').setInputFiles(file)
  await dialog.getByLabel('Computador').setInputFiles(file)
  await dialog.getByRole('button', { name: 'Salvar' }).click()
  await expect(dialog).toHaveCount(0)
  await page.getByRole('button', { name: /Pausar Campanha de dezembro/ }).click()
  await expect(page.getByText(/Pausada.*Mercado Teste/)).toBeVisible()
  await page.getByRole('button', { name: /Histórico e cliques de Campanha de dezembro/ }).click()
  await expect(page.getByText('Cliques contabilizados: 3')).toBeVisible()
  await expect(page.getByText('Campanha criada')).toBeVisible()
  await page.getByRole('button', { name: 'Fechar', exact: true }).click()
  await page.getByRole('button', { name: /Arquivar Campanha de dezembro/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Arquivar', exact: true }).click()
  await expect(page.getByRole('button', { name: /Histórico e cliques de Campanha de dezembro/ })).toHaveCount(0)
  await page.getByLabel('Mostrar arquivados').check()
  await expect(page.getByRole('button', { name: /Histórico e cliques de Campanha de dezembro/ })).toBeVisible()
})

test('keeps both advertising routes restricted to the owner', async ({ page }) => {
  await mockSupabase(page, 'editor')
  await page.goto('/admin/login')
  await submitLogin(page)
  await expect(page.getByText('Perfil editor')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Publicidade', exact: true })).toHaveCount(0)
  await page.goto('/admin/publicidade')
  await expect(page.getByRole('heading', { name: 'Acesso restrito' })).toBeVisible()
  await page.goto('/admin/campanhas')
  await expect(page.getByRole('heading', { name: 'Acesso restrito' })).toBeVisible()
})

