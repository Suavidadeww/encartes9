import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import sharp from 'sharp'

const instant = '2026-12-02T15:00:00Z'
const validity = ['2026-12-03T23:59:59-03:00', '2026-12-10T23:59:59-03:00', '2026-12-08T23:59:59-03:00']
const usingReferences = Boolean(process.env.ENCARTE_REFERENCE_DIR)
const names = [
  'max pr- flv - ponta grossa e castro - pág01.jpg',
  'MAX-SEMANAL-PONTA-GROSSA-CASTRO-1.jpg',
  'produtos natalinos  (1).jpeg',
] as const
const flyerIds = [1, 2, 3].map(n => `40000000-0000-4000-8000-00000000007${n}`)
const fileIds = [1, 2, 3].map(n => `50000000-0000-4000-8000-00000000007${n}`)
const cities = [
  { id: '10000000-0000-4000-8000-000000000072', name: 'Castro', slug: 'castro', state: 'PR', is_default: false },
  { id: '10000000-0000-4000-8000-000000000071', name: 'Ponta Grossa', slug: 'ponta-grossa', state: 'PR', is_default: true },
]
const categories = [{ slug: 'atacarejos', name: 'Atacarejos' }, { slug: 'mercados', name: 'Mercados' }]
const titles = ['Feira Gigante', 'Natal Max Semanal', 'Produtos natalinos']
const slugs = ['feira-gigante', 'natal-max-semanal', 'produtos-natalinos']
const normalized = (term: string) => term.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
type Asset = { bytes: Buffer; thumbnails: Record<string, Buffer>; width: number; height: number }

let assets: Asset[] = []
test.beforeAll(async () => {
  assets = await Promise.all(names.map(async (name, idx) => {
    const directory = process.env.ENCARTE_REFERENCE_DIR
    const original = directory ? await readFile(join(directory, name)) : await sharp({
      create: { width: 620 + idx * 40, height: 970, channels: 3, background: ['#bdd873', '#326353', '#8f303d'][idx] },
    }).jpeg().toBuffer()
    const metadata = await sharp(original).metadata()
    const [small, large] = await Promise.all([480, 960].map(width =>
      sharp(original).resize({ width, withoutEnlargement: true }).webp().toBuffer()))
    return { bytes: original, thumbnails: { '480': small, '960': large }, width: metadata.width!, height: metadata.height! }
  }))
})

async function mockCatalog(page: Page, mode?: 'images' | 'pdf', media = assets, direct = false) {
  const association = { supermarket_slug: direct ? null : 'max-atacadista', supermarket_name: direct ? null : 'Max Atacadista' }
  await page.clock.setFixedTime(new Date(instant))
  await page.context().route('https://encarte-test.supabase.co/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname.split('/').at(-1)
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, OPTIONS',
      'access-control-allow-headers': request.headers()['access-control-request-headers'] ?? '*',
    }
    if (request.method() === 'OPTIONS') { await route.fulfill({ status: 204, headers }); return }
    let data: unknown
    switch (path) {
      case 'cities': data = cities; break
      case 'categories': data = categories; break
      case 'flyer_catalog_page': {
        const city = url.searchParams.get('target_city')
        const term = normalized(url.searchParams.get('search_term') ?? '')
        const selection = url.searchParams.get('target_category')
        const market = url.searchParams.get('target_market')
        const hasMatch = normalized('Max Atacadista').includes(term) && (!selection || selection === 'atacarejos') && (!market || market === 'max-atacadista')
        data = hasMatch && city === 'ponta-grossa' ? media.map((asset, index) => ({
          id: flyerIds[index], slug: slugs[index], title: titles[index], valid_until: validity[index], city_slug: city,
          ...association, category_name: direct ? null : 'Atacarejos',
          page_count: index === 0 && !usingReferences ? 2 : 1, cover_id: fileIds[index], cover_mime_type: 'image/jpeg',
          cover_width: asset.width, cover_height: asset.height, thumbnail_480: true, thumbnail_960: true,
        })) : []
        break
      }
      case 'public_supermarkets_v': data = url.searchParams.get('slug') === 'eq.max-atacadista' ?
        [{ slug: 'max-atacadista', name: 'Max Atacadista', city_slug: 'ponta-grossa', city_name: 'Ponta Grossa',
          state: 'PR', address: null, phone: null, whatsapp: null, website_url: null, description: null }] : []; break
      case 'public_flyers_v': {
        const index = slugs.indexOf(url.searchParams.get('slug')?.slice(3) ?? '')
        data = index < 0 ? [] : [{ id: flyerIds[index], slug: slugs[index], title: titles[index], description: null,
          valid_until: validity[index], city_slug: 'ponta-grossa', ...association }]
        break
      }
      case 'public_flyer_page_assets_v': {
        const index = flyerIds.indexOf(url.searchParams.get('flyer_id')?.slice(3) ?? '')
        if (index < 0) { data = []; break }
        if (mode === 'pdf') {
          data = [{ id: fileIds[index], mime_type: 'application/pdf', page_count: 2,
            width: 240, height: 360, thumbnail_480: false, thumbnail_960: false }]
          break
        }
        data = (mode === 'images' ? [0, 1, 2] : [index]).map(position => ({
          id: fileIds[position], mime_type: 'image/jpeg', page_count: 1,
          width: media[position].width, height: media[position].height, thumbnail_480: true, thumbnail_960: true,
        }))
        break
      }
      case 'flyer_gone': data = url.searchParams.get('flyer_slug') === 'antigo'; break
      case 'public_contact_email': data = 'contato@example.test'; break
      case 'public-flyer-media': {
        const index = fileIds.indexOf(url.searchParams.get('file') ?? '')
        if (index < 0) { await route.fulfill({ status: 404, headers }); return }
        const variant = url.searchParams.get('variant') ?? ''
        const asset = media[index]
        const body = variant === 'original' ? asset.bytes : asset.thumbnails[variant]
        if (!body) { await route.fulfill({ status: 404, headers }); return }
        await route.fulfill({ headers, body, contentType: variant === 'original' ? 'image/jpeg' : 'image/webp' })
        return
      }
      default: await route.abort(); return
    }
    await route.fulfill({ json: data, headers })
  })
}

