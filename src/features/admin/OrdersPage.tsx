import { useState } from 'react'
import { ErrorNote } from '../../components/Layout'
import { friendlyError } from '../../lib/errors'
import { formatIST, formatQuantity, formatRupees, linePaise } from '../../lib/format'
import type { AdminOrder, OrderStatus } from '../../lib/grouping'
import { setOrderPaid, setOrderRefunded, setOrderStatus } from './adminApi'
import { useAdminData } from './adminContext'
import { STATUS_LABEL, STATUS_STYLE } from '../../lib/statusStyle'

function OrderCard({ order: o }: { order: AdminOrder }) {
  const { reload } = useAdminData()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function change(action: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await action()
      await reload()
    } catch (e) {
      setError(friendlyError(e))
    }
    setBusy(false)
  }

  const check = 'flex min-h-11 items-center gap-2 text-sm font-medium'
  return (
    <li
      data-testid="admin-order"
      aria-busy={busy}
      className={`rounded-2xl border border-oat-border bg-white p-4 shadow-xs ${busy ? 'opacity-70' : ''}`}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="font-bold">Order #{o.id}</p>
        <div className="flex flex-wrap justify-end gap-1">
          {o.refund_due && (
            <span className="rounded-full bg-red-100 px-3 py-1 text-xs font-semibold text-red-800">Refund due</span>
          )}
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${STATUS_STYLE[o.status]}`}>
            {STATUS_LABEL[o.status]}
          </span>
        </div>
      </div>
      <p className="text-sm text-stone-600">{formatIST(o.created_at)}</p>
      <p className="mt-1 text-sm font-medium">
        {o.group_name} · {o.full_name} <span className="font-normal text-stone-600">({o.phone})</span>
      </p>
      <ul className="mt-2 space-y-1 text-sm">
        {o.items.map((it) => (
          <li key={it.product_id} className="flex justify-between gap-3">
            <span className="min-w-0 break-words">
              {formatQuantity(it.quantity, it.unit)} x {it.product_name}
            </span>
            <span className="shrink-0 text-stone-600">{formatRupees(linePaise(it.quantity, it.unit_price_paise))}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 flex justify-between font-bold">
        <span>Total</span>
        <span>{formatRupees(o.total_paise)}</span>
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
        <select
          aria-label={`Status of order ${o.id}`}
          value={o.status}
          disabled={busy}
          onChange={(e) => void change(() => setOrderStatus(o.id, e.target.value as OrderStatus))}
          className="min-h-11 rounded-xl border border-oat-border bg-white px-3 text-base text-ink disabled:opacity-60"
        >
          <option value="pending">Pending</option>
          <option value="fulfilled">Fulfilled</option>
          <option value="cancelled">Cancelled</option>
        </select>
        <label className={check}>
          <input
            type="checkbox"
            aria-label={`Paid, order ${o.id}`}
            checked={o.paid}
            disabled={busy}
            onChange={(e) => void change(() => setOrderPaid(o.id, e.target.checked))}
            className="size-5"
          />
          Paid
        </label>
        {o.paid && o.status === 'cancelled' && (
          <label className={check}>
            <input
              type="checkbox"
              aria-label={`Refunded, order ${o.id}`}
              checked={o.refunded}
              disabled={busy}
              onChange={(e) => void change(() => setOrderRefunded(o.id, e.target.checked))}
              className="size-5"
            />
            Refunded
          </label>
        )}
        {busy && <span className="text-sm text-stone-600">Saving...</span>}
      </div>
      {error && (
        <div className="mt-2">
          <ErrorNote message={error} />
        </div>
      )}
    </li>
  )
}

export default function OrdersPage() {
  const { orders } = useAdminData()
  return (
    <>
      {orders.length === 0 ? (
        <p className="text-stone-600">No orders match these filters.</p>
      ) : (
        <ul className="space-y-3">
          {orders.map((o) => (
            <OrderCard key={o.id} order={o} />
          ))}
        </ul>
      )}
    </>
  )
}
