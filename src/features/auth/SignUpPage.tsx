import { useState, type FormEvent } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { AuthShell, ErrorNote, Field, PrimaryButton, Spinner } from '../../components/Layout'
import { homeFor, signUp } from '../../lib/auth'
import { friendlyError } from '../../lib/errors'
import { useAuth } from './useAuth'

export default function SignUpPage() {
  const { session, profile, loading } = useAuth()
  const [username, setUsername] = useState('')
  const [fullName, setFullName] = useState('')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [address, setAddress] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (loading) return <Spinner />
  if (session && profile) return <Navigate to={homeFor(profile.role)} replace />

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await signUp({ username, fullName, phone, password, address })
    } catch (err) {
      setError(friendlyError(err))
      setBusy(false)
    }
  }

  return (
    <AuthShell title="Create your account" subtitle="Sign up to join a Zypher delivery group.">
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <Field
          label="Username"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          hint="For logging in. Letters, numbers, dots, dashes or underscores"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
        <Field
          label="Name"
          name="fullName"
          autoComplete="name"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
        />
        <Field
          label="Mobile number"
          name="phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          hint="10-digit Indian mobile number"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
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
        <Field
          label="Address (optional)"
          name="address"
          autoComplete="street-address"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
        <ErrorNote message={error} />
        <PrimaryButton type="submit" disabled={busy}>
          {busy ? 'Creating account...' : 'Sign up'}
        </PrimaryButton>
      </form>
      <p className="mt-6 text-center text-sm text-ink-muted">
        Already have an account?{' '}
        <Link to="/login" className="font-semibold text-forest underline underline-offset-2">
          Log in
        </Link>
      </p>
    </AuthShell>
  )
}