test('shows all city flyers and the checkout invitation without search controls', async ({ page }) => {
  await mockCatalog(page)
  await page.goto('/?source=pwa&q=mercado-antigo&categoria=mercados')
  await expect(page.getByRole('heading', { name: 'Todos os encartes de todos os mercados' })).toBeVisible()
  await expect(page.getByRole('searchbox')).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: 'Cidade' })).toHaveValue('ponta-grossa')
  await expect(page.getByRole('article')).toHaveCount(3)
  await expect(page.locator('.public-card-details')).toHaveCount(0)
  await page.getByRole('link', { name: 'Conferir no caixa', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Conferir no caixa' })).toBeVisible()
  await expect(page.getByRole('contentinfo')).toHaveCount(0)
  await page.goBack()
  await page.getByRole('link', { name: 'Encartes em Ponta Grossa, PR' }).click()
  await expect(page.getByRole('heading', { name: 'Encartes de supermercados em Ponta Grossa, PR' })).toBeVisible()
  await expect(page).toHaveTitle('Encartes e ofertas de supermercados em Ponta Grossa, PR — ENCARTE')
  await page.goBack()
  await page.getByRole('combobox', { name: 'Cidade' }).selectOption('castro')
  await expect(page).toHaveURL(/\/castro/)
  await expect(page).toHaveURL(/source=pwa/)
  await expect(page.getByText('Nenhum encarte vigente no momento.')).toBeVisible()
  await page.goto('/')
  await expect(page.getByRole('combobox', { name: 'Cidade' })).toHaveValue('castro')
  await page.getByRole('link', { name: 'Cookies' }).click()
  await page.getByRole('button', { name: 'Limpar cidade salva' }).click()
  await expect(page.getByRole('status')).toHaveText('Preferência apagada.')
  await page.goto('/')
  await expect(page.getByRole('combobox', { name: 'Cidade' })).toHaveValue('ponta-grossa')
})

