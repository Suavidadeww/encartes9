import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { Plugin } from 'vite'

const require = createRequire(import.meta.url)
const languageFile = join(dirname(require.resolve('@tesseract.js-data/por/package.json')), '4.0.0_best_int', 'por.traineddata.gz')
const assetPath = 'ocr/por.traineddata.gz'

export function ocrAssets(): Plugin {
  return {
    name: 'encarte-ocr-assets',
    async generateBundle() {
      this.emitFile({ type: 'asset', fileName: assetPath, source: await readFile(languageFile) })
    },
    configureServer(server) {
      server.middlewares.use('/' + assetPath, (_request, response) => {
        void readFile(languageFile).then(bytes => {
          response.setHeader('Content-Type', 'application/gzip')
          response.end(bytes)
        }, () => { response.statusCode = 404; response.end() })
      })
    },
  }
}
