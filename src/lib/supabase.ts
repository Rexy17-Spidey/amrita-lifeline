import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const rawUrl = import.meta.env.VITE_SUPABASE_URL?.trim() ?? ''
const rawAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() ?? ''

const isPlaceholderUrl =
  rawUrl === '' ||
  rawUrl.includes('your-project-id') ||
  !rawUrl.startsWith('https://')

const isPlaceholderKey =
  rawAnonKey === '' || rawAnonKey === 'your-supabase-anon-key'

export const isSupabaseConfigured: boolean = !isPlaceholderUrl && !isPlaceholderKey

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(rawUrl, rawAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    })
  : null