test('preserves the entire cover at phone and desktop sizes', async ({ page }, testInfo) => {
  await mockCatalog(page)
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 880 })
    await page.goto('/ponta-grossa')
    await expect(page.getByRole('article')).toHaveCount(3)
    const covers = page.getByRole('img', { name: /Capa do encarte/ })
    for (const [index, asset] of assets.entries()) {
      await covers.nth(index).scrollIntoViewIfNeeded()
      const picture = await covers.nth(index).evaluate(async element => {
        const image = element as HTMLImageElement
        await image.decode()
        return { naturalRatio: image.naturalWidth / image.naturalHeight, fit: getComputedStyle(image).objectFit,
          width: image.getAttribute('width'), height: image.getAttribute('height') }
      })
      expect(picture.naturalRatio).toBeCloseTo(asset.width / asset.height, 2)
      expect(picture.fit).toBe('contain')
      expect(picture.width).toBe(String(asset.width))
      expect(picture.height).toBe(String(asset.height))
    }
    const layout = await page.getByRole('article').first().evaluate(element => ({
      columns: getComputedStyle(element.parentElement!).gridTemplateColumns.split(' ').length,
      scrollWidth: document.documentElement.scrollWidth,
    }))
    expect(layout.columns).toBe(width < 768 ? 2 : width < 1024 ? 3 : 4)
    expect(layout.scrollWidth).toBeLessThanOrEqual(width)
    await page.evaluate(() => window.scrollTo(0, 0))
    if (width === 390 || width === 1280) {
      await page.screenshot({ path: testInfo.outputPath(`catalog-${width}.png`), fullPage: true, animations: 'disabled' })
    }
  }
})

test('opens a supermarket, serves the intact original and handles unavailable links', async ({ page }) => {
  await mockCatalog(page)
  await page.goto('/ponta-grossa/mercado/max-atacadista')
  await expect(page.getByRole('heading', { name: 'Max Atacadista', exact: true })).toBeVisible()
  await expect(page).toHaveTitle('Max Atacadista — ENCARTE')
  await expect(page.getByRole('article')).toHaveCount(3)
  await page.getByRole('link', { name: /Feira Gigante/ }).click()
  const original = page.getByRole('link', { name: /Abrir imagem original/ })
  await expect(original).toBeVisible()
  const hex = await original.evaluate(async link => {
    const response = await fetch((link as HTMLAnchorElement).href)
    const hash = await crypto.subtle.digest('SHA-256', await response.arrayBuffer())
    return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('')
  })
  expect(hex).toBe(createHash('sha256').update(assets[0].bytes).digest('hex'))

  await page.goto('/ponta-grossa/encarte/antigo')
  await expect(page.getByRole('heading', { name: 'Encarte vencido ou removido' })).toBeVisible()
  await expect(page.getByRole('link', { name: /Abrir imagem original/ })).toHaveCount(0)
  await page.goto('/ponta-grossa/mercado/inexistente')
  await expect(page.getByRole('heading', { name: 'Supermercado não encontrado' })).toBeVisible()
})

test('shows direct flyers as covers and opens a single page without a toolbar', async ({ page }) => {
  await mockCatalog(page, undefined, assets, true)
  await page.goto('/ponta-grossa')
  await expect(page.getByRole('searchbox')).toHaveCount(0)
  await expect(page.locator('.public-card-details')).toHaveCount(0)
  await page.getByRole('link', { name: 'Feira Gigante' }).click()
  const dialog = page.getByRole('dialog', { name: /Feira Gigante/ })
  await expect(dialog.getByRole('img', { name: 'Página 1 de 1' })).toBeVisible()
  await expect(dialog.getByRole('navigation', { name: 'Páginas do encarte' })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Próximo encarte' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Fechar encarte' }).click()
  await expect(dialog).toBeHidden()
  await page.goto(readerPath)
  await expect(page.getByRole('link', { name: 'Voltar aos encartes' })).toHaveAttribute('href', '/ponta-grossa')
})

