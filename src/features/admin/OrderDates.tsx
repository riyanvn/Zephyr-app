import { useState, type FormEvent } from 'react'
import { istDay, moveToDay } from '../../lib/format'
import type { AdminOrder } from '../../lib/grouping'
import { buttonClass, inputClass } from './fields'

export type DateKind = 'placed' | 'fulfilled' | 'cancelled' | 'paid' | 'refunded'

export type DateChange = { kind: DateKind; at: string }

/** The five dates of an order in one list. Those that have happened can be corrected. */
export default function OrderDates({
  order: o,
  busy,
  onSave,
  onError,
}: {
  order: AdminOrder
  busy: boolean
  onSave: (changes: DateChange[], done: () => void) => void
  onError: (message: string) => void
}) {
  const [drafts, setDrafts] = useState<Partial<Record<DateKind, string>>>({})
  const [today] = useState(() => istDay(Date.now()))

  const rows: { kind: DateKind; label: string; iso: string | null; none?: string }[] = [
    { kind: 'placed', label: 'Order placed', iso: o.created_at },
    { kind: 'fulfilled', label: 'Fulfilled on', iso: o.fulfilled_at, none: 'Not fulfilled' },
    { kind: 'cancelled', label: 'Cancelled on', iso: o.cancelled_at, none: 'Not cancelled' },
    { kind: 'paid', label: 'Paid on', iso: o.paid_at, none: 'Not paid' },
    { kind: 'refunded', label: 'Refunded on', iso: o.refunded_at, none: 'Not refunded' },
  ]
  const changed = rows.filter((r) => r.iso && drafts[r.kind] !== undefined && drafts[r.kind] !== istDay(r.iso))

  function save(e: FormEvent) {
    e.preventDefault()
    if (changed.some((r) => !drafts[r.kind])) {
      onError('Choose a date')
      return
    }
    onSave(
      changed.map((r) => ({ kind: r.kind, at: moveToDay(r.iso!, drafts[r.kind]!) })),
      () => setDrafts({}),
    )
  }

  return (
    <details className="mt-2 border-t border-stone-200">
      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-forest">
        Order dates
      </summary>
      <form onSubmit={save} className="pb-2">
        <div className="divide-y divide-oat-border">
          {rows.map((r) =>
            r.iso ? (
              <label key={r.kind} className="flex items-center justify-between gap-3 py-1.5 text-sm font-medium">
                <span>{r.label}</span>
                <input
                  type="date"
                  max={today}
                  value={drafts[r.kind] ?? istDay(r.iso)}
                  onChange={(e) => setDrafts((d) => ({ ...d, [r.kind]: e.target.value }))}
                  className={`${inputClass} !w-44`}
                />
              </label>
            ) : (
              <p key={r.kind} className="flex min-h-11 items-center justify-between gap-3 py-1.5 text-sm text-stone-600">
                <span>{r.label}</span>
                <span className="w-44 px-3">{r.none}</span>
              </p>
            ),
          )}
        </div>
        <div className="mt-2 flex justify-end">
          <button type="submit" disabled={busy || changed.length === 0} className={buttonClass}>
            Save dates
          </button>
        </div>
      </form>
    </details>
  )
}
