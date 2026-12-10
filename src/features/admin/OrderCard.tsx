import { memo, useState, type FormEvent } from 'react'
import { ErrorNote } from '../../components/Layout'
import { friendlyError } from '../../lib/errors'
import { formatIST, formatISTDay, formatQuantity, formatRupees, istDay, linePaise, parseQuantity } from '../../lib/format'
import type { AdminOrder, OrderStatus } from '../../lib/grouping'
import { confirmOrder, deleteOrder, setItemQuantity, setOrderCreatedAt, setOrderDate, setOrderPaid, setOrderRefunded, setOrderStatus } from './adminApi'
import { useAdminReload } from './adminContext'
import DateDialog from './DateDialog'
import { buttonClass, inputClass, primaryClass } from './fields'
import OrderDates, { type DateChange } from './OrderDates'
import { STATUS_LABEL, STATUS_STYLE } from '../../lib/statusStyle'

/** Redrawn only when its own order changes. */
export default memo(function OrderCard({ order: o }: { order: AdminOrder }) {
  const reload = useAdminReload()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<number, string>>({})
  /** An action waiting for its date, with the day it was asked on. */
  const [asking, setAsking] = useState<{ word: string; today: string; run: (at?: string) => Promise<void> } | null>(null)
  const [deleting, setDeleting] = useState(false)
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
      // Part of a multi-date save may have gone through: show what is stored.
      await reload()
    }
    setBusy(false)
  }

  const askDate = (word: string, run: (at?: string) => Promise<void>) =>
    setAsking({ word, today: istDay(Date.now()), run })

  function saveDates(changes: DateChange[], done: () => void) {
    void change(async () => {
      for (const c of changes) {
        await (c.kind === 'placed' ? setOrderCreatedAt(o.id, c.at) : setOrderDate(o.id, c.kind, c.at))
      }
    }, done)
  }

  function saveQuantity(e: FormEvent, itemId: number, text: string) {
    e.preventDefault()
    const quantity = parseQuantity(text)
    if (quantity === null) {
      setError('Enter a quantity of 0 or more, with up to 3 decimals')
      return
    }
    void change(
      () => setItemQuantity(itemId, quantity),
      () =>
        setDrafts((d) => {
          const next = { ...d }
          delete next[itemId]
          return next
        }),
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
        <p data-testid="status-date" className="text-sm text-stone-600">
          {STATUS_LABEL[o.status]} on {formatISTDay(o.status_changed_at)}
        </p>
      )}
      {o.confirmed_at && (
        <p className="text-sm font-semibold text-forest">Confirmed on {formatISTDay(o.confirmed_at)}</p>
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

      {o.status === 'pending' && !o.confirmed_at && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void change(() => confirmOrder(o.id))}
          className={`${primaryClass} mt-3 w-full`}
        >
          Confirm order
        </button>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
        <select
          aria-label={`Status of order ${o.id}`}
          value={o.status}
          disabled={busy}
          onChange={(e) => {
            const status = e.target.value as OrderStatus
            // Reopening has no date of its own.
            if (status === 'pending') void change(() => setOrderStatus(o.id, status))
            else askDate(status, (at) => setOrderStatus(o.id, status, at))
          }}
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
            onChange={(e) => {
              if (e.target.checked) askDate('paid', (at) => setOrderPaid(o.id, true, at))
              else void change(() => setOrderPaid(o.id, false))
            }}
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
              onChange={(e) => {
                if (e.target.checked) askDate('refunded', (at) => setOrderRefunded(o.id, true, at))
                else void change(() => setOrderRefunded(o.id, false))
              }}
              className="size-5"
            />
            Refunded
          </label>
        )}
        {busy && <span className="text-sm text-stone-600">Saving...</span>}
      </div>
      <OrderDates order={o} busy={busy} onSave={saveDates} onError={setError} />
      <details className="border-t border-stone-200">
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-forest">
          Edit quantities
        </summary>
        <div className="space-y-3 pb-1">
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
      <div className="border-t border-stone-200 pt-1">
        {deleting ? (
          <div className="mt-2 space-y-2 rounded-xl bg-red-50 p-3">
            <p className="text-sm font-medium text-ink">
              Delete order #{o.id}? This cannot be undone.
              {o.status === 'pending' && ' Stock is not changed; cancel it instead to put its items back on sale.'}
              {(o.paid || o.refund_due) && ' It has a payment recorded, which will leave your totals.'}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void change(() => deleteOrder(o.id))}
                className="min-h-11 flex-1 rounded-xl bg-red-700 px-3 text-sm font-semibold text-white disabled:opacity-60"
              >
                Yes, delete order
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setDeleting(false)}
                className="min-h-11 flex-1 rounded-xl border border-oat-border bg-white px-3 text-sm font-semibold text-ink active:bg-oat"
              >
                Keep order
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => setDeleting(true)}
            className="min-h-11 text-sm font-semibold text-red-800 disabled:opacity-60"
          >
            Delete order
          </button>
        )}
      </div>
      {error && (
        <div className="mt-2">
          <ErrorNote message={error} />
        </div>
      )}
      {asking && (
        <DateDialog
          title={`Mark order #${o.id} as ${asking.word}`}
          today={asking.today}
          onClose={() => setAsking(null)}
          onConfirm={(day) => {
            // Today keeps the real time; another day is dated at noon in India.
            const at = day === asking.today ? undefined : `${day}T12:00:00+05:30`
            setAsking(null)
            void change(() => asking.run(at))
          }}
        />
      )}
    </li>
  )
})
