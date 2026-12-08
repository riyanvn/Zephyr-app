import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ErrorNote } from '../../components/Layout'
import { isPasswordTooLong, type Profile } from '../../lib/auth'
import { friendlyError } from '../../lib/errors'
import { formatIST, formatRupees } from '../../lib/format'
import type { AdminOrder } from '../../lib/grouping'
import { useAuth } from '../auth/useAuth'
import {
  fetchAdminOrders,
  fetchResident,
  setActive,
  setPassword,
  setRole,
  setUsername,
  shownError,
  updateProfile,
} from './adminApi'
import { buttonClass, FieldBox, inputClass, primaryClass } from './fields'
import { StatusBadges } from './ResidentsPage'
import { STATUS_LABEL, STATUS_STYLE } from '../../lib/statusStyle'

type Msg = { section: string; error?: string; notice?: string }

function Section({ title, msg, section, children }: { title: string; msg: Msg | null; section: string; children: ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-stone-200">
      <h2 className="font-bold">{title}</h2>
      {children}
      {msg?.section === section && msg.error && <ErrorNote message={msg.error} />}
      {msg?.section === section && msg.notice && (
        <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-900">
          {msg.notice}
        </p>
      )}
    </section>
  )
}

export default function ResidentDetailPage() {
  const { id = '' } = useParams()
  const { profile: me } = useAuth()
  const [resident, setResident] = useState<Profile | null | undefined>(undefined)
  const [orders, setOrders] = useState<AdminOrder[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [msg, setMsg] = useState<Msg | null>(null)
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState('')
  const [apartment, setApartment] = useState('')
  const [username, setUsernameDraft] = useState('')
  const [password, setPasswordDraft] = useState('')
  const [showPassword, setShowPassword] = useState(false)

  const show = useCallback((r: Profile | null) => {
    setResident(r)
    if (r) {
      setName(r.full_name)
      setApartment(r.apartment)
      setUsernameDraft(r.username)
    }
  }, [])

  useEffect(() => {
    // Order history reuses the admin orders list, filtered here (fine at this scale).
    Promise.all([fetchResident(id), fetchAdminOrders(null, null)]).then(
      ([r, all]) => {
        show(r)
        setOrders(all.filter((o) => o.customer_id === id))
      },
      (e: unknown) => setLoadError(friendlyError(e)),
    )
  }, [id, show])

  /**
   * Runs one change, then reloads the profile so the screen shows what the server stored.
   * If only the reload fails, the change still counts as done, with a note to reload.
   */
  async function run(section: string, action: () => Promise<void>, notice?: string, after?: () => void) {
    setBusy(true)
    setMsg(null)
    try {
      await action()
    } catch (e) {
      setMsg({ section, error: shownError(e) })
      setBusy(false)
      return
    }
    after?.()
    try {
      show(await fetchResident(id))
      setMsg({ section, notice })
    } catch {
      const stale = 'Could not refresh this page, so reload it to see the latest.'
      setMsg({ section, notice: notice ? `${notice.replace(/\.?$/, '.')} ${stale}` : stale })
    }
    setBusy(false)
  }

  if (loadError) return <ErrorNote message={loadError} />
  if (resident === undefined) return <p className="text-stone-500">Loading...</p>
  if (resident === null) return <p className="text-stone-600">That resident was not found.</p>

  const isSelf = me?.id === resident.id
  const submit = (fn: () => void) => (e: FormEvent) => {
    e.preventDefault()
    fn()
  }

  return (
    <div className="space-y-4">
      <Link to="/admin/residents" className="inline-flex min-h-11 items-center text-sm font-semibold text-emerald-800 underline">
        All residents
      </Link>

      <div data-testid="resident-summary" className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-stone-200">
        <div className="flex items-start justify-between gap-3">
          <h1 className="min-w-0 break-words text-xl font-bold">{resident.full_name}</h1>
          <StatusBadges p={resident} />
        </div>
        <p className="break-all text-sm text-stone-600">
          {resident.apartment} · @{resident.username}
        </p>
      </div>

      <Section title="Details" section="details" msg={msg}>
        <form
          onSubmit={submit(() => void run('details', () => updateProfile(resident.id, name, apartment), 'Details saved'))}
          className="space-y-3"
        >
          <FieldBox label="Name">
            <input value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
          </FieldBox>
          <FieldBox label="Apartment" hint="Spaces and dashes are removed, so 2-b becomes 2B">
            <input value={apartment} onChange={(e) => setApartment(e.target.value)} className={inputClass} />
          </FieldBox>
          <button type="submit" disabled={busy} className={primaryClass}>
            Save details
          </button>
        </form>
      </Section>

      <Section title="Username" section="username" msg={msg}>
        <form
          onSubmit={submit(() => void run('username', () => setUsername(resident.id, username), 'Username changed'))}
          className="space-y-3"
        >
          <FieldBox label="Username" hint={`${resident.full_name} logs in with this`}>
            <input
              value={username}
              autoCapitalize="none"
              autoCorrect="off"
              onChange={(e) => setUsernameDraft(e.target.value)}
              className={inputClass}
            />
          </FieldBox>
          <button type="submit" disabled={busy} className={primaryClass}>
            Change username
          </button>
        </form>
      </Section>

      <Section title="Password" section="password" msg={msg}>
        <form
          onSubmit={submit(() => {
            if (password.length < 6) return setMsg({ section: 'password', error: friendlyError(new Error('password_too_short')) })
            if (isPasswordTooLong(password)) return setMsg({ section: 'password', error: friendlyError(new Error('password_too_long')) })
            void run(
              'password',
              () => setPassword(resident.id, password),
              `Password updated. Tell ${resident.full_name} their new password.`,
              () => setPasswordDraft(''),
            )
          })}
          className="space-y-3"
        >
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <FieldBox label="New password">
                <input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPasswordDraft(e.target.value)}
                  className={inputClass}
                />
              </FieldBox>
            </div>
            <button
              type="button"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              onClick={() => setShowPassword((s) => !s)}
              className={buttonClass}
            >
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </div>
          <p className="text-xs text-stone-600">At least 6 characters. Existing passwords cannot be shown.</p>
          <button type="submit" disabled={busy} className={primaryClass}>
            Set password
          </button>
        </form>
      </Section>

      <Section title="Account" section="account" msg={msg}>
        <div className="flex flex-wrap gap-2">
          {!isSelf && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run('account', () => setRole(resident.id, resident.role === 'admin' ? 'resident' : 'admin'))}
              className={buttonClass}
            >
              {resident.role === 'admin' ? 'Remove admin' : 'Make admin'}
            </button>
          )}
          {!isSelf && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run('account', () => setActive(resident.id, !resident.active))}
              className={`${buttonClass} ${resident.active ? 'text-red-800' : ''}`}
            >
              {resident.active ? 'Deactivate' : 'Reactivate'}
            </button>
          )}
        </div>
        {isSelf && <p className="text-sm text-stone-600">This is your own account, so it cannot be switched off or demoted here.</p>}
      </Section>

      <section>
        <h2 className="mb-2 font-bold">Order history</h2>
        {orders.length === 0 ? (
          <p className="text-stone-600">No orders yet.</p>
        ) : (
          <ul className="space-y-2">
            {orders.map((o) => (
              <li key={o.id} data-testid="resident-order" className="rounded-xl bg-white p-3 shadow-sm ring-1 ring-stone-200">
                <div className="flex items-start justify-between gap-3">
                  <p className="font-semibold">Order #{o.id}</p>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_STYLE[o.status]}`}>
                    {STATUS_LABEL[o.status]}
                  </span>
                </div>
                <p className="text-xs text-stone-600">{formatIST(o.created_at)}</p>
                <p className="mt-1 break-words text-sm">{o.items.map((it) => `${it.quantity} x ${it.product_name}`).join(', ')}</p>
                <p className="mt-1 text-right text-sm font-bold">{formatRupees(o.total_paise)}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
