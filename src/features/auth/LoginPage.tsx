import { useState, type FormEvent } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { AuthShell, ErrorNote, Field, PrimaryButton, Spinner } from '../../components/Layout'
import { homeFor, signIn } from '../../lib/auth'
import { friendlyError } from '../../lib/errors'
import { useAuth } from './useAuth'

export default function LoginPage() {
  const { session, profile, loading } = useAuth()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (loading) return <Spinner />
  if (session && profile) return <Navigate to={homeFor(profile.role)} replace />

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await signIn(username, password)
    } catch (err) {
      setError(friendlyError(err))
      setBusy(false)
    }
  }

  return (
    <AuthShell title="Log in">
      <form onSubmit={onSubmit} className="space-y-4">
        <Field
          label="Username"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          required
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <ErrorNote message={error} />
        <PrimaryButton type="submit" disabled={busy}>
          {busy ? 'Logging in...' : 'Log in'}
        </PrimaryButton>
      </form>
      <p className="mt-5 text-center text-sm text-stone-600">
        New here?{' '}
        <Link to="/signup" className="font-semibold text-emerald-800 underline">
          Create an account
        </Link>
      </p>
    </AuthShell>
  )
}
