import { readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { Plugin } from 'vite'

const require = createRequire(import.meta.url)
const distribution = dirname(require.resolve('pdfjs-dist/package.json'))
const resourceDirectories = ['cmaps', 'standard_fonts', 'wasm', 'iccs']

export function pdfAssets(): Plugin {
  const resources = new Map(resourceDirectories.flatMap(directory => {
    const base = join(distribution, directory)
    return readdirSync(base, { withFileTypes: true }).filter(entry => entry.isFile()).map(entry =>
      ['pdf/' + directory + '/' + entry.name, join(base, entry.name)] as const)
  }))

  return {
    name: 'encarte-pdf-assets',
    async generateBundle() {
      await Promise.all([...resources].map(async ([fileName, path]) => {
        this.emitFile({ type: 'asset', fileName, source: await readFile(path) })
      }))
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const key = request.url?.split('?')[0].slice(1)
        const resource = key && resources.get(key)
        if (!resource) { next(); return }
        void readFile(resource).then(bytes => {
          response.setHeader('Content-Type', key.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream')
          response.end(bytes)
        }, next)
      })
    },
  }
}

