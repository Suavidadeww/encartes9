import type { FinanceRecord, Plan, PlanFields, Subscription } from '../features/commercial/types'
import type { Advertiser, AdvertiserFields, Campaign, SponsoredSlot } from '../features/ads/ad-admin-data'
import type { Flyer, FlyerFile } from '../features/flyers/flyer-data'

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type CatalogRow = {
  id: string
  name: string
  slug: string
  search_name: string
  active: boolean
  created_at: string
  updated_at: string
  deleted_at: string | null
}

type CatalogInsert = Pick<CatalogRow, 'name' | 'slug'> &
  Partial<Pick<CatalogRow, 'id' | 'active' | 'deleted_at'>>

export type CityRow = CatalogRow & { state: string; is_default: boolean }
export type CategoryRow = CatalogRow & { sort_order: number }

type SupermarketFields = {
  city_id: string
  category_id: string
  logo_url: string | null
  address: string | null
  phone: string | null
  whatsapp: string | null
  website_url: string | null
  social_links: Json
  description: string | null
}
export type SupermarketRow = CatalogRow & SupermarketFields & { plan_id: string | null }

export type CityInput = CatalogInsert & Pick<CityRow, 'state'>
export type CategoryInput = CatalogInsert & Partial<Pick<CategoryRow, 'sort_order'>>
export type SupermarketInput = CatalogInsert & Pick<SupermarketFields, 'city_id' | 'category_id'> &
  Partial<Omit<SupermarketFields, 'city_id' | 'category_id'>>

type CatalogTable<Row, Insert> = { Row: Row; Insert: Insert; Update: Partial<Insert>; Relationships: [] }

export type HistoryRow = { id: string; action: string; created_at: string; changed_fields: string[] }

export type Database = {
  public: {
    Tables: {
      cities: CatalogTable<CityRow, CityInput>
      advertisers: CatalogTable<Advertiser, AdvertiserFields & { deleted_at?: string | null }>
      ad_slots: CatalogTable<SponsoredSlot, Pick<SponsoredSlot, 'enabled'>>
      ad_campaigns: CatalogTable<Campaign, Partial<Pick<Campaign, 'status' | 'deleted_at'>>>
      ad_clicks: CatalogTable<{ id: string; campaign_id: string }, never>
      admin_logs: CatalogTable<{ id: string; action: string; entity_table: string; entity_id: string | null;
        before_data: Json; after_data: Json; created_at: string }, never>
      site_settings: CatalogTable<{ id: string; setting_key: string; value: Json; updated_at: string },
        { setting_key: string; value: Json }>
      categories: CatalogTable<CategoryRow, CategoryInput>
      supermarkets: CatalogTable<SupermarketRow, SupermarketInput>
      plans: CatalogTable<Plan, PlanFields>
      subscriptions: CatalogTable<Subscription, never>
      financial_records: CatalogTable<FinanceRecord, never>
      flyers: CatalogTable<Flyer & { deleted_at: string | null }, never>
      flyer_files: CatalogTable<FlyerFile & { flyer_id: string }, never>
    }
    Views: { financial_records_v: { Row: FinanceRecord; Relationships: [] } }
    Functions: {
      write_subscription: { Args: { target: string | null; version: string | null; operation: string; fields: Json }; Returns: string }
      owner_market_plan: { Args: { target: string }; Returns: string | null }
      market_view_report: { Args: { target: string }; Returns: number | null }
      admin_dashboard: { Args: never; Returns: Json }
      analytics_report: { Args: { first_day: string; last_day: string; bin: 'day' | 'week' | 'month' }; Returns: Json }
      campaign_click_total: { Args: { target: string }; Returns: number | null }
      current_admin_role: { Args: never; Returns: string | null }
      flyer_limits: { Args: never; Returns: Json }
      flyer_alerts: { Args: never; Returns: Json }
      write_flyer: { Args: { flyer_id: string | null; expected_version: string | null; operation: string; fields: Json }; Returns: Json }
      reorder_flyer_files: { Args: { target: string; version: string; ordered_ids: string[] }; Returns: undefined }
      set_default_city: { Args: { target_city_id: string | null }; Returns: boolean }
      supermarket_history: { Args: { target_market_id: string; row_offset: number }; Returns: HistoryRow[] }
    }
    Enums: Record<never, never>
    CompositeTypes: Record<never, never>
  }
}
