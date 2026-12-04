import type { Page } from '@playwright/test'

export async function mockPublicEmpty(page: Page) {
  await page.route(/https:\/\/encarte-test\.supabase\.co\/rest\/v1\/cities(?:\?|$)/, async route => {
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': route.request().headers()['access-control-request-headers'] ?? '*',
    }
    if (route.request().method() === 'OPTIONS') await route.fulfill({ status: 204, headers })
    else await route.fulfill({ json: [], headers })
  })
}
