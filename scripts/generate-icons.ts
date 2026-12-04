import { mkdir, readFile, writeFile } from 'node:fs/promises'
import sharp from 'sharp'

const graphColor = '#111318'
const iconSource = await readFile('brand/icon.svg', 'utf8')
const icon = Buffer.from(iconSource)
const logoSource = await readFile('brand/logo.svg', 'utf8')
const logo = Buffer.from(logoSource)
await mkdir('public/icons', { recursive: true })

function createIco(images: readonly { width: number; image: Buffer }[]) {
  const directory = Buffer.alloc(6 + 16 * images.length)
  directory.writeUInt16LE(1, 2)
  directory.writeUInt16LE(images.length, 4)
  let imageOffset = directory.length

  images.forEach(({ width, image }, index) => {
    const entryOffset = 6 + 16 * index
    directory.writeUInt8(width, entryOffset)
    directory.writeUInt8(width, entryOffset + 1)
    directory.writeUInt16LE(1, entryOffset + 4)
    directory.writeUInt16LE(32, entryOffset + 6)
    directory.writeUInt32LE(image.length, entryOffset + 8)
    directory.writeUInt32LE(imageOffset, entryOffset + 12)
    imageOffset += image.length
  })

  return Buffer.concat([directory, ...images.map(({ image }) => image)])
}

const faviconImages = await Promise.all([16, 32, 48].map(async width => ({
  width,
  image: await sharp(icon).resize(width, width).png().toBuffer(),
})))

const favicon = iconSource
  .replace('<rect ', '<rect class="tile" ')
  .replace('  <rect', '  <style>@media (prefers-color-scheme: dark) { .tile { stroke: #626773; stroke-width: 12px; } }</style>\n  <rect')
const lightLogo = logoSource
  .replace('  <path fill="#B7FF00"', '  <rect width="140" height="160" rx="24" fill="#111318"/>\n  <path fill="#B7FF00"')
  .replace('fill="#FFFFFF"', 'fill="#111318"')
const ogLogo = await sharp(logo).resize({ width: 730 }).png().toBuffer()

await Promise.all([
  writeFile('brand/logo-light.svg', lightLogo),
  writeFile('public/favicon.svg', favicon),
  writeFile('public/favicon.ico', createIco(faviconImages)),
  ...faviconImages.filter(({ width }) => width < 48).map(({ width, image }) =>
    writeFile(`public/favicon-${width}x${width}.png`, image),
  ),
  sharp(icon).resize(180, 180).flatten({ background: graphColor }).png().toFile('public/apple-touch-icon.png'),
  ...[192, 512].flatMap(size => {
    const padding = Math.floor(size * 0.13)
    return [
      sharp(icon).resize(size, size).png().toFile(`public/icons/icon-${size}.png`),
      sharp(icon)
        .resize(size - padding * 2, size - padding * 2)
        .extend({ top: padding, bottom: padding, left: padding, right: padding, background: graphColor })
        .flatten({ background: graphColor })
        .png()
        .toFile(`public/icons/maskable-${size}.png`),
    ]
  }),
  sharp({ create: { width: 1200, height: 630, channels: 3, background: graphColor } })
    .composite([{ input: ogLogo, gravity: 'center' }])
    .png()
    .toFile('public/og-image.png'),
])
