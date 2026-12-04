import type { Json } from '../../types/database'

export const periods = ['monthly', 'yearly', 'one_time'] as const
export const benefits = {
  commercial_page: 'Página comercial',
  home_featured: 'Destaque na home',
  market_banner: 'Banner próprio',
  view_report: 'Relatório de visualizações',
} as const

export type PlanFields = {
  name: string; slug: string; price_cents: number; billing_period: typeof periods[number]
  max_active_flyers: number | null; benefits: Json; active: boolean
}
export type Plan = PlanFields & { id: string; updated_at: string; deleted_at: string | null }
export type Subscription = {
  id: string; supermarket_id: string; plan_id: string; starts_at: string; ends_at: string | null
  status: 'pending' | 'active' | 'ended' | 'cancelled'; approved_at: string | null
  approved_by: string | null; commercial_text: string | null; updated_at: string
}
export type SubscriptionOperation = 'save' | 'approve' | 'end' | 'cancel'

export type FinanceStatus = 'pending' | 'paid' | 'overdue' | 'cancelled'
export type FinanceRecord = {
  id: string; supermarket_id: string | null; advertiser_id: string | null
  subscription_id: string | null; campaign_id: string | null
  value_cents: number; due_on: string; received_on: string | null; payment_method: string | null
  status: FinanceStatus; notes: string | null; receipt_path: string | null
  created_at: string; updated_at: string
}

