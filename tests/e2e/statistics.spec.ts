import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { mockSupabase, submitLogin } from './admin-session'

const city = 'a1000000-0000-4000-8000-000000000001'
const flyer = 'a4000000-0000-4000-8000-000000000001'
const time = '2026-12-03T16:00:00Z'
const validity = '2026-12-08T23:59:59-03:00'
const dashboard = {
  visitors: 5, visits: 7, views: 3, published: 2, scheduled: 1, expiring: 1, removed: 4, failed: 0, markets: 2,
  flyer_due: [{ id: flyer, name: 'Feira de dezembro', due: validity }],
}
const report = {
  total: { visitors: 5, visits: 7, views: 3, clicks: 2 },
  series: [{ period: '2026-12-03', visitors: 5, visits: 7, views: 3, clicks: 2 }],
  markets: [{ name: 'Mercado Centro', city: 'Castro', total: 3 }],
  flyers: [{ name: 'Feira de dezembro', market: 'Mercado Centro', total: 3 }],
  campaigns: [{ name: 'Campanha de dezembro', total: 2 }], sources: [{ name: 'whatsapp', total: 7 }],
}

test('only collects public statistics after consent and stops on withdrawal', async ({ page }) => {
  await page.clock.setFixedTime(new Date(time))
  const events: { path: string; flyer?: string; source?: string; session: string }[] = []
  await page.context().route('https://encarte-test.supabase.co/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }
    const send = (json: unknown) => route.fulfill({ headers, json })
    if (request.method() === 'OPTIONS') { await route.fulfill({ status: 204, headers }); return }
    switch (url.pathname.split('/').at(-1)) {
      case 'cities': await send([{ id: city, name: 'Castro', slug: 'castro', state: 'PR', is_default: true }]); return
      case 'public_adsense': await send(null); return
      case 'public_flyers_v': await send([{
        id: flyer, title: 'Feira de dezembro', slug: 'feira-dezembro', description: null,
        valid_until: validity, city_slug: 'castro', supermarket_slug: 'mercado-centro', supermarket_name: 'Mercado Centro',
      }]); return
      case 'public-stat':
        events.push(JSON.parse(request.postData() ?? '{}'))
        await route.fulfill({ status: 204, headers })
        return
      default: await send([])
    }
  })
  await page.goto('/?utm_source=whatsapp')
  const banner = page.getByRole('region', { name: 'Escolhas de privacidade' })
  await expect(banner).toBeVisible()
  expect(events).toHaveLength(0)
  await banner.getByRole('button', { name: 'Recusar' }).click()
  await page.reload()
  await expect(banner).toHaveCount(0)
  expect(events).toHaveLength(0)

  const preferences = page.getByRole('button', { name: 'Preferências de privacidade' })
  await preferences.click()
  await page.getByRole('checkbox', { name: /Estatísticas de uso/ }).check()
  await page.getByRole('button', { name: 'Salvar escolhas' }).click()
  await expect.poll(() => events.length).toBe(1)
  expect(events[0]).toMatchObject({ path: '/', source: 'whatsapp' })
  const session = events[0].session

  await page.goto('/castro/encarte/feira-dezembro')
  await expect(page.getByRole('heading', { name: 'Feira de dezembro' })).toBeVisible()
  await expect.poll(() => events.filter(event => event.path.includes('/encarte/')).length).toBe(2)
  expect(events.find(event => event.flyer)).toMatchObject({ flyer, session })

  await preferences.click()
  await page.getByRole('checkbox', { name: /Estatísticas de uso/ }).uncheck()
  await page.getByRole('button', { name: 'Salvar escolhas' }).click()
  await page.goto('/castro')
  await expect(page.getByRole('heading', { name: 'Encartes de supermercados em Castro, PR' })).toBeVisible()
  expect(events).toHaveLength(3)
  expect(await page.evaluate(() => sessionStorage.getItem('encarte.estatisticas.sessao'))).toBeNull()
})

test('shows the owner real dashboard values, rankings and CSV for the selected report', async ({ page }) => {
  await mockSupabase(page, 'owner')
  let range: { first_day: string; last_day: string; bin: string } | undefined
  await page.route(/\/rest\/v1\/rpc\/(?:admin_dashboard|analytics_report)$/, async route => {
    const request = route.request()
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }
    if (request.method() === 'OPTIONS') { await route.fulfill({ status: 204, headers }); return }
    if (request.url().endsWith('/admin_dashboard')) {
      await route.fulfill({ headers, json: {
        ...dashboard, advertisers: 1, campaigns: 2, subscriptions: 3, revenue_cents: 45290,
        campaign_due: [{ id: city, name: 'Banner Local', due: validity }],
        invoice_due: [{ id: city, name: 'Cobrança do mercado', due: '2026-12-08' }],
      } })
    } else {
      range = request.postDataJSON()
      await route.fulfill({ headers, json: report })
    }
  })
  await page.goto('/admin/login')
  await submitLogin(page)
  await expect(page.getByText(/452,90/)).toBeVisible()
  await expect(page.getByText('Cobrança do mercado')).toBeVisible()
  await expect(page.getByText('Feira de dezembro')).toBeVisible()
  await page.getByRole('link', { name: 'Abrir relatórios' }).click()
  await expect(page.getByRole('heading', { name: 'Supermercados mais vistos' })).toBeVisible()
  await expect(page.getByText('Mercado Centro').first()).toBeVisible()
  await page.getByRole('combobox', { name: 'Período', exact: true }).selectOption('custom')
  await page.getByLabel('De', { exact: true }).fill('2026-12-01')
  await page.getByLabel('Até', { exact: true }).fill('2026-12-03')
  await page.getByRole('combobox', { name: 'Agrupar por' }).selectOption('week')
  await page.getByRole('button', { name: 'Atualizar relatório' }).click()
  await expect.poll(() => range).toEqual({ first_day: '2026-12-01', last_day: '2026-12-03', bin: 'week' })
  await page.getByText('Ver dados do gráfico').click()
  await expect(page.getByRole('table')).toBeVisible()
  const pendingDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Exportar CSV' }).click()
  const download = await pendingDownload
  expect(download.suggestedFilename()).toBe('encarte-estatisticas.csv')
  const csv = await readFile((await download.path())!, 'utf8')
  expect(csv).toContain('"2026-12-01";"2026-12-03"')
  expect(csv).toContain('"Campanha de dezembro";"";"2"')
})

test('editors see operational metrics and cannot open owner reports', async ({ page }) => {
  await mockSupabase(page, 'editor')
  await page.route(/\/rest\/v1\/rpc\/admin_dashboard$/, async route => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }
    await route.fulfill(route.request().method() === 'OPTIONS' ? { status: 204, headers } : { headers, json: dashboard })
  })
  await page.goto('/admin/login')
  await submitLogin(page)
  await expect(page.getByText('Encartes publicados')).toBeVisible()
  await expect(page.getByText('Receita registrada acumulada')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Estatísticas', exact: true })).toHaveCount(0)
  await page.goto('/admin/estatisticas')
  await expect(page.getByRole('heading', { name: 'Acesso restrito' })).toBeVisible()
})

