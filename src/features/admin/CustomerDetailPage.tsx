import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { CancelledSection, ShowCancelledBox } from '../../components/Cancelled'
import { ErrorNote } from '../../components/Layout'
import { isPasswordTooLong } from '../../lib/auth'
import { friendlyError } from '../../lib/errors'
import { formatIST, formatQuantity, formatRupees } from '../../lib/format'
import { splitCancelled, type AdminOrder } from '../../lib/grouping'
import { STATUS_LABEL, STATUS_STYLE } from '../../lib/statusStyle'
import { useAuth } from '../auth/useAuth'
import {
  addGroupMember,
  fetchAdminCustomers,
  fetchAdminOrders,
  fetchGroups,
  removeGroupMember,
  setActive,
  setPassword,
  setPhone,
  setRole,
  setUsername,
  shownError,
  updateProfile,
  type AdminCustomer,
  type AdminGroup,
} from './adminApi'
import { useAdminAlerts } from './adminContext'
import { StatusBadges } from './CustomersPage'
import { buttonClass, FieldBox, inputClass, primaryClass } from './fields'

type Msg = { section: string; error?: string; notice?: string }

function Section({
  title,
  msg,
  section,
  children,
}: {
  title: string
  msg: Msg | null
  section: string
  children: ReactNode
}) {
  return (
    <section className="space-y-3 rounded-2xl border border-oat-border bg-white p-4 shadow-xs">
      <h2 className="font-bold text-ink">{title}</h2>
      {children}
      {msg?.section === section && msg.error && <ErrorNote message={msg.error} />}
      {msg?.section === section && msg.notice && (
        <p role="status" className="rounded-xl bg-sage px-3 py-2 text-sm font-medium text-forest">
          {msg.notice}
        </p>
      )}
    </section>
  )
}

