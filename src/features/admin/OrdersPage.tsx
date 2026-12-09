import { useState, type FormEvent } from 'react'
import { ErrorNote } from '../../components/Layout'
import { friendlyError } from '../../lib/errors'
import { formatIST, formatQuantity, formatRupees, istDay, linePaise, moveToDay, parseQuantity } from '../../lib/format'
import type { AdminOrder, OrderStatus } from '../../lib/grouping'
import { setItemQuantity, setOrderCreatedAt, setOrderPaid, setOrderRefunded, setOrderStatus } from './adminApi'
import { useAdminData } from './adminContext'
import { buttonClass, FieldBox, inputClass } from './fields'
import { STATUS_LABEL, STATUS_STYLE } from '../../lib/statusStyle'

function OrderCard({ order: o }: { order: AdminOrder }) {
  const { reload } = useAdminData()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [changeDate, setChangeDate] = useState('')
  const [orderDate, setOrderDate] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<number, string>>({})

  const [today] = useState(() => istDay(Date.now()))
  const placedOn = istDay(o.created_at)
  /** When to date a change: noon on the chosen day, or now (left out) for today. */
  const at = changeDate && changeDate !== today ? `${changeDate}T12:00:00+05:30` : undefined
  const cancelled = o.status === 'cancelled'
  const toCollect = o.paid && !cancelled ? o.total_paise - (o.paid_paise - o.refunded_paise) : 0

  async function change(action: () => Promise<void>, done?: () => void) {
    setBusy(true)
    setError(null)
    try {
      await action()
      await reload()
      done?.()
    } catch (e) {
      setError(friendlyError(e))
    }
    setBusy(false)
  }

  function saveQuantity(e: FormEvent, itemId: number, text: string) {
    e.preventDefault()
    const quantity = parseQuantity(text)
    if (quantity === null) {
      setError('Enter a quantity of 0 or more, with up to 3 decimals')
      return
    }
    void change(
      () => setItemQuantity(itemId, quantity, at),
      () =>
        setDrafts((d) => {
          const next = { ...d }
          delete next[itemId]
          return next
        }),
    )
  }

  function saveOrderDate(e: FormEvent) {
    e.preventDefault()
    const day = orderDate ?? placedOn
    if (!day) {
      setError('Choose a date')
      return
    }
    if (day === placedOn) return
    void change(
      () => setOrderCreatedAt(o.id, moveToDay(o.created_at, day)),
      () => setOrderDate(null),
    )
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
            <span className="rounded-full bg-red-100 px-3 py-1 text-xs font-semibold text-red-800">
              Refund due: {formatRupees(o.refund_amount_paise)}
            </span>
          )}
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${STATUS_STYLE[o.status]}`}>
            {STATUS_LABEL[o.status]}
          </span>
        </div>
      </div>
      <p data-testid="order-date" className="text-sm text-stone-600">
        {formatIST(o.created_at)}
      </p>
      {o.status !== 'pending' && (
        <p className="text-sm text-stone-600">
          {STATUS_LABEL[o.status]} on {formatIST(o.status_changed_at)}
        </p>
      )}
      <p className="mt-1 text-sm font-medium">
        {o.group_name} · {o.full_name} <span className="font-normal text-stone-600">({o.phone})</span>
      </p>
      <p className="break-all text-sm text-stone-600">@{o.username}</p>
      <ul className="mt-2 space-y-1 text-sm">
        {o.items.map((it) => (
          <li key={it.id} className="flex justify-between gap-3">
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
      {o.refunded_paise > 0 && (
        <p className="text-right text-sm text-stone-600">Refunded so far: {formatRupees(o.refunded_paise)}</p>
      )}
      {toCollect > 0 && (
        <p className="text-right text-sm font-medium">Balance to collect: {formatRupees(toCollect)}</p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
        <select
          aria-label={`Status of order ${o.id}`}
          value={o.status}
          disabled={busy}
          onChange={(e) => void change(() => setOrderStatus(o.id, e.target.value as OrderStatus, at))}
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
            onChange={(e) => void change(() => setOrderPaid(o.id, e.target.checked, at))}
            className="size-5"
          />
          Paid
        </label>
        {(o.refund_due || o.refunded) && (
          <label className={check}>
            <input
              type="checkbox"
              aria-label={`Refunded, order ${o.id}`}
              checked={o.refunded}
              disabled={busy}
              onChange={(e) => void change(() => setOrderRefunded(o.id, e.target.checked, at))}
              className="size-5"
            />
            Refunded
          </label>
        )}
        {busy && <span className="text-sm text-stone-600">Saving...</span>}
      </div>
      {/* Closing the section drops the change date, so a hidden date is never applied. */}
      <details
        className="mt-2 border-t border-stone-200"
        onToggle={(e) => {
          if (!e.currentTarget.open) setChangeDate('')
        }}
      >
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-forest">
          Edit quantities and dates
        </summary>
        <div className="space-y-3 pb-1">
          <FieldBox
            label="Change date"
            hint="Dates the status, Paid, Refunded and quantity changes you make now. Blank means today."
          >
            <input
              type="date"
              max={today}
              value={changeDate}
              onChange={(e) => setChangeDate(e.target.value)}
              className={inputClass}
            />
          </FieldBox>
          <form onSubmit={saveOrderDate} className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <FieldBox label="Order date">
                <input
                  type="date"
                  max={today}
                  value={orderDate ?? placedOn}
                  onChange={(e) => setOrderDate(e.target.value)}
                  className={inputClass}
                />
              </FieldBox>
            </div>
            <button type="submit" disabled={busy} aria-label="Save order date" className={buttonClass}>
              Save
            </button>
          </form>
          <p className="text-sm text-stone-600">
            {cancelled ? 'Reopen the order to change quantities.' : 'Set an item to 0 if there is none to deliver.'}
          </p>
          {o.items.map((it) => {
            const text = drafts[it.id] ?? String(it.quantity)
            const unit = it.unit === 'numbers' ? '' : ` (${it.unit})`
            return (
              <form key={it.id} onSubmit={(e) => saveQuantity(e, it.id, text)} className="flex items-end gap-2">
                <label className="min-w-0 flex-1">
                  <span className="mb-1 block break-words text-sm font-medium text-ink">
                    Quantity of {it.product_name}
                    {unit}
                  </span>
                  <input
                    inputMode="decimal"
                    value={text}
                    disabled={cancelled || busy}
                    onChange={(e) => setDrafts((d) => ({ ...d, [it.id]: e.target.value }))}
                    className={inputClass}
                  />
                </label>
                <button
                  type="submit"
                  disabled={cancelled || busy}
                  aria-label={`Save quantity of ${it.product_name}`}
                  className={buttonClass}
                >
                  Save
                </button>
              </form>
            )
          })}
        </div>
      </details>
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
