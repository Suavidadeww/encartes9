export const flyerMimeTypes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const
export type FlyerMime = typeof flyerMimeTypes[number]

export const extensions: Record<FlyerMime, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
}

export function detectFlyerMime(bytes: Uint8Array): FlyerMime | null {
  const match = (signature: number[], offset = 0) => signature.every((byte, index) => bytes[offset + index] === byte)
  if (match([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  if (match([0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (match([0x52, 0x49, 0x46, 0x46]) && match([0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp'
  if (match([0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf'
  return null
}
