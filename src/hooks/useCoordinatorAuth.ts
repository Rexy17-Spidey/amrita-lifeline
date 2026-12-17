import { useCallback, useEffect, useState } from 'react'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { verifyCurrentCoordinator } from '../lib/api'
import type { CoordinatorRecord } from '../types/database'

interface CoordinatorAuthState {
  loading: boolean
  coordinator: CoordinatorRecord | null
  error: string | null
  signOut: () => Promise<void>
  refresh: () => Promise<void>
}

export function useCoordinatorAuth(): CoordinatorAuthState {
  const [loading, setLoading] = useState(true)
  const [coordinator, setCoordinator] = useState<CoordinatorRecord | null>(null)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (!isSupabaseConfigured || !supabase) {
      setCoordinator(null)
      setLoading(false)
      return
    }

    setLoading(true)
    setError(null)
    try {
      const record = await verifyCurrentCoordinator()
      setCoordinator(record)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to verify coordinator session.')
      setCoordinator(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()

    if (!isSupabaseConfigured || !supabase) {
      return
    }

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(() => {
      void refresh()
    })

    return () => {
      subscription.unsubscribe()
    }
  }, [refresh])

  const signOut = useCallback(async () => {
    if (supabase) {
      await supabase.auth.signOut()
    }
    setCoordinator(null)
  }, [])

  return { loading, coordinator, error, signOut, refresh }
}
