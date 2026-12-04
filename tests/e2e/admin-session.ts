import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

type Role = 'owner' | 'editor' | null
const user = {
  id: '00000000-0000-4000-8000-000000000009',
  email: 'admin@example.test',
  aud: 'authenticated',
  role: 'authenticated',
  app_metadata: {},
  user_metadata: {},
  created_at: '2026-01-01T00:00:00Z',
}

export async function mockSupabase(page: Page, role: Role, validCredentials = true) {
  const expiresAt = Math.floor(Date.now() / 1000) + 3600
  const claims = Buffer.from(JSON.stringify({ sub: user.id, exp: expiresAt })).toString('base64url')
  const accessToken = `eyJhbGciOiJIUzI1NiJ9.${claims}.dGVzdA`
  const session = {
    user,
    access_token: accessToken,
    refresh_token: 'browser-test-token',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: expiresAt,
  }

  await page.route('https://encarte-test.supabase.co/**', async route => {
    const request = route.request()
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': request.headers()['access-control-request-headers'] ?? '*',
    }
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers })
      return
    }
    switch (new URL(request.url()).pathname) {
      case '/auth/v1/token':
        await route.fulfill(validCredentials ? { json: session, headers } : {
          status: 400,
          json: { error_code: 'invalid_credentials', msg: 'Invalid credentials' },
          headers,
        })
        break
      case '/rest/v1/rpc/current_admin_role':
        expect(request.headers()['authorization']).toBe(`Bearer ${accessToken}`)
        await route.fulfill({ json: role, headers })
        break
      case '/auth/v1/user':
        await route.fulfill({ json: user, headers })
        break
      case '/auth/v1/logout':
        await route.fulfill({ status: 204, headers })
        break
      default:
        await route.abort()
    }
  })
}

export async function submitLogin(page: Page) {
  await page.getByLabel('E-mail').fill(user.email)
  await page.getByLabel('Senha').fill('playwright-test-password')
  await page.getByRole('button', { name: 'Entrar', exact: true }).click()
}

