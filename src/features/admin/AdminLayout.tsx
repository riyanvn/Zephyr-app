import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { ShowCancelledBox } from '../../components/Cancelled'
import { ErrorNote, Layout } from '../../components/Layout'
import { friendlyError } from '../../lib/errors'
import {
  filterOrders,
  istRangeToUtc,
  monthLabel,
  monthOfRange,
  monthRange,
  recentMonths,
  type AdminOrder,
} from '../../lib/grouping'
import { fetchAdminCustomers, fetchAdminOrders } from './adminApi'
import { AdminAlertsContext, AdminContext, AdminReloadContext } from './adminContext'
import OrderTotals from './OrderTotals'

const tab = ({ isActive }: { isActive: boolean }) =>
  `flex min-h-11 items-center justify-center whitespace-nowrap rounded-xl px-2 text-sm font-semibold ${
    isActive
      ? 'bg-forest text-white shadow-xs'
      : 'bg-white text-ink ring-1 ring-oat-border active:bg-oat'
  }`

/** The four order views share a row, with text small enough on a phone for "By customer". */
const view = 'col-span-3 !text-xs sm:!text-sm'

const control =
  'min-h-11 w-full rounded-xl border border-oat-border bg-white px-3 text-base text-ink focus:border-forest'

type Filters = {
  status: string
  paid: '' | 'yes' | 'no'
  confirmed: '' | 'yes' | 'no'
  refundDue: boolean
  groupId: string
  customerId: string
  search: string
  from: string
  to: string
}

const EMPTY: Filters = {
  status: '',
  paid: '',
  confirmed: '',
  refundDue: false,
  groupId: '',
  customerId: '',
  search: '',
  from: '',
  to: '',
}

