import { describe, expect, it } from 'vitest'
import { phoneLink, readPage, readTerm, updateParams, validSlug, webLink } from '../../src/features/public/catalog-state'

describe('public catalog URLs', () => {
  it('keeps the PWA source and removes empty filters', () => {
    const input = new URLSearchParams('source=pwa&q=old&pagina=2')
    expect(updateParams(input, { q: 'São José', pagina: '', categoria: 'mercados' }))
      .toBe('?source=pwa&q=S%C3%A3o+Jos%C3%A9&categoria=mercados')
    expect(input.get('q')).toBe('old')
    expect(readTerm(' São José ')).toBe('São José')
    expect(readPage('0')).toBe(1)
    expect(readPage('5000')).toBe(1001)
    expect(readPage('-1')).toBe(1)
    expect(validSlug('ponta-grossa')).toBe(true)
    expect(validSlug('../admin')).toBe(false)
  })

  it('limits external market links to the expected protocols and formats', () => {
    expect(webLink('javascript:alert(1)')).toBeNull()
    expect(webLink('https://owner:pass@example.test')).toBeNull()
    expect(webLink('https://example.test')).toBe('https://example.test/')
    expect(phoneLink('(42) 99999-1234', true)).toBe('https://wa.me/5542999991234')
    expect(phoneLink('+55 42 3222-1234')).toBe('tel:+554232221234')
    expect(phoneLink(null, true)).toBeNull()
  })
})
