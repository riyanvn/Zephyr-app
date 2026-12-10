import { formatQuantity, formatRupees } from '../../lib/format'
import { groupByProduct, splitCancelled } from '../../lib/grouping'
import { useAdminData } from './adminContext'
import { STATUS_LABEL, STATUS_STYLE } from '../../lib/statusStyle'

type Row = ReturnType<typeof groupByProduct>[number]

const buyerLine = (unit: string) =>
  function buyer(b: Row['buyers'][number]) {
    return (
      <li key={b.orderId} className="flex items-start justify-between gap-3 py-2 text-sm">
        <span className="min-w-0">
          <span className="font-medium">{b.fullName}</span> ({b.phone}) · {b.groupName}
          <span className="block text-xs text-stone-600">
            Order #{b.orderId} · {formatRupees(b.unitPricePaise)} ·{' '}
            <span className={`rounded-full px-2 py-0.5 font-semibold ${STATUS_STYLE[b.status]}`}>
              {STATUS_LABEL[b.status]}
            </span>
          </span>
        </span>
        <span className={`shrink-0 text-right font-semibold ${b.status === 'cancelled' ? 'text-stone-600 line-through' : ''}`}>
          x {formatQuantity(b.quantity, unit)}
          <span className="block text-xs font-medium tabular-nums">{formatRupees(b.linePaise)}</span>
        </span>
      </li>
    )
  }

export default function ByProductPage() {
  const { orders } = useAdminData()
  const rows = groupByProduct(orders)
  if (rows.length === 0) return <p className="text-stone-600">No orders to show.</p>
  const grandTotal = rows.reduce((sum, r) => sum + r.totalPaise, 0)
  return (
    <>
    <p className="mb-3 flex items-baseline justify-between gap-3 rounded-2xl bg-sage px-4 py-3 font-semibold text-forest">
      <span>Total for these products</span>
      <span className="text-lg font-bold tabular-nums" aria-label="Total for all products">
        {formatRupees(grandTotal)}
      </span>
    </p>
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={`${r.productId}:${r.unit}`} data-testid="product-row" className="rounded-2xl border border-oat-border bg-white shadow-xs">
          <details className="group">
            <summary className="flex min-h-14 cursor-pointer items-center justify-between gap-3 px-4 py-3">
              <span className="font-display min-w-0 break-words font-semibold text-ink">{r.productName}</span>
              <span className="flex shrink-0 items-center gap-2">
                <span className="flex flex-col items-end">
                <span className="flex items-center gap-2">
                <span className="text-xs font-medium text-ink-muted">Qty</span>
                <span className="text-lg font-bold tabular-nums text-forest" aria-label={`Total quantity of ${r.productName}`}>
                  {formatQuantity(r.totalQuantity, r.unit)}
                </span>
                </span>
                <span className="text-sm font-semibold tabular-nums text-ink" aria-label={`Total price of ${r.productName}`}>
                  {formatRupees(r.totalPaise)}
                </span>
                </span>
                <span aria-hidden="true" className="text-ink-muted group-open:rotate-90">
                  ›
                </span>
              </span>
            </summary>
            {r.byGroup.length > 0 && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-oat-border bg-linen px-4 py-2 text-xs font-medium text-ink-muted">
                {r.byGroup.map((g) => (
                  <span key={g.groupName}>
                    {g.groupName}: {formatQuantity(g.quantity, r.unit)}
                  </span>
                ))}
              </div>
            )}
            <ul className="divide-y divide-oat-border border-t border-oat-border px-4">
              {splitCancelled(r.buyers).live.map(buyerLine(r.unit))}
              {splitCancelled(r.buyers).cancelled.length > 0 && (
                <li className="py-2 text-xs font-semibold text-ink-muted">Cancelled orders</li>
              )}
              {splitCancelled(r.buyers).cancelled.map(buyerLine(r.unit))}
            </ul>
          </details>
        </li>
      ))}
    </ul>
    </>
  )
}
