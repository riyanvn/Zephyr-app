import { formatRupees } from '../../lib/format'
import { groupByProduct } from '../../lib/grouping'
import { useAdminData } from './adminContext'
import { STATUS_LABEL, STATUS_STYLE } from '../../lib/statusStyle'

export default function ByProductPage() {
  const { orders } = useAdminData()
  const rows = groupByProduct(orders)
  if (rows.length === 0) return <p className="text-stone-600">No orders to show.</p>
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.productId} data-testid="product-row" className="rounded-xl bg-white shadow-sm ring-1 ring-stone-200">
          <details className="group">
            <summary className="flex min-h-14 cursor-pointer items-center justify-between gap-3 px-4 py-3">
              <span className="min-w-0 break-words font-bold">{r.productName}</span>
              <span className="flex shrink-0 items-center gap-2">
                <span className="text-xs font-medium text-stone-600">Qty</span>
                <span className="text-lg font-bold" aria-label={`Total quantity of ${r.productName}`}>
                  {r.totalQuantity}
                </span>
                <span aria-hidden="true" className="text-stone-600 group-open:rotate-90">
                  ›
                </span>
              </span>
            </summary>
            {r.byGroup.length > 0 && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-stone-200 bg-stone-50 px-4 py-2 text-xs font-medium text-stone-700">
                {r.byGroup.map((g) => (
                  <span key={g.groupName}>
                    {g.groupName}: {g.quantity}
                  </span>
                ))}
              </div>
            )}
            <ul className="divide-y divide-stone-200 border-t border-stone-200 px-4">
              {r.buyers.map((b) => (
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
                  <span className={`shrink-0 font-semibold ${b.status === 'cancelled' ? 'text-stone-600 line-through' : ''}`}>
                    x {b.quantity}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        </li>
      ))}
    </ul>
  )
}
