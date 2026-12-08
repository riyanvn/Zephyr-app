import type { Session } from '@supabase/supabase-js'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Profile } from '../../lib/auth'
import { supabase } from '../../lib/supabase'
import { AuthContext, type AuthState } from './useAuth'

const PROFILE_COLUMNS = 'id, username, full_name, apartment, role, active'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [sessionReady, setSessionReady] = useState(false)
  const [loaded, setLoaded] = useState<{ userId: string; profile: Profile | null } | null>(null)

  useEffect(() => {
    let cancelled = false
    void supabase.auth.getSession().then(({ data }) => {
      if (cancelled) return
      setSession((current) => current ?? data.session)
      setSessionReady(true)
    })
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next)
      setSessionReady(true)
    })
    return () => {
      cancelled = true
      data.subscription.unsubscribe()
    }
  }, [])

  const userId = session?.user.id ?? null
  useEffect(() => {
    if (!userId) return
    let cancelled = false
    void supabase
      .from('profiles')
      .select(PROFILE_COLUMNS)
      .eq('id', userId)
      .then(({ data }) => {
        if (cancelled) return
        const row = (data as Profile[] | null)?.[0] ?? null
        setLoaded({ userId, profile: row })
      })
    return () => {
      cancelled = true
    }
  }, [userId])

  const profile = userId && loaded?.userId === userId ? loaded.profile : null
  const loading = !sessionReady || (userId !== null && loaded?.userId !== userId)

  const value = useMemo<AuthState>(
    () => ({
      session,
      profile,
      loading,
      signOut: async () => {
        await supabase.auth.signOut()
      },
    }),
    [session, profile, loading],
  )

  return <AuthContext value={value}>{children}</AuthContext>
}
