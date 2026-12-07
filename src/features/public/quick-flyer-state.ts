import type { Location } from 'react-router-dom'
import { loadCatalog } from './catalog-api'
import type { CatalogFlyer } from './catalog-api'

export type FlyerGallery = { city: string; page: number; items: CatalogFlyer[]; hasMore: boolean }

export type QuickFlyerState = {
  background: Location
  card: CatalogFlyer
  gallery?: FlyerGallery
}

export const flyerPath = (card: CatalogFlyer) => `/${card.city_slug}/encarte/${card.slug}`

export function flyerCatalogQuery(city: string, page: number, market?: string) {
  return {
    queryKey: ['public-catalog', city, market ?? '', page],
    queryFn: ({ signal }: { signal: AbortSignal }) => loadCatalog({ city, market, page }, signal),
    staleTime: 10_000,
  }
}
