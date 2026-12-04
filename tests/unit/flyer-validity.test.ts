import { describe, expect, it } from 'vitest'
import { detectFlyerMime } from '../../supabase/functions/_shared/file-signature'
import { parseFlyerValidity, saoPauloDay, validityInRange } from '../../supabase/functions/_shared/validity'

describe('flyer originals', () => {
  it('detects formats from their signatures', () => {
    const bytes = (text: string) => new TextEncoder().encode(text)
    expect(detectFlyerMime(bytes('%PDF-1.7'))).toBe('application/pdf')
    expect(detectFlyerMime(bytes('RIFFxxxxWEBP'))).toBe('image/webp')
    expect(detectFlyerMime(Uint8Array.from([255, 216, 255]))).toBe('image/jpeg')
    expect(detectFlyerMime(Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe('image/png')
    expect(detectFlyerMime(bytes('arquivo.jpg'))).toBeNull()
  })
})

describe('flyer validity', () => {
  it.each([
    ['Ofertas válidas de 02 a 08/12', '2026-12-03', '2026-12-02', '2026-12-08'],
    ['Válido de 28/11 a 04/12', '2026-12-01', '2026-11-28', '2026-12-04'],
    ['Válido de 29/12 a 03/01', '2026-12-29', '2026-12-29', '2027-01-03'],
    ['Ofertas até 15 de dezembro', '2026-12-03', null, '2026-12-15'],
    ['Promoção até 15/12/26', '2026-12-03', null, '2026-12-15'],
    ['Válido de quinta a domingo', '2026-12-03', '2026-12-03', '2026-12-06'],
  ])('reads %s within the upload window', (text, today, start, end) => {
    expect(parseFlyerValidity(text, today)).toMatchObject({ valid_from: start, valid_until: end })
  })

  it('rejects missing dates, impossible dates, expired dates and long ranges', () => {
    expect(parseFlyerValidity('Oferta enquanto durarem os estoques\nArroz 15,99', '2026-12-03')).toBeNull()
    expect(parseFlyerValidity('Ofertas até 31/02/2027', '2026-12-03')).toBeNull()
    expect(parseFlyerValidity('Ofertas até 01/12/2026', '2026-12-03')).toBeNull()
    expect(validityInRange({ valid_from: '2026-12-04', valid_until: '2027-02-04', confidence: 1, evidence: '' }, '2026-12-03', 45)).toBe(false)
    expect(saoPauloDay(new Date('2026-12-03T02:59:59Z'))).toBe('2026-12-02')
  })
})
