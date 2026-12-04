import { createContext, useContext } from 'react'
import type { AdConfig } from './ad-config'
import type { PublicCampaign } from './ad-public-api'

export type Consent = { google: boolean; clicks: boolean; analytics: boolean }

type PublicAdsState = {
  config?: AdConfig | null
  campaigns: PublicCampaign[]
  consent?: Consent | null
  openPreferences?: () => void
}

export const PublicAds = createContext<PublicAdsState>({ campaigns: [] })
export const usePublicAds = () => useContext(PublicAds)

const key = 'encarte.publicidade.v1'
const sessions = { clicks: 'encarte.patrocinio.sessao', analytics: 'encarte.estatisticas.sessao' }

export function readConsent(): Consent | null {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (saved && typeof saved === 'object' && 'google' in saved && 'clicks' in saved
      && typeof saved.google === 'boolean' && typeof saved.clicks === 'boolean') {
      return { google: saved.google, clicks: saved.clicks, analytics: 'analytics' in saved && saved.analytics === true }
    }
  } catch { /* Use the default choice if local storage is unavailable. */ }
  return null
}

export function saveConsent(value: Consent) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* Keep the choice in memory. */ }
  clearUnusedSessions(value)
}

export function clearUnusedSessions(value: Consent | null) {
  try {
    if (!value?.clicks) sessionStorage.removeItem(sessions.clicks)
    if (!value?.analytics) sessionStorage.removeItem(sessions.analytics)
  } catch { /* Session storage can be unavailable. */ }
}

export function getAnonymousSession(kind: keyof typeof sessions) {
  const sessionKey = sessions[kind]
  try {
    const existing = sessionStorage.getItem(sessionKey)
    if (existing) return existing
    const identifier = crypto.randomUUID()
    sessionStorage.setItem(sessionKey, identifier)
    return identifier
  } catch { return null }
}

