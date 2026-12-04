import { describe, expect, it } from 'vitest'
import { normalizeSearch, toSlug } from '../../src/features/catalog/catalog-data'
import { readCatalogForm } from '../../src/features/catalog/catalog-form'

function form(values: Record<string, string>) {
  const input = new FormData()
  for (const [name, value] of Object.entries(values)) input.set(name, value)
  return input
}

describe('catalog forms', () => {
  it('normalizes accents for search and generates a valid address for a city', () => {
    expect(normalizeSearch('  AÇÃO José  ')).toBe('acao jose')
    expect(toSlug('São José, SP!')).toBe('sao-jose-sp')
    expect(readCatalogForm('cities', form({ name: ' São José ', state: 'SP', active: 'on' }), null)).toEqual({
      input: { kind: 'cities', values: { name: 'São José', slug: 'sao-jose', state: 'SP', active: true } },
    })
  })

  it('requires a valid state and preserves a signed integer category order', () => {
    expect(readCatalogForm('cities', form({ name: 'Cidade', state: 'ZZ' }), null)).toEqual({ error: 'Selecione a UF.' })
    expect(readCatalogForm('categories', form({ name: 'Açougues', sort_order: '-3' }), null)).toEqual({
      input: { kind: 'categories', values: { name: 'Açougues', slug: 'acougues', sort_order: -3, active: false } },
    })
  })

  it('accepts ordinary social profiles and rejects non-web URLs', () => {
    const fields = {
      name: 'Mercadão',
      city_id: '10000000-0000-4000-8000-000000000031',
      category_id: '20000000-0000-4000-8000-000000000031',
      logo_url: '',
      website_url: 'https://example.test/',
      phone: '',
      whatsapp: '',
      address: '',
      description: '',
      instagram: 'https://www.instagram.com/mercadao/',
      facebook: '',
      tiktok: '',
    }
    expect(readCatalogForm('supermarkets', form(fields), null)).toMatchObject({
      input: { values: { slug: 'mercadao', social_links: { instagram: fields.instagram } } },
    })
    expect(readCatalogForm('supermarkets', form({ ...fields, website_url: 'javascript:alert(1)' }), null)).toMatchObject({
      error: 'Informe um link HTTP ou HTTPS válido em site.',
    })
  })
})