test('aligns mixed cover formats and centers short flyers on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 })
  async function imageAsset(width: number, height: number): Promise<Asset> {
    const image = sharp({ create: { width, height, channels: 3, background: '#356653' } })
    const [bytes, small, large] = await Promise.all([
      image.clone().jpeg().toBuffer(), image.clone().resize(480).webp().toBuffer(), image.clone().resize(960).webp().toBuffer(),
    ])
    return { width, height, bytes, thumbnails: { 480: small, 960: large } }
  }
  const [wide, tall] = await Promise.all([imageAsset(960, 360), imageAsset(480, 1100)])
  await mockCatalog(page, undefined, [wide, tall, assets[2]])
  await page.goto('/ponta-grossa')
  const frames = page.locator('.public-card-paper')
  await expect(frames).toHaveCount(3)
  const sizes = await frames.evaluateAll(items => items.map(item => item.getBoundingClientRect().height))
  expect(sizes[0]).toBeCloseTo(sizes[1], 0)
  expect(sizes[0]).toBeCloseTo(sizes[2], 0)
  await page.getByRole('link', { name: 'Feira Gigante' }).click()
  const dialog = page.getByRole('dialog')
  const original = dialog.getByRole('img', { name: 'Página 1 de 1' })
  await expect(original).toBeVisible()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 })
    await expect.poll(async () => {
      const rect = await original.boundingBox()
      return rect ? Math.abs(rect.y + rect.height / 2 - 350) : Infinity
    }).toBeLessThan(2)
  }
  await dialog.getByRole('button', { name: 'Fechar encarte' }).click()
  await page.getByRole('link', { name: 'Natal Max Semanal' }).click()
  await expect(dialog.getByRole('img', { name: 'Página 1 de 1' })).toBeVisible()
  const reader = dialog.getByRole('region', { name: 'Área de leitura' })
  await expect.poll(() => reader.evaluate(element => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0)
})

test('offers a keyboard skip link and announces a failed catalog request', async ({ page }) => {
  await mockCatalog(page)
  await page.context().route(/https:\/\/encarte-test\.supabase\.co\/rest\/v1\/rpc\/flyer_catalog_page\?/, async route => route.abort())
  await page.goto('/')
  const skip = page.getByRole('link', { name: 'Ir para o conteúdo' })
  await expect(skip).toBeAttached()
  await page.keyboard.press('Tab')
  await expect(skip).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('main')).toBeFocused()
  await expect(page.getByRole('alert')).toHaveText('Não foi possível carregar os encartes.')
  await expect(page.getByRole('button', { name: 'Tentar novamente' })).toBeVisible()
})

const readerPath = '/ponta-grossa/encarte/feira-gigante'

