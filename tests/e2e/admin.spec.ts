import { mockPublicEmpty } from './public-stub'
import { expect, test } from '@playwright/test'
import { mockSupabase, submitLogin } from './admin-session'

test('requires a session for direct administrative navigation', async ({ page }) => {
  await page.goto('/admin/privada')
  await expect(page).toHaveURL(/\/admin\/login$/)
  await expect(page.getByRole('heading', { name: 'Entrar no painel' })).toBeVisible()
})

for (const [role, label] of [['owner', 'Perfil proprietário'], ['editor', 'Perfil editor']] as const) {
  test(`signs in and signs out as ${role}`, async ({ page }) => {
    await mockSupabase(page, role)
    await page.goto('/admin/login')
    await submitLogin(page)
    await expect(page).toHaveURL(/\/admin$/)
    await expect(page.getByText(label)).toBeVisible()
    await page.reload()
    await expect(page.getByText(label)).toBeVisible()
    await page.getByRole('button', { name: 'Sair', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Entrar no painel' })).toBeVisible()
  })
}

test('denies a valid session without a role', async ({ page }) => {
  await mockSupabase(page, null)
  await page.goto('/admin/login')
  await submitLogin(page)
  await expect(page.getByRole('heading', { name: 'Acesso restrito' })).toBeVisible()
})

test('shows a credential error and keeps the form usable', async ({ page }) => {
  await mockSupabase(page, null, false)
  await page.goto('/admin/login')
  await submitLogin(page)
  await expect(page.getByRole('alert')).toHaveText('E-mail ou senha inválidos.')
  await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeEnabled()
})

test('keeps administrative navigation and chunks out of the offline shell', async ({ page, context }) => {
  await mockPublicEmpty(page)
  await page.goto('/')
  await expect.poll(() => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())?.active))).toBe(true)
  await page.goto('/admin/login')
  await expect(page.getByRole('heading', { name: 'Entrar no painel' })).toBeVisible()
  await page.goto('/')
  const cachedUrls = await page.evaluate(async () => {
    const requests = await Promise.all((await caches.keys()).map(async name => (await caches.open(name)).keys()))
    return requests.flat().map(request => new URL(request.url).pathname)
  })
  expect(cachedUrls).not.toEqual(expect.arrayContaining([expect.stringMatching(/AdminRoutes|\/admin\//)]))
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Você está offline' })).toBeVisible()
  await expect(page.goto('/admin/login')).rejects.toThrow()
})
