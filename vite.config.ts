import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { prerender } from './scripts/prerender.ts'
import { adsTxt } from './scripts/ads-txt.ts'
import { pdfAssets } from './scripts/pdf-assets.ts'
import { ocrAssets } from './scripts/ocr-assets.ts'
import { validateSupabaseEnv } from './scripts/supabase-env.ts'

export default defineConfig(({ mode }) => {
  const supabaseEnv = loadEnv(mode, process.cwd(), 'VITE_SUPABASE_')
  validateSupabaseEnv(supabaseEnv)
  if (process.env.CF_PAGES === '1' && !supabaseEnv.VITE_SUPABASE_URL) {
    throw new Error('Configure a conexão pública do Supabase antes de publicar no Cloudflare Pages.')
  }

  return {
    build: {
      rolldownOptions: { output: { entryFileNames: 'assets/app-[hash].js', chunkFileNames: 'assets/chunk-[name]-[hash].js' } },
    },
    plugins: [
      react(),
      adsTxt(supabaseEnv),
      ocrAssets(),
      pdfAssets(),
      prerender({ ...supabaseEnv, VITE_SITE_URL: loadEnv(mode, process.cwd(), 'VITE_SITE_').VITE_SITE_URL || process.env.CF_PAGES_URL }),
      VitePWA({
        registerType: 'prompt',
        injectRegister: false,
        manifest: false,
        strategies: 'injectManifest',
        srcDir: 'src',
        filename: 'sw.ts',
        injectManifest: {
          globPatterns: [
            'index.html',
            'offline/index.html',
            'assets/app-*.js',
            'assets/{index,app}-*.css',
            'assets/*.{woff2,svg}',
            'icons/*.png',
            'favicon.*',
            'apple-touch-icon.png',
          ],
        },
      }),
    ],
  }
})