export default function AdminLayout() {
  const { pathname } = useLocation()
  const isList = pathname === '/admin/orders'
  const ordersView = !/^\/admin\/(products|customers|groups|new-order)/.test(pathname)
  const [filters, setFilters] = useState<Filters>(EMPTY)
  const [panelOpen, setPanelOpen] = useState(false)
  const [pendingOnly, setPendingOnly] = useState(false)
  const [showCancelled, setShowCancelled] = useState(false)
  const [all, setAll] = useState<AdminOrder[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [exporting, setExporting] = useState<'all' | 'filtered' | null>(null)
  const [needsGroupCount, setNeedsGroupCount] = useState(0)

  const refreshAlerts = useCallback(async () => {
    try {
      const customers = await fetchAdminCustomers()
      setNeedsGroupCount(customers.filter((c) => c.needs_group).length)
    } catch {
      // Alert count is secondary to the screen's own error state.
    }
  }, [])

  useEffect(() => {
    void fetchAdminCustomers().then(
      (customers) => setNeedsGroupCount(customers.filter((c) => c.needs_group).length),
      () => {},
    )
  }, [pathname])

  const { from, to } = filters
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
    await Promise.all([load(), refreshAlerts()])
    setRefreshing(false)
  }, [load, refreshAlerts])

  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setFilters((f) => ({ ...f, [k]: v }))

  // The month quick pick is the date range when that range is one whole month.
  const month = monthOfRange(from, to)
  const monthValue = month || (from || to ? 'custom' : '')
  const [recent] = useState(() => recentMonths(Date.now(), 12))
  const months = month && !recent.includes(month) ? [...recent, month] : recent
  const pickMonth = useCallback((m: string) => {
    const range = m ? monthRange(m) : { from: '', to: '' }
    setFilters((f) => ({ ...f, ...range }))
  }, [])

  // Typing in search stays smooth: the list catches up after each key.
  const search = useDeferredValue(filters.search)

  const groups = useMemo(() => {
    const m = new Map<number, string>()
    for (const o of all ?? []) m.set(o.group_id, o.group_name)
    if (filters.groupId) {
      const id = Number(filters.groupId)
      if (!m.has(id)) m.set(id, 'Selected group (no orders in range)')
    }
    return [...m].sort((a, b) => a[1].localeCompare(b[1]))
  }, [all, filters.groupId])

  const customers = useMemo(() => {
    const m = new Map<string, string>()
    for (const o of all ?? []) m.set(o.customer_id, o.full_name)
    if (filters.customerId && !m.has(filters.customerId)) m.set(filters.customerId, 'Selected customer (no orders in range)')
    return [...m].sort((a, b) => a[1].localeCompare(b[1]))
  }, [all, filters.customerId])

  const matching = useCallback(
    (withCancelled: boolean) => {
      const pending = withCancelled ? ['pending', 'cancelled'] : ['pending']
      return filterOrders(all ?? [], {
        statuses: isList ? (filters.status ? [filters.status] : undefined) : pendingOnly ? pending : undefined,
        hideCancelled: !withCancelled,
        paid: filters.paid === '' ? undefined : filters.paid === 'yes',
        confirmed: filters.confirmed === '' ? undefined : filters.confirmed === 'yes',
        refundDue: isList && filters.refundDue,
        groupId: filters.groupId ? Number(filters.groupId) : undefined,
        customerId: filters.customerId,
        search,
      })
    },
    [all, filters.status, filters.paid, filters.confirmed, filters.refundDue, filters.groupId, filters.customerId, search, isList, pendingOnly],
  )
  const orders = useMemo(() => matching(showCancelled), [matching, showCancelled])
  // Hiding cancelled orders must not hide money that is still owed.
  const hiddenRefunds = useMemo(
    () => (showCancelled ? 0 : matching(true).filter((o) => o.refund_due && !orders.includes(o)).length),
    [matching, showCancelled, orders],
  )

  async function exportExcel(scope: 'all' | 'filtered') {
    setExporting(scope)
    setError(null)
    try {
      const target = scope === 'all' ? await fetchAdminOrders(null, null) : orders
      const { downloadOrdersExcel } = await import('../../lib/exportOrders')
      await downloadOrdersExcel(target, scope)
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setExporting(null)
    }
  }

  const activeCount = [
    filters.status && isList,
    filters.paid,
    filters.confirmed,
    isList && filters.refundDue,
    filters.groupId,
    filters.customerId,
    filters.from,
    filters.to,
  ].filter(Boolean).length

  const alertValue = useMemo(() => ({ needsGroupCount, refreshAlerts }), [needsGroupCount, refreshAlerts])
  const adminValue = useMemo(() => ({ orders, reload }), [orders, reload])

  return (
    <Layout>
      {/* Four ways to look at orders on the first row, the three things you manage below. */}
      <nav aria-label="Admin" className="mb-4 grid grid-cols-12 gap-2">
        <NavLink to="/admin/orders" end className={(s) => `${tab(s)} ${view}`}>
          Orders
        </NavLink>
        <NavLink to="/admin/by-group" className={(s) => `${tab(s)} ${view}`}>
          By group
        </NavLink>
        <NavLink to="/admin/by-customer" className={(s) => `${tab(s)} ${view}`}>
          By customer
        </NavLink>
        <NavLink to="/admin/by-product" className={(s) => `${tab(s)} ${view}`}>
          By product
        </NavLink>
        <NavLink to="/admin/products" className={(s) => `${tab(s)} col-span-4`}>
          Products
        </NavLink>
        <NavLink to="/admin/customers" className={(s) => `${tab(s)} col-span-4 gap-1`}>
          {({ isActive }) => (
            <>
              <span>Customers</span>
              {needsGroupCount > 0 && (
                <span
                  aria-label={`${needsGroupCount} need a group`}
                  className={`rounded-full px-1.5 py-0.5 text-xs font-bold ${
                    isActive ? 'bg-white text-forest' : 'bg-amber-200 text-amber-950'
                  }`}
                >
                  {needsGroupCount}
                </span>
              )}
            </>
          )}
        </NavLink>
        <NavLink to="/admin/groups" className={(s) => `${tab(s)} col-span-4`}>
          Groups
        </NavLink>
        <NavLink to="/admin/new-order" className={(s) => `${tab(s)} col-span-12 gap-1`}>
          <span aria-hidden="true">+</span> New order
        </NavLink>
      </nav>

      {needsGroupCount > 0 && (
        <Link
          to="/admin/customers?needsGroup=1"
          data-testid="signup-alert-banner"
          className="mb-4 flex min-h-11 items-center justify-between gap-2 rounded-xl bg-amber-100 px-4 py-2 text-sm font-semibold text-amber-950 ring-1 ring-amber-300 active:bg-amber-200"
        >
          <span>
            {needsGroupCount} {needsGroupCount === 1 ? 'new customer needs a group' : 'new customers need a group'}
          </span>
          <span aria-hidden="true">›</span>
        </Link>
      )}

      <AdminAlertsContext.Provider value={alertValue}>
        {!ordersView ? (
          <Outlet />
        ) : (
          <>
            <div className="mb-3 space-y-2">
              <div className="flex gap-2">
                <input
                  type="search"
                  aria-label="Search name or phone"
                  placeholder="Search name or phone"
                  value={filters.search}
                  onChange={(e) => set('search', e.target.value)}
                  className={`${control} min-w-0 flex-1`}
                />
                <button
                  type="button"
                  aria-expanded={panelOpen}
                  aria-controls="admin-filters"
                  onClick={() => setPanelOpen((o) => !o)}
                  className="min-h-11 shrink-0 whitespace-nowrap rounded-xl border border-oat-border bg-white px-3 text-sm font-semibold text-ink active:bg-oat"
                >
                  {activeCount > 0 ? `Filters (${activeCount})` : 'Filters'}
                </button>
                <button
                  type="button"
                  disabled={refreshing}
                  onClick={() => void reload()}
                  className="min-h-11 shrink-0 whitespace-nowrap rounded-xl border border-oat-border bg-white px-3 text-sm font-semibold text-ink active:bg-oat disabled:opacity-60"
                >
                  {refreshing ? 'Refreshing...' : 'Refresh'}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={exporting !== null || all === null}
                  onClick={() => void exportExcel('filtered')}
                  className="min-h-11 rounded-xl border border-oat-border bg-white px-3 text-sm font-semibold text-ink active:bg-oat disabled:opacity-60"
                >
                  {exporting === 'filtered' ? 'Exporting filtered...' : 'Download filtered (.xlsx)'}
                </button>
                <button
                  type="button"
                  disabled={exporting !== null}
                  onClick={() => void exportExcel('all')}
                  className="min-h-11 rounded-xl border border-oat-border bg-white px-3 text-sm font-semibold text-ink active:bg-oat disabled:opacity-60"
                >
                  {exporting === 'all' ? 'Exporting all...' : 'Download all (.xlsx)'}
                </button>
              </div>

              {panelOpen && (
                <div id="admin-filters" className="grid grid-cols-2 gap-3 rounded-2xl border border-oat-border bg-white p-3.5 shadow-xs">
                  {isList && (
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-stone-700">Status</span>
                      <select value={filters.status} onChange={(e) => set('status', e.target.value)} className={control}>
                        <option value="">All</option>
                        <option value="pending">Pending</option>
                        <option value="fulfilled">Fulfilled</option>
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
                    <span className="mb-1 block text-xs font-medium text-stone-700">Group</span>
                    <select value={filters.groupId} onChange={(e) => set('groupId', e.target.value)} className={control}>
                      <option value="">All</option>
                      {groups.map(([id, name]) => (
                        <option key={id} value={String(id)}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-stone-700">Customer</span>
                    <select value={filters.customerId} onChange={(e) => set('customerId', e.target.value)} className={control}>
                      <option value="">All</option>
                      {customers.map(([id, name]) => (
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
                    className="col-span-2 min-h-11 rounded-xl border border-oat-border text-sm font-semibold text-ink active:bg-oat"
                  >
                    Clear filters
                  </button>
                </div>
              )}

              <label className="flex items-center gap-3">
                <span className="shrink-0 text-sm font-medium">Month</span>
                <select value={monthValue} onChange={(e) => pickMonth(e.target.value)} className={control}>
                  <option value="">All dates</option>
                  {monthValue === 'custom' && (
                    <option value="custom" disabled>
                      Dates set in Filters
                    </option>
                  )}
                  {months.map((m) => (
                    <option key={m} value={m}>
                      {monthLabel(m)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center gap-3">
                <span className="shrink-0 text-sm font-medium">Confirmation</span>
                <select
                  value={filters.confirmed}
                  onChange={(e) => set('confirmed', e.target.value as Filters['confirmed'])}
                  className={control}
                >
                  <option value="">All</option>
                  <option value="no">Not confirmed</option>
                  <option value="yes">Confirmed</option>
                </select>
              </label>

              <div className="flex flex-wrap items-center gap-x-6">
                <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
                  <input
                    type="checkbox"
                    checked={filters.paid === 'no'}
                    onChange={(e) => set('paid', e.target.checked ? 'no' : '')}
                    className="size-5"
                  />
                  Unpaid only
                </label>
                {!isList && (
                  <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
                    <input
                      type="checkbox"
                      checked={pendingOnly}
                      onChange={(e) => setPendingOnly(e.target.checked)}
                      className="size-5"
                    />
                    Pending only
                  </label>
                )}
                <ShowCancelledBox checked={showCancelled} onChange={setShowCancelled} />
              </div>
              {hiddenRefunds > 0 && (
                <button
                  type="button"
                  onClick={() => setShowCancelled(true)}
                  className="min-h-11 w-full rounded-xl bg-amber-100 px-4 py-2 text-left text-sm font-semibold text-amber-950 ring-1 ring-amber-300 active:bg-amber-200"
                >
                  {hiddenRefunds === 1
                    ? '1 cancelled order needs a refund. Show it'
                    : `${hiddenRefunds} cancelled orders need a refund. Show them`}
                </button>
              )}
              <ErrorNote message={error} />
            </div>

            {all === null && !error ? (
              <p className="text-stone-600">Loading...</p>
            ) : (
              <AdminReloadContext.Provider value={reload}>
                <AdminContext.Provider value={adminValue}>
                  <OrderTotals orders={orders} onPickMonth={month ? undefined : pickMonth} />
                  <Outlet />
                </AdminContext.Provider>
              </AdminReloadContext.Provider>
            )}
          </>
        )}
      </AdminAlertsContext.Provider>
    </Layout>
  )
}
