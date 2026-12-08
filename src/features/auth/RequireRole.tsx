import type { ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import { Spinner } from '../../components/Layout'
import type { Role } from '../../lib/auth'
import { useAuth } from './useAuth'

function Blocked({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { signOut } = useAuth()
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-linen px-6 text-center">
      <p role="alert" className="max-w-xs text-lg font-medium text-ink">
        {message}
      </p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="min-h-12 rounded-xl bg-forest px-6 font-semibold text-white active:bg-forest-hover"
        >
          Retry
        </button>
      )}
      <button
        type="button"
        onClick={() => void signOut()}
        className={
          onRetry
            ? 'min-h-12 rounded-xl border border-oat-border bg-white px-6 font-semibold text-ink active:bg-oat'
            : 'min-h-12 rounded-xl bg-forest px-6 font-semibold text-white active:bg-forest-hover'
        }
      >
        Log out
      </button>
    </div>
  )
}

export function RequireRole({ role, children }: { role: Role; children: ReactNode }) {
  const { session, profile, loading, retryProfile } = useAuth()

  if (loading) return <Spinner />
  if (!session) return <Navigate to="/login" replace />
  if (!profile) return <Blocked message="We could not load your account. Please try again." onRetry={retryProfile} />
  if (!profile.active) return <Blocked message="Your account has been switched off. Please contact us." />
  if (profile.role !== role) return <Navigate to={profile.role === 'admin' ? '/admin/orders' : '/'} replace />
  return <>{children}</>
}
