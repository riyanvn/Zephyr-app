import { formatIST, formatRupees } from '../../lib/format'
import { groupByApartment, type OrderStatus } from '../../lib/grouping'
import { useAdminData } from './adminContext'
import { STATUS_LABEL, STATUS_STYLE } from '../../lib/statusStyle'

export default function ByApartmentPage() {
  const { orders } = useAdminData()
  const groups = groupByApartment(orders)
  if (groups.length === 0) return <p className="text-stone-600">No orders to show.</p>
  return (
    <ul className="space-y-4">
      {groups.map((g) => (
        <li key={g.apartment} data-testid="apartment-group" className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-stone-200">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lg font-bold">Apartment {g.apartment}</h2>
            <p className="font-bold" aria-label={`Total for ${g.apartment}`}>
              {formatRupees(g.totalPaise)}
            </p>
          </div>
          <ul className="mt-2 divide-y divide-stone-200">
            {g.orders.map((o) => (
              <li key={o.id} className={`py-3 ${o.status === 'cancelled' ? 'text-stone-500' : ''}`}>
                <div className="flex items-start justify-between gap-3">
                  <p className="text-sm font-medium">
                    #{o.id}, {o.full_name}
                  </p>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_STYLE[o.status as OrderStatus]}`}>
                    {STATUS_LABEL[o.status as OrderStatus]}
                  </span>
                </div>
                <p className="text-xs text-stone-600">{formatIST(o.created_at)}</p>
                <ul className="mt-1 space-y-0.5 text-sm">
                  {o.items.map((it) => (
                    <li key={it.product_id} className="flex justify-between gap-3">
                      <span className="min-w-0 break-words">
                        {it.quantity} x {it.product_name}
                      </span>
                      <span className="shrink-0 text-stone-600">{formatRupees(it.unit_price_paise * it.quantity)}</span>
                    </li>
                  ))}
                </ul>
                <p className={`mt-1 text-right text-sm font-semibold ${o.status === 'cancelled' ? 'line-through' : ''}`}>
                  {formatRupees(o.total_paise)}
                </p>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  )
}