const historyLine = (o: AdminOrder) => (
    <li key={o.id} data-testid="customer-order" className="rounded-xl bg-white p-3 shadow-sm ring-1 ring-stone-200">
      <div className="flex items-start justify-between gap-3">
        <p className="font-semibold">
          Order #{o.id} · {o.group_name}
        </p>
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_STYLE[o.status]}`}>
          {STATUS_LABEL[o.status]}
        </span>
      </div>
      <p className="text-xs text-stone-600">{formatIST(o.created_at)}</p>
      <p className="mt-1 break-words text-sm">{o.items.map((it) => `${formatQuantity(it.quantity, it.unit)} x ${it.product_name}`).join(', ')}</p>
      <p className="mt-1 text-right text-sm font-bold">{formatRupees(o.total_paise)}</p>
    </li>
)

export default function CustomerDetailPage() {
  const { id = '' } = useParams()
  const { profile: me } = useAuth()
  const { refreshAlerts } = useAdminAlerts()
  const [customer, setCustomer] = useState<AdminCustomer | null | undefined>(undefined)
  const [allGroups, setAllGroups] = useState<AdminGroup[]>([])
  const [orders, setOrders] = useState<AdminOrder[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [msg, setMsg] = useState<Msg | null>(null)
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState('')
  const [usernameDraft, setUsernameDraft] = useState('')
  const [address, setAddress] = useState('')
  const [phoneDraft, setPhoneDraft] = useState('')
  const [password, setPasswordDraft] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [addGroupId, setAddGroupId] = useState('')
  const [showCancelled, setShowCancelled] = useState(false)

  const show = useCallback((c: AdminCustomer | null, groupsList: AdminGroup[]) => {
    setCustomer(c)
    setAllGroups(groupsList)
    if (c) {
      setName(c.full_name)
      setUsernameDraft(c.username)
      setAddress(c.address ?? '')
      setPhoneDraft(c.phone)
      const memberIds = new Set(c.groups.map((g) => g.id))
      const firstAvail = groupsList.find((g) => !memberIds.has(g.id))
      setAddGroupId(firstAvail ? String(firstAvail.id) : '')
    }
  }, [])

  useEffect(() => {
    Promise.all([fetchAdminCustomers(), fetchGroups(), fetchAdminOrders(null, null)]).then(
      ([customers, groupsList, allOrders]) => {
        show(customers.find((c) => c.id === id) ?? null, groupsList)
        setOrders(allOrders.filter((o) => o.customer_id === id))
      },
      (e: unknown) => setLoadError(friendlyError(e)),
    )
  }, [id, show])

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
      const [customers, groupsList] = await Promise.all([fetchAdminCustomers(), fetchGroups(), refreshAlerts()])
      show(customers.find((c) => c.id === id) ?? null, groupsList)
      setMsg({ section, notice })
    } catch {
      const stale = 'Could not refresh this page, so reload it to see the latest.'
      setMsg({ section, notice: notice ? `${notice.replace(/\.?$/, '.')} ${stale}` : stale })
    }
    setBusy(false)
  }

  if (loadError) return <ErrorNote message={loadError} />
  if (customer === undefined) return <p className="text-stone-600">Loading...</p>
  if (customer === null) return <p className="text-stone-600">That customer was not found.</p>

  const isSelf = me?.id === customer.id
  const { live, cancelled } = splitCancelled(orders)
  const memberIds = new Set(customer.groups.map((g) => g.id))
  const availableGroups = allGroups.filter((g) => !memberIds.has(g.id))
  const submit = (fn: () => void) => (e: FormEvent) => {
    e.preventDefault()
    fn()
  }

  return (
    <div className="space-y-4">
      <Link to="/admin/customers" className="inline-flex min-h-11 items-center text-sm font-semibold text-forest underline underline-offset-2">
        All customers
      </Link>

      <div data-testid="customer-summary" className="rounded-2xl border border-oat-border bg-white p-4 shadow-xs">
        <div className="flex items-start justify-between gap-3">
          <h1 className="font-display min-w-0 break-words text-2xl font-semibold text-ink">{customer.full_name}</h1>
          <StatusBadges p={customer} />
        </div>
        <p className="break-all text-sm text-stone-600">
          @{customer.username} · {customer.phone}
          {customer.address ? ` · ${customer.address}` : ''}
        </p>
        <p className="mt-1 text-xs text-stone-600">
          Groups: {customer.groups.length > 0 ? customer.groups.map((g) => g.name).join(', ') : 'None'}
        </p>
      </div>

      <Section title="Details" section="details" msg={msg}>
        <form
          onSubmit={submit(() => void run('details', () => updateProfile(customer.id, name, address), 'Details saved'))}
          className="space-y-3"
        >
          <FieldBox label="Name">
            <input value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
          </FieldBox>
          <FieldBox label="Address (optional)">
            <input value={address} onChange={(e) => setAddress(e.target.value)} className={inputClass} />
          </FieldBox>
          <button type="submit" disabled={busy} className={primaryClass}>
            Save details
          </button>
        </form>
      </Section>

      <Section title="Username" section="username" msg={msg}>
        <form
          onSubmit={submit(() => void run('username', () => setUsername(customer.id, usernameDraft), 'Username changed'))}
          className="space-y-3"
        >
          <FieldBox label="Username" hint={`${customer.full_name} can log in with this`}>
            <input
              autoCapitalize="none"
              spellCheck={false}
              value={usernameDraft}
              onChange={(e) => setUsernameDraft(e.target.value)}
              className={inputClass}
            />
          </FieldBox>
          <button type="submit" disabled={busy} className={primaryClass}>
            Change username
          </button>
        </form>
      </Section>

      <Section title="Mobile number" section="phone" msg={msg}>
        <form
          onSubmit={submit(() => void run('phone', () => setPhone(customer.id, phoneDraft), 'Mobile number changed'))}
          className="space-y-3"
        >
          <FieldBox label="Mobile number" hint={`${customer.full_name} logs in with this`}>
            <input
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={phoneDraft}
              onChange={(e) => setPhoneDraft(e.target.value)}
              className={inputClass}
            />
          </FieldBox>
          <button type="submit" disabled={busy} className={primaryClass}>
            Change mobile number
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
              () => setPassword(customer.id, password),
              `Password updated. Tell ${customer.full_name} their new password.`,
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

      <Section title="Groups" section="groups" msg={msg}>
        {customer.groups.length === 0 ? (
          <p className="text-sm text-stone-600">Not in any group yet.</p>
        ) : (
          <ul className="divide-y divide-stone-200">
            {customer.groups.map((g) => (
              <li key={g.id} className="flex items-center justify-between gap-2 py-2">
                <Link to={`/admin/groups/${g.id}`} className="font-medium text-forest underline">
                  {g.name}
                </Link>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`Remove from ${g.name}`}
                  onClick={() => void run('groups', () => removeGroupMember(g.id, customer.id), `Removed from ${g.name}`)}
                  className={`${buttonClass} text-red-800`}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        {availableGroups.length > 0 && (
          <form
            onSubmit={submit(() => {
              if (!addGroupId) return
              void run('groups', () => addGroupMember(Number(addGroupId), customer.id), 'Added to group')
            })}
            className="flex items-end gap-2 pt-1"
          >
            <div className="min-w-0 flex-1">
              <FieldBox label="Add to group">
                <select value={addGroupId} onChange={(e) => setAddGroupId(e.target.value)} className={inputClass}>
                  {availableGroups.map((g) => (
                    <option key={g.id} value={String(g.id)}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </FieldBox>
            </div>
            <button type="submit" disabled={busy || !addGroupId} className={primaryClass}>
              Add
            </button>
          </form>
        )}
      </Section>

      <Section title="Account" section="account" msg={msg}>
        <div className="flex flex-wrap gap-2">
          {!isSelf && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run('account', () => setRole(customer.id, customer.role === 'admin' ? 'resident' : 'admin'))}
              className={buttonClass}
            >
              {customer.role === 'admin' ? 'Remove admin' : 'Make admin'}
            </button>
          )}
          {!isSelf && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run('account', () => setActive(customer.id, !customer.active))}
              className={`${buttonClass} ${customer.active ? 'text-red-800' : ''}`}
            >
              {customer.active ? 'Deactivate' : 'Reactivate'}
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
          <>
            <ul className="space-y-2">{live.map(historyLine)}</ul>
            {cancelled.length > 0 && <ShowCancelledBox checked={showCancelled} onChange={setShowCancelled} />}
            {showCancelled && cancelled.length > 0 && (
              <CancelledSection>
                <ul className="space-y-2">{cancelled.map(historyLine)}</ul>
              </CancelledSection>
            )}
          </>
        )}
      </section>
    </div>
  )
}
