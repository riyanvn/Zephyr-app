import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ErrorNote } from '../../components/Layout'
import { friendlyError } from '../../lib/errors'
import {
  addGroupMember,
  dismissSignup,
  fetchAdminCustomers,
  fetchGroups,
  shownError,
  type AdminCustomer,
  type AdminGroup,
} from './adminApi'
import { useAdminAlerts } from './adminContext'
import { buttonClass, inputClass, primaryClass } from './fields'

export function StatusBadges({ p }: { p: Pick<AdminCustomer, 'active' | 'role'> }) {
  return (
    <div className="flex shrink-0 flex-wrap justify-end gap-1">
      {p.role === 'admin' && (
        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-900">Admin</span>
      )}
      <span
        className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
          p.active ? 'bg-stone-100 text-stone-700' : 'bg-red-100 text-red-800'
        }`}
      >
        {p.active ? 'Active' : 'Switched off'}
      </span>
    </div>
  )
}

export default function CustomersPage() {
  const { refreshAlerts } = useAdminAlerts()
  const [searchParams, setSearchParams] = useSearchParams()
  const needsGroupOnly = searchParams.get('needsGroup') === '1'
  const [customers, setCustomers] = useState<AdminCustomer[] | null>(null)
  const [groups, setGroups] = useState<AdminGroup[]>([])
  const [selectedGroup, setSelectedGroup] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [search, setSearch] = useState('')

  const load = useCallback(async () => {
    try {
      const [custRows, groupRows] = await Promise.all([fetchAdminCustomers(), fetchGroups()])
      setCustomers(custRows)
      setGroups(groupRows)
      setError(null)
    } catch (e) {
      setError(friendlyError(e))
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    Promise.all([fetchAdminCustomers(), fetchGroups()]).then(
      ([custRows, groupRows]) => {
        if (cancelled) return
        setCustomers(custRows)
        setGroups(groupRows)
        setError(null)
      },
      (e: unknown) => {
        if (!cancelled) setError(friendlyError(e))
      },
    )
    return () => {
      cancelled = true
    }
  }, [])

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (customers ?? [])
      .filter((c) => !needsGroupOnly || c.needs_group)
      .filter(
        (c) => !q || c.full_name.toLowerCase().includes(q) || c.username.includes(q.replace(/^@/, '')) || c.phone.includes(q),
      )
      .sort((a, b) => (needsGroupOnly ? b.created_at.localeCompare(a.created_at) : a.full_name.localeCompare(b.full_name)))
  }, [customers, needsGroupOnly, search])

  async function act(userId: string, fn: () => Promise<void>) {
    setBusyId(userId)
    setError(null)
    try {
      await fn()
      await Promise.all([load(), refreshAlerts()])
    } catch (e) {
      setError(shownError(e))
    }
    setBusyId(null)
  }

  return (
    <>
      <h1 className="font-display mb-3 text-2xl font-semibold tracking-tight text-ink">Customers</h1>
      <div className="mb-3 space-y-2">
        <input
          type="search"
          aria-label="Search customers"
          placeholder="Search name, username or phone"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className={inputClass}
        />
        <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
          <input
            type="checkbox"
            checked={needsGroupOnly}
            onChange={(e) => setSearchParams(e.target.checked ? { needsGroup: '1' } : {})}
            className="size-5"
          />
          Needs a group only
        </label>
      </div>
      <ErrorNote message={error} />
      {!customers && !error && <p className="text-stone-600">Loading...</p>}
      {customers && shown.length === 0 && <p className="text-stone-600">No customers match.</p>}
      <ul className="space-y-2">
        {shown.map((c) => {
          const chosenGroupId = selectedGroup[c.id] ?? (groups[0] ? String(groups[0].id) : '')
          const busy = busyId === c.id
          return (
            <li
              key={c.id}
              data-testid="admin-customer"
              className="rounded-2xl border border-oat-border bg-white p-3.5 shadow-xs"
            >
              <Link
                to={`/admin/customers/${c.id}`}
                className="flex min-h-11 items-start justify-between gap-3 active:opacity-75"
              >
                <div className="min-w-0">
                  <p className="break-words font-semibold">{c.full_name}</p>
                  <p className="break-all text-sm text-stone-600">
                    @{c.username} · {c.phone}
                  </p>
                  <p className="text-xs text-stone-600">
                    {c.groups.length > 0 ? c.groups.map((g) => g.name).join(', ') : 'No group'}
                  </p>
                </div>
                <StatusBadges p={c} />
              </Link>
              {c.needs_group && (
                <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-stone-200 pt-2">
                  {groups.length > 0 && (
                    <>
                      <select
                        aria-label={`Group for ${c.full_name}`}
                        value={chosenGroupId}
                        disabled={busy}
                        onChange={(e) => setSelectedGroup((s) => ({ ...s, [c.id]: e.target.value }))}
                        className="min-h-11 min-w-0 flex-1 rounded-xl border border-oat-border bg-white px-2 text-sm text-ink"
                      >
                        {groups.map((g) => (
                          <option key={g.id} value={String(g.id)}>
                            {g.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        aria-label={`Add to group for ${c.full_name}`}
                        disabled={busy || !chosenGroupId}
                        onClick={() => void act(c.id, () => addGroupMember(Number(chosenGroupId), c.id))}
                        className={primaryClass}
                      >
                        Add to group
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    aria-label={`Dismiss ${c.full_name}`}
                    disabled={busy}
                    onClick={() => void act(c.id, () => dismissSignup(c.id))}
                    className={buttonClass}
                  >
                    Dismiss
                  </button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </>
  )
}
