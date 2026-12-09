import type { Session } from '@supabase/supabase-js'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Profile } from '../../lib/auth'
import { supabase } from '../../lib/supabase'
import { AuthContext, type AuthState } from './useAuth'

const PROFILE_COLUMNS = 'id, username, full_name, phone, address, role, active'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [sessionReady, setSessionReady] = useState(false)
  // attempt goes up on Retry, so the profile is fetched again (the spinner shows meanwhile).
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{ userId: string; attempt: number; profile: Profile | null } | null>(null)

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
    // A failed or unreadable fetch leaves the profile null, which RequireRole shows with a Retry button.
    const done = (profile: Profile | null) => {
      if (!cancelled) setLoaded({ userId, attempt, profile })
    }
    void supabase
      .from('profiles')
      .select(PROFILE_COLUMNS)
      .eq('id', userId)
      .then(
        ({ data }) => done((data as Profile[] | null)?.[0] ?? null),
        () => done(null),
      )
    return () => {
      cancelled = true
    }
  }, [userId, attempt])

  const current = userId !== null && loaded?.userId === userId && loaded.attempt === attempt
  const profile = current ? loaded.profile : null
  const loading = !sessionReady || (userId !== null && !current)

  const value = useMemo<AuthState>(
    () => ({
      session,
      profile,
      loading,
      signOut: async () => {
        await supabase.auth.signOut()
      },
      retryProfile: () => setAttempt((a) => a + 1),
    }),
    [session, profile, loading],
  )

  return <AuthContext value={value}>{children}</AuthContext>
}
