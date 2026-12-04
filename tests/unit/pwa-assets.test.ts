import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

describe('PWA assets', () => {
  it.each([
    ['public/favicon-16x16.png', 16, 16],
    ['public/favicon-32x32.png', 32, 32],
    ['public/apple-touch-icon.png', 180, 180],
    ['public/icons/icon-192.png', 192, 192],
    ['public/icons/icon-512.png', 512, 512],
    ['public/icons/maskable-192.png', 192, 192],
    ['public/icons/maskable-512.png', 512, 512],
    ['public/og-image.png', 1200, 630],
  ])('provides %s at the declared size', async (path, width, height) => {
    await expect(sharp(path).metadata()).resolves.toMatchObject({ width, height, format: 'png' })
  })

  it('declares a same-origin public install experience', async () => {
    const manifest: unknown = JSON.parse(await readFile('public/manifest.webmanifest', 'utf8'))
    expect(manifest).toMatchObject({ id: '/', scope: '/', start_url: '/?source=pwa', display: 'standalone', lang: 'pt-BR' })
    expect(JSON.stringify(manifest)).not.toContain('/admin')
  })

  it('includes the three favicon sizes in the Windows icon directory', async () => {
    const icon = await readFile('public/favicon.ico')
    expect(icon.readUInt16LE(2)).toBe(1)
    expect(icon.readUInt16LE(4)).toBe(3)
    expect([icon[6], icon[22], icon[38]]).toEqual([16, 32, 48])
  })
})