test('reads supplied images progressively and supports keyboard, fit and fullscreen', async ({ page }) => {
  await mockCatalog(page, 'images')
  await page.addInitScript(() => { Object.defineProperty(Element.prototype, 'requestFullscreen', { value: undefined }) })
  let release: () => void = () => undefined
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.context().route(/public-flyer-media\?.*variant=original/, async route => {
    await pending
    await route.fallback()
  })
  try {
    await page.goto(readerPath)
    await expect(page.getByText('Página 1 de 3', { exact: true })).toBeVisible()
    await expect(page.getByRole('progressbar')).toBeVisible()
    await expect.poll(() => page.locator('.flyer-placeholder').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  } finally { release() }
  await expect(page.getByRole('img', { name: 'Página 1 de 3' })).toBeVisible()
  await expect(page.getByRole('progressbar')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Anterior' })).toBeDisabled()
  await page.getByRole('button', { name: 'Próxima' }).click()
  await expect(page.getByRole('img', { name: 'Página 2 de 3' })).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('img', { name: 'Página 3 de 3' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Próxima' })).toBeDisabled()
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByRole('img', { name: 'Página 2 de 3' })).toBeVisible()
  const paper = page.locator('.flyer-paper')
  const before = await paper.evaluate(element => element.clientWidth)
  await page.keyboard.press('+')
  await expect.poll(() => paper.evaluate(element => element.clientWidth)).toBeGreaterThan(before)
  await page.keyboard.press('-')
  await expect.poll(() => paper.evaluate(element => element.clientWidth)).toBe(before)
  const fit = page.getByRole('button', { name: 'Ajustar à altura' })
  await fit.click()
  await expect(fit).toHaveAttribute('aria-pressed', 'true')
  const viewport = page.getByRole('region', { name: 'Área de leitura' })
  expect(await paper.evaluate(element => element.clientHeight)).toBeLessThan(await viewport.evaluate(element => element.clientHeight))
  await page.getByRole('button', { name: 'Tela cheia', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Sair da tela cheia' })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Tela cheia', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('heading', { name: 'Max Atacadista', exact: true })).toBeVisible()
})

test.describe('touch reader', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('opens above the mobile catalog and scrolls when swiping on the flyer', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'Uses Chromium touch input')
    await page.setViewportSize({ width: 390, height: 600 })
    await mockCatalog(page, 'images')
    await page.goto('/ponta-grossa')
    await page.getByRole('button', { name: 'Fechar aviso de privacidade' }).click()
    await page.reload()
    await expect(page.getByRole('region', { name: 'Escolhas de privacidade' })).toHaveCount(0)
    const footer = page.getByRole('navigation', { name: 'Informações do site' })
    await expect(footer).toHaveCSS('display', 'grid')
    const card = page.getByRole('link', { name: 'Feira Gigante' })
    await card.scrollIntoViewIfNeeded()
    const before = await page.evaluate(() => window.scrollY)
    await card.click()
    const dialog = page.getByRole('dialog', { name: /Feira Gigante/ })
    await expect(dialog).toBeVisible()
    const image = dialog.getByRole('img', { name: 'Página 1 de 3' })
    await expect(image).toBeVisible()
    const bounds = (await image.boundingBox())!
    const x = Math.round(bounds.x + bounds.width / 2)
    const y = Math.min(535, Math.round(bounds.y + 190))
    const session = await context.newCDPSession(page)
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (const distance of [30, 65, 100, 135]) {
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - distance }] })
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect.poll(() => dialog.getByRole('region', { name: 'Área de leitura' }).evaluate(element => element.scrollTop)).toBeGreaterThan(40)
    await dialog.getByRole('button', { name: 'Fechar encarte' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page).toHaveURL(/\/ponta-grossa$/)
    expect(await page.evaluate(() => window.scrollY)).toBe(before)
    await session.detach()
  })

  test('swipes through catalog flyers without remounting the original during pinch', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'Uses Chromium touch input')
    await mockCatalog(page, 'images')
    await page.goto('/ponta-grossa')
    await page.getByRole('link', { name: 'Feira Gigante' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('img', { name: 'Página 1 de 3' })).toBeVisible()
    const area = dialog.getByRole('region', { name: 'Área de leitura' })
    const paper = dialog.locator('.flyer-paper')
    const { x: left, y: top, width } = (await area.boundingBox())!
    const x = Math.round(left + width * .5)
    const y = Math.round(top + 145)
    const session = await context.newCDPSession(page)
    const gesture = (type: 'touchStart' | 'touchEnd' | 'touchMove', touchPoints: { x: number; y: number; id?: number }[]) =>
      session.send('Input.dispatchTouchEvent', { type, touchPoints })

    await gesture('touchStart', [{ x: x + 70, y }])
    await gesture('touchMove', [{ x: x - 40, y }])
    await gesture('touchEnd', [])
    await expect(dialog).toHaveAccessibleName('Encarte: Natal Max Semanal')
    await expect(area.getByRole('img', { name: 'Página 1 de 3' })).toBeVisible()
    await gesture('touchStart', [{ x: x - 70, y }])
    await gesture('touchMove', [{ x: x + 40, y }])
    await gesture('touchEnd', [])
    await expect(dialog).toHaveAccessibleName('Encarte: Feira Gigante')

    const image = area.getByRole('img', { name: 'Página 1 de 3' })
    await expect(image).toBeVisible()
    const original = await image.elementHandle()
    const baseline = await paper.evaluate(element => element.clientWidth)
    await gesture('touchStart', [{ x: x - 30, y, id: 1 }, { x: x + 30, y, id: 2 }])
    for (const distance of [75, 21, 65]) {
      await gesture('touchMove', [{ x: x - distance, y, id: 1 }, { x: x + distance, y, id: 2 }])
      expect(await image.evaluate((img, previous) => img === previous && getComputedStyle(img).visibility === 'visible', original)).toBe(true)
    }
    await gesture('touchEnd', [])
    await expect.poll(() => paper.evaluate(element => element.clientWidth)).toBeGreaterThan(baseline * 1.5)
    await gesture('touchStart', [{ x, y }])
    await gesture('touchMove', [{ x: x - 85, y }])
    await gesture('touchEnd', [])
    await expect(dialog).toHaveAccessibleName('Encarte: Feira Gigante')
    await dialog.getByRole('button', { name: 'Próximo encarte' }).click()
    await expect(dialog).toHaveAccessibleName('Encarte: Natal Max Semanal')
    await dialog.getByRole('button', { name: 'Encarte anterior' }).click()
    await expect(dialog).toHaveAccessibleName('Encarte: Feira Gigante')
    await dialog.getByRole('button', { name: 'Fechar encarte' }).click()
    await expect(page).toHaveURL(/\/ponta-grossa$/)
    await session.detach()
  })

  test('pinches to zoom and drags the enlarged image', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'Uses Chromium touch input')
    await mockCatalog(page, 'images')
    await page.goto(readerPath)
    await expect(page.getByRole('img', { name: 'Página 1 de 3' })).toBeVisible()
    const viewport = page.getByRole('region', { name: 'Área de leitura' })
    await viewport.scrollIntoViewIfNeeded()
    const bounds = (await viewport.boundingBox())!
    const y = Math.round(bounds.y + 120)
    const x = Math.round(bounds.x + bounds.width / 2)
    const paper = page.locator('.flyer-paper')
    const before = await paper.evaluate(element => element.clientWidth)
    const session = await context.newCDPSession(page)
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x - 25, y, id: 1 }, { x: x + 25, y, id: 2 }] })
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - 75, y, id: 1 }, { x: x + 75, y, id: 2 }] })
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect.poll(() => paper.evaluate(element => element.clientWidth)).toBeGreaterThan(before * 1.5)
    await viewport.evaluate(element => element.scrollTo(0, 0))
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] })
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - 65, y: y - 65, id: 1 }] })
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect.poll(() => viewport.evaluate(element => element.scrollLeft)).toBeGreaterThan(20)
    await expect.poll(() => viewport.evaluate(element => element.scrollTop)).toBeGreaterThan(20)
    await session.detach()
  })
})

