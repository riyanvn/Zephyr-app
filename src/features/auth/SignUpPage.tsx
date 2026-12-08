import { useState, type FormEvent } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { AuthShell, ErrorNote, Field, PrimaryButton, Spinner } from '../../components/Layout'
import { homeFor, signUp } from '../../lib/auth'
import { friendlyError } from '../../lib/errors'
import { useAuth } from './useAuth'

export default function SignUpPage() {
  const { session, profile, loading } = useAuth()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [fullName, setFullName] = useState('')
  const [apartment, setApartment] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (loading) return <Spinner />
  if (session && profile) return <Navigate to={homeFor(profile.role)} replace />

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await signUp({ fullName, phone: username, password, address: apartment })
    } catch (err) {
      setError(friendlyError(err))
      setBusy(false)
    }
  }

  return (
    <AuthShell title="Create your account">
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <Field
          label="Your name"
          name="fullName"
          autoComplete="name"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
        />
        <Field
          label="Apartment"
          name="apartment"
          autoCapitalize="characters"
          hint="For example 4B"
          value={apartment}
          onChange={(e) => setApartment(e.target.value)}
        />
        <Field
          label="Username"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          hint="3 to 20 letters, numbers or underscores"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          hint="At least 6 characters"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <ErrorNote message={error} />
        <PrimaryButton type="submit" disabled={busy}>
          {busy ? 'Creating account...' : 'Sign up'}
        </PrimaryButton>
      </form>
      <p className="mt-5 text-center text-sm text-stone-600">
        Already have an account?{' '}
        <Link to="/login" className="font-semibold text-emerald-800 underline">
          Log in
        </Link>
      </p>
    </AuthShell>
  )
}
