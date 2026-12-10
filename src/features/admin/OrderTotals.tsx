import { memo } from 'react'
import { formatRupees } from '../../lib/format'
import { monthLabel, orderSummary, summaryByMonth, type AdminOrder } from '../../lib/grouping'

function Tile({ label, testId, value, note }: { label: string; testId: string; value: string; note?: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-white px-3 py-2 ring-1 ring-oat-border">
      <p className="text-xs font-medium text-ink-muted">{label}</p>
      <p data-testid={testId} className="truncate font-bold tabular-nums text-ink">
        {value}
      </p>
      {note && <p className="text-xs text-ink-muted">{note}</p>}
    </div>
  )
}

/** Orders, revenue and money still to collect for the orders on screen, and the same month by month. */
export default memo(function OrderTotals({
  orders,
  onPickMonth,
}: {
  orders: AdminOrder[]
  /** Shown only when the orders span more than one month. */
  onPickMonth?: (month: string) => void
}) {
  const s = orderSummary(orders)
  const months = onPickMonth ? summaryByMonth(orders) : []
  return (
    <section aria-label="Totals" className="mb-3 space-y-2">
      <div className="grid grid-cols-3 gap-2">
        <Tile label="Orders" testId="summary-orders" value={String(s.count)} />
        <Tile label="Revenue" testId="summary-revenue" value={formatRupees(s.revenuePaise)} />
        <Tile
          label="To collect"
          testId="summary-to-collect"
          value={formatRupees(s.toCollectPaise)}
          note={s.unpaidCount > 0 ? `${s.unpaidCount} unpaid` : undefined}
        />
      </div>
      {months.length > 1 && onPickMonth && (
        <details className="rounded-xl bg-white px-3 ring-1 ring-oat-border">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-forest">
            Month by month
          </summary>
          <table className="mb-2 w-full text-sm tabular-nums">
            <thead>
              <tr className="text-left text-xs text-ink-muted">
                <th className="py-1 font-medium">Month</th>
                <th className="py-1 text-right font-medium">Orders</th>
                <th className="py-1 text-right font-medium">Revenue</th>
                <th className="py-1 text-right font-medium">To collect</th>
              </tr>
            </thead>
            <tbody>
              {months.map((m) => (
                <tr key={m.month} data-testid="month-row" className="border-t border-oat-border">
                  <td>
                    <button
                      type="button"
                      onClick={() => onPickMonth(m.month)}
                      className="min-h-11 text-left font-semibold text-forest underline"
                    >
                      {monthLabel(m.month)}
                    </button>
                  </td>
                  <td className="text-right">{m.count}</td>
                  <td className="text-right">{formatRupees(m.revenuePaise)}</td>
                  <td className="text-right">{formatRupees(m.toCollectPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </section>
  )
})