function readerPdf() {
  const page = (content: number) => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 240 360] /Resources << >> /Contents ' + content + ' 0 R >>'
  const stream = (color: string) => {
    const body = color + ' rg 0 0 240 360 re f\n'
    return '<< /Length ' + body.length + ' >>\nstream\n' + body + 'endstream'
  }
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
    page(4), stream('1 0 0'), page(6), stream('0 0 1')]
  let body = '%PDF-1.4\n'
  const offsets = objects.map((object, index) => {
    const offset = body.length
    body += (index + 1) + ' 0 obj\n' + object + '\nendobj\n'
    return String(offset).padStart(10, '0') + ' 00000 n \n'
  })
  const xref = body.length
  return Buffer.from(body + 'xref\n0 7\n0000000000 65535 f \n' + offsets.join('') +
    'trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n')
}

test.describe('PDF reader on a high-density display', () => {
  test.use({ deviceScaleFactor: 3, viewport: { width: 390, height: 844 } })

  test('retries a PDF and draws only the active page using the local worker', async ({ page }) => {
    await mockCatalog(page, 'pdf')
    let requests = 0
    await page.context().route(/public-flyer-media\?.*variant=original/, async route => {
      requests++
      await route.fulfill({ status: requests === 1 ? 503 : 200, contentType: 'application/pdf',
        headers: { 'access-control-allow-origin': '*' }, body: readerPdf() })
    })
    const worker = page.waitForEvent('worker', { predicate: item => item.url().includes('/assets/pdf.worker.min-') })
    await page.goto(readerPath)
    expect(new URL((await worker).url()).host).toBe(new URL(page.url()).host)
    await expect(page.getByRole('alert')).toHaveText('Não foi possível carregar esta página do encarte.')
    await page.getByRole('button', { name: 'Tentar novamente' }).click()
    const paper = page.locator('.flyer-paper')
    const canvas = paper.locator('canvas')
    const pixel = () => canvas.evaluate((element: HTMLCanvasElement) => [...element.getContext('2d')!.getImageData(20, 20, 1, 1).data])
    await expect(canvas).toBeVisible()
    const density = await canvas.evaluate((element: HTMLCanvasElement) =>
      element.width / element.getBoundingClientRect().width)
    expect(density).toBeGreaterThanOrEqual(2.8)
    expect(await pixel()).toEqual([255, 0, 0, 255])
    await page.getByRole('button', { name: 'Próxima' }).click()
    await expect(page.getByRole('img', { name: 'Página 2 de 2' })).toBeVisible()
    await expect(canvas).toHaveCount(1)
    expect(await pixel()).toEqual([0, 0, 255, 255])
    expect(requests).toBe(2)
  })
})


test('enters and leaves native fullscreen', async ({ page }) => {
  await mockCatalog(page, 'images')
  await page.goto(readerPath)
  const fullscreen = page.getByRole('button', { name: 'Tela cheia', exact: true })
  await fullscreen.click()
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.classList.contains('flyer-reader'))).toBe(true)
  await page.getByRole('button', { name: 'Sair da tela cheia' }).click()
  await expect(fullscreen).toBeFocused()
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull()
})

