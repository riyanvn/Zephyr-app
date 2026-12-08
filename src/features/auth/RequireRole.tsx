import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { Spinner } from '../../components/Layout'
import type { Role } from '../../lib/auth'
import { useAuth } from './useAuth'

function Blocked({ message }: { message: string }) {
  const { signOut } = useAuth()
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-stone-50 px-6 text-center">
      <p role="alert" className="max-w-xs text-lg font-medium text-stone-900">
        {message}
      </p>
      <button
        type="button"
        onClick={() => void signOut()}
        className="min-h-12 rounded-lg bg-emerald-800 px-6 font-semibold text-white"
      >
        Log out
      </button>
    </div>
  )
}

export function RequireRole({ role, children }: { role: Role; children: ReactNode }) {
  const { session, profile, loading } = useAuth()
  const location = useLocation()

  if (loading) return <Spinner />
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname }} />
  if (!profile) return <Blocked message="We could not load your account. Please try again." />
  if (!profile.active) return <Blocked message="Your account has been switched off. Please contact us." />
  if (profile.role !== role) return <Navigate to={profile.role === 'admin' ? '/admin/orders' : '/'} replace />
  return <>{children}</>
}
