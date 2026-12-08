import { useCallback, useEffect, useMemo, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { ErrorNote, Layout } from '../../components/Layout'
import { compareApartments } from '../../lib/apartments'
import { friendlyError } from '../../lib/errors'
import { filterOrders, istRangeToUtc, type AdminOrder } from '../../lib/grouping'
import { fetchAdminOrders } from './adminApi'
import { AdminContext } from './adminContext'

const tab = ({ isActive }: { isActive: boolean }) =>
  `flex min-h-11 flex-1 items-center justify-center whitespace-nowrap rounded-lg px-2 text-sm font-semibold ${
    isActive
      ? 'bg-emerald-800 text-white'
      : 'bg-white text-stone-800 ring-1 ring-stone-300 active:bg-stone-100'
  }`

const control =
  'min-h-11 w-full rounded-lg border border-stone-300 bg-white px-3 text-base text-stone-900'

type Filters = {
  status: string
  paid: '' | 'yes' | 'no'
  refundDue: boolean
  apartment: string
  customerId: string
  search: string
  from: string
  to: string
}

const EMPTY: Filters = {
  status: '',
  paid: '',
  refundDue: false,
  apartment: '',
  customerId: '',
  search: '',
  from: '',
  to: '',
}

export default function AdminLayout() {
  const { pathname } = useLocation()
  const isList = pathname === '/admin/orders'
  const [filters, setFilters] = useState<Filters>(EMPTY)
  const [panelOpen, setPanelOpen] = useState(false)
  const [includeAll, setIncludeAll] = useState(false)
  const [all, setAll] = useState<AdminOrder[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  const { from, to } = filters
  const load = useCallback(async () => {
    const range = istRangeToUtc(from, to)
    try {
      setAll(await fetchAdminOrders(range.from, range.to))
      setError(null)
    } catch (e) {
      setError(friendlyError(e))
    }
  }, [from, to])

  // Load on mount and whenever the date range changes.
  useEffect(() => {
    const range = istRangeToUtc(from, to)
    let stale = false
    fetchAdminOrders(range.from, range.to).then(
      (rows) => {
        if (stale) return
        setAll(rows)
        setError(null)
      },
      (e: unknown) => {
        if (!stale) setError(friendlyError(e))
      },
    )
    return () => {
      stale = true
    }
  }, [from, to])

  const reload = useCallback(async () => {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }, [load])

  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setFilters((f) => ({ ...f, [k]: v }))

  const apartments = useMemo(
    () => [...new Set((all ?? []).map((o) => o.apartment))].sort(compareApartments),
    [all],
  )
  const residents = useMemo(() => {
    const m = new Map<string, string>()
    for (const o of all ?? []) m.set(o.customer_id, o.full_name)
    return [...m].sort((a, b) => a[1].localeCompare(b[1]))
  }, [all])

  const orders = useMemo(
    () =>
      filterOrders(all ?? [], {
        // The By views have their own pending / all switch instead of the status select.
        statuses: isList ? (filters.status ? [filters.status] : undefined) : includeAll ? undefined : ['pending'],
        paid: filters.paid === '' ? undefined : filters.paid === 'yes',
        refundDue: filters.refundDue,
        apartment: filters.apartment,
        customerId: filters.customerId,
        search: filters.search,
      }),
    [all, filters, isList, includeAll],
  )

  const activeCount =
    [filters.status && isList, filters.paid, filters.refundDue, filters.apartment, filters.customerId, filters.from, filters.to].filter(Boolean).length

  return (
    <Layout>
      <nav aria-label="Admin" className="mb-4 flex gap-2">
        <NavLink to="/admin/orders" end className={tab}>
          Orders
        </NavLink>
        <NavLink to="/admin/by-apartment" className={tab}>
          By apartment
        </NavLink>
        <NavLink to="/admin/by-product" className={tab}>
          By product
        </NavLink>
      </nav>

      <div className="mb-3 space-y-2">
        <div className="flex gap-2">
          <input
            type="search"
            aria-label="Search name or username"
            placeholder="Search name or username"
            value={filters.search}
            onChange={(e) => set('search', e.target.value)}
            className={`${control} min-w-0 flex-1`}
          />
          <button
            type="button"
            aria-expanded={panelOpen}
            aria-controls="admin-filters"
            onClick={() => setPanelOpen((o) => !o)}
            className="min-h-11 shrink-0 whitespace-nowrap rounded-lg border border-stone-300 bg-white px-3 text-sm font-semibold text-stone-800 active:bg-stone-100"
          >
            {activeCount > 0 ? `Filters (${activeCount})` : 'Filters'}
          </button>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void reload()}
            className="min-h-11 shrink-0 whitespace-nowrap rounded-lg border border-stone-300 bg-white px-3 text-sm font-semibold text-stone-800 active:bg-stone-100 disabled:opacity-60"
          >
            {refreshing ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>

        {panelOpen && (
          <div id="admin-filters" className="grid grid-cols-2 gap-3 rounded-xl bg-white p-3 ring-1 ring-stone-200">
            {isList && (
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-stone-700">Status</span>
                <select value={filters.status} onChange={(e) => set('status', e.target.value)} className={control}>
                  <option value="">All</option>
                  <option value="pending">Pending</option>
                  <option value="completed">Completed</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </label>
            )}
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-stone-700">Paid</span>
              <select
                value={filters.paid}
                onChange={(e) => set('paid', e.target.value as Filters['paid'])}
                className={control}
              >
                <option value="">All</option>
                <option value="yes">Paid</option>
                <option value="no">Not paid</option>
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-stone-700">Apartment</span>
              <select value={filters.apartment} onChange={(e) => set('apartment', e.target.value)} className={control}>
                <option value="">All</option>
                {apartments.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-stone-700">Resident</span>
              <select value={filters.customerId} onChange={(e) => set('customerId', e.target.value)} className={control}>
                <option value="">All</option>
                {residents.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-stone-700">From date</span>
              <input type="date" value={filters.from} onChange={(e) => set('from', e.target.value)} className={control} />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-stone-700">To date</span>
              <input type="date" value={filters.to} onChange={(e) => set('to', e.target.value)} className={control} />
            </label>
            <label className="col-span-2 flex min-h-11 items-center gap-3 text-sm font-medium">
              <input
                type="checkbox"
                checked={filters.refundDue}
                onChange={(e) => set('refundDue', e.target.checked)}
                className="size-5"
              />
              Refund due only
            </label>
            <button
              type="button"
              onClick={() => setFilters((f) => ({ ...EMPTY, search: f.search }))}
              className="col-span-2 min-h-11 rounded-lg border border-stone-300 text-sm font-semibold active:bg-stone-100"
            >
              Clear filters
            </button>
          </div>
        )}

        {!isList && (
          <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
            <input
              type="checkbox"
              checked={includeAll}
              onChange={(e) => setIncludeAll(e.target.checked)}
              className="size-5"
            />
            Include completed and cancelled
          </label>
        )}
        <ErrorNote message={error} />
      </div>

      {all === null && !error ? (
        <p className="text-stone-500">Loading...</p>
      ) : (
        <AdminContext.Provider value={{ orders, reload }}>
          <Outlet />
        </AdminContext.Provider>
      )}
    </Layout>
  )
}
