import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://127.0.0.1:4173',
  },
  webServer: {
    command: 'npm run build -- --outDir dist-e2e && npm run preview -- --outDir dist-e2e --host 127.0.0.1 --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173',
    env: {
      ENCARTE_SKIP_MARKET_PRERENDER: '1',
      VITE_SUPABASE_URL: 'https://encarte-test.supabase.co',
      VITE_SUPABASE_ANON_KEY: 'sb_publishable_encarte_e2e_only',
    },
  },
})
