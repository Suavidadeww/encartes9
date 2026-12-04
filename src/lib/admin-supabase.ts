import { createClient } from '@supabase/supabase-js'
import type { Database } from '../types/database'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const publishableKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim()

export const adminSupabase = url && publishableKey ? createClient<Database>(url, publishableKey) : null

export type AdminSupabase = NonNullable<typeof adminSupabase>
