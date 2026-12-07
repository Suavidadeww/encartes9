import { mockPublicEmpty } from './public-stub'
import { expect, test } from '@playwright/test'

test('opens the foundation and registers a service worker', async ({ page }) => {
  await mockPublicEmpty(page)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Todos os encartes de todos os mercados' })).toBeVisible()
  await expect(page.locator('link[rel=manifest]')).toHaveAttribute('href', '/manifest.webmanifest')
  await expect.poll(() => page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration()
    return registration?.active?.scriptURL
  })).toContain('/sw.js')
  const browser = await page.context().newCDPSession(page)
  const { installabilityErrors } = await browser.send('Page.getInstallabilityErrors')
  expect(installabilityErrors).toEqual([])
})

test('provides a usable path back from an unknown route', async ({ page }) => {
  await mockPublicEmpty(page)
  await page.goto('/pagina-inexistente/subpagina')
  await expect(page.getByRole('heading', { name: 'Página não encontrada' })).toBeVisible()
  await page.getByRole('link', { name: 'Voltar ao início' }).click()
  await expect(page.getByRole('heading', { name: 'Todos os encartes de todos os mercados' })).toBeVisible()
})
