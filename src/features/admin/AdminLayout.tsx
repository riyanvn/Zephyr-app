import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { ErrorNote, Layout } from '../../components/Layout'
import { compareApartments } from '../../lib/apartments'
import { friendlyError } from '../../lib/errors'
import { filterOrders, istRangeToUtc, type AdminOrder } from '../../lib/grouping'
import { fetchAdminOrders } from './adminApi'
import { AdminContext } from './adminContext'

const tab = ({ isActive }: { isActive: boolean }) =>
  `flex min-h-11 items-center justify-center whitespace-nowrap rounded-lg px-2 text-sm font-semibold ${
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
  // Products and Residents have no order list, so the order search, filters and loading stay out of the way.
  const ordersView = !/^\/admin\/(products|residents)/.test(pathname)
  const [filters, setFilters] = useState<Filters>(EMPTY)
  const [panelOpen, setPanelOpen] = useState(false)
  const [includeAll, setIncludeAll] = useState(false)
  const [all, setAll] = useState<AdminOrder[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  const { from, to } = filters
  // Only the newest request may update the list, so a slow old response cannot overwrite a newer one.
  const latest = useRef(0)
  const load = useCallback(async () => {
    const id = ++latest.current
    const range = istRangeToUtc(from, to)
    try {
      const rows = await fetchAdminOrders(range.from, range.to)
      if (id !== latest.current) return
      setAll(rows)
      setError(null)
    } catch (e) {
      if (id === latest.current) setError(friendlyError(e))
    }
  }, [from, to])

  // Load on mount and whenever the date range changes.
  useEffect(() => {
    if (!ordersView) return
    const id = ++latest.current
    const range = istRangeToUtc(from, to)
    fetchAdminOrders(range.from, range.to).then(
      (rows) => {
        if (id !== latest.current) return
        setAll(rows)
        setError(null)
      },
      (e: unknown) => {
        if (id === latest.current) setError(friendlyError(e))
      },
    )
  }, [from, to, ordersView])

  const reload = useCallback(async () => {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }, [load])

  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setFilters((f) => ({ ...f, [k]: v }))

  // The selected value stays an option even when the date range leaves it with no orders.
  const apartments = useMemo(
    () => [...new Set([...(all ?? []).map((o) => o.apartment), ...(filters.apartment ? [filters.apartment] : [])])].sort(compareApartments),
    [all, filters.apartment],
  )
  const residents = useMemo(() => {
    const m = new Map<string, string>()
    for (const o of all ?? []) m.set(o.customer_id, o.full_name)
    if (filters.customerId && !m.has(filters.customerId)) m.set(filters.customerId, 'Selected resident (no orders in range)')
    return [...m].sort((a, b) => a[1].localeCompare(b[1]))
  }, [all, filters.customerId])

  const orders = useMemo(
    () =>
      filterOrders(all ?? [], {
        // The By views have their own pending / all switch instead of the status select.
        statuses: isList ? (filters.status ? [filters.status] : undefined) : includeAll ? undefined : ['pending'],
        paid: filters.paid === '' ? undefined : filters.paid === 'yes',
        refundDue: isList && filters.refundDue,
        apartment: filters.apartment,
        customerId: filters.customerId,
        search: filters.search,
      }),
    [all, filters, isList, includeAll],
  )

  const activeCount =
    [filters.status && isList, filters.paid, isList && filters.refundDue, filters.apartment, filters.customerId, filters.from, filters.to].filter(Boolean).length

  return (
    <Layout>
      <nav aria-label="Admin" className="mb-4 grid grid-cols-6 gap-2">
        <NavLink to="/admin/orders" end className={(s) => `${tab(s)} col-span-2`}>
          Orders
        </NavLink>
        <NavLink to="/admin/by-apartment" className={(s) => `${tab(s)} col-span-2`}>
          By apartment
        </NavLink>
        <NavLink to="/admin/by-product" className={(s) => `${tab(s)} col-span-2`}>
          By product
        </NavLink>
        <NavLink to="/admin/products" className={(s) => `${tab(s)} col-span-3`}>
          Products
        </NavLink>
        <NavLink to="/admin/residents" className={(s) => `${tab(s)} col-span-3`}>
          Residents
        </NavLink>
      </nav>

      {!ordersView ? (
        <Outlet />
      ) : (
        <>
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
                {from && to && from > to && (
                  <p role="status" className="col-span-2 text-sm font-medium text-red-800">
                    The From date is after the To date, so no orders can match.
                  </p>
                )}
                {isList && (
                  <label className="col-span-2 flex min-h-11 items-center gap-3 text-sm font-medium">
                    <input
                      type="checkbox"
                      checked={filters.refundDue}
                      onChange={(e) => set('refundDue', e.target.checked)}
                      className="size-5"
                    />
                    Refund due only
                  </label>
                )}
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
        </>
      )}
    </Layout>
  )
}
