import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

const tool = '/conferir-precos'
const barcode = '3017620422003'

async function openTool(page: Page) {
  await page.goto(tool)
  await expect(page.getByRole('heading', { name: 'Conferir no caixa' })).toBeVisible()
  const notice = page.getByRole('button', { name: 'Fechar aviso de privacidade' })
  if (await notice.isVisible()) await notice.click()
}

test('compares quantities and checkout totals, saves locally and clears on confirmation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openTool(page)
  const product = page.getByLabel('Produto', { exact: true })
  const quantity = page.getByLabel('Quantidade', { exact: true })
  const price = page.getByLabel('Preço da gôndola', { exact: false })
  const add = page.getByRole('button', { name: 'Adicionar à lista' })
  await product.fill('Leite integral')
  await quantity.fill('2')
  await price.fill('3,99')
  await add.click()
  await product.fill('Maçã')
  await page.getByRole('combobox', { name: 'Unidade', exact: true }).selectOption('kg')
  await quantity.fill('0,750')
  await price.fill('8,00')
  await add.click()
  const receipt = page.getByRole('complementary', { name: 'Resumo da compra' })
  await expect(receipt).toContainText('13,98')
  await page.getByLabel('Total no caixa de Leite integral').fill('8,98')
  await expect(page.getByText(/1,00 a mais/)).toBeVisible()
  await expect(receipt).toContainText('1 de 2')
  await page.getByLabel('Total no caixa de Maçã').fill('5,00')
  await expect(page.getByText(/1,00 a menos/)).toBeVisible()
  await expect(receipt).toContainText('2 de 2')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.reload()
  await expect(page.getByLabel('Total no caixa de Maçã')).toHaveValue('5,00')
  await page.getByRole('button', { name: 'Editar Maçã' }).click()
  await quantity.fill('0,625')
  await page.getByRole('button', { name: 'Salvar produto' }).click()
  await expect(page.getByText('Preço confere')).toBeVisible()
  await page.getByRole('button', { name: 'Limpar lista' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Limpar lista' }).click()
  await expect(page.getByText('Sua lista está vazia')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Sua lista está vazia')).toBeVisible()
})

test('reads an EAN-13 from a simulated camera and fills product details', async ({ page }) => {
  await page.addInitScript(() => {
    const left = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']
    const invert = (bits: string) => bits.replace(/[01]/g, digit => digit === '0' ? '1' : '0')
    const mixed = '017620'.split('').map((digit, index) => {
      const bits = left[Number(digit)]
      return 'LLGGGL'[index] === 'G' ? invert(bits).split('').reverse().join('') : bits
    }).join('')
    const right = '422003'.split('').map(digit => invert(left[Number(digit)])).join('')
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
      const canvas = document.createElement('canvas')
      canvas.width = 640
      canvas.height = 360
      const ctx = canvas.getContext('2d')!
      const stream = canvas.captureStream(15)
      const barcodeBits = '101' + mixed + '01010' + right + '101'
      const track = stream.getVideoTracks()[0]
      const paint = () => {
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, 640, 360)
        ctx.fillStyle = '#000'
        for (let index = 0; index < barcodeBits.length; index++) {
          if (barcodeBits[index] === '1') ctx.fillRect(130 + index * 4, 80, 4, 200)
        }
        if (track.readyState === 'live') requestAnimationFrame(paint)
      }
      paint()
      const release = track.stop.bind(track)
      track.stop = () => { release(); document.documentElement.dataset.cameraStopped = 'true' }
      return stream
    } })
  })
  await page.route(`https://world.openfoodfacts.org/api/v2/product/${barcode}?*`, route => route.fulfill({
    json: { product: { product_name: 'Creme de avelã', brands: 'Ferrero', quantity: '400 g' } },
    headers: { 'access-control-allow-origin': '*' },
  }))
  await openTool(page)
  await page.getByRole('button', { name: 'Escanear código' }).click()
  await expect(page.getByLabel('Produto', { exact: true })).toHaveValue('Creme de avelã')
  await expect(page.getByText(/Ferrero.*400 g/)).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-camera-stopped', 'true')
})

test('falls back to entering a barcode when camera access is denied', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
    value: async () => { throw new DOMException('Denied', 'NotAllowedError') },
  }))
  await page.route('https://world.openfoodfacts.org/api/v2/product/12345678?*', route => route.fulfill({
    status: 404, json: {}, headers: { 'access-control-allow-origin': '*' },
  }))
  await openTool(page)
  await page.getByRole('button', { name: 'Escanear código' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('alert')).toContainText('Não foi possível abrir a câmera.')
  await dialog.getByLabel('Código de barras').fill('12345678')
  await dialog.getByRole('button', { name: 'Buscar' }).click()
  await expect(page.getByText('Código lido. Preencha o nome do produto para continuar.')).toBeVisible()
  await expect(page.getByLabel('Produto', { exact: true })).toBeEditable()
})
