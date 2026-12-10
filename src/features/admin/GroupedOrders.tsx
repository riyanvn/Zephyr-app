import { formatIST, formatQuantity, formatRupees, linePaise } from '../../lib/format'
import type { AdminOrder } from '../../lib/grouping'
import { STATUS_LABEL, STATUS_STYLE } from '../../lib/statusStyle'

type Section = { key: string | number; title: string; subtitle?: string; totalPaise: number; orders: AdminOrder[] }

/** Orders under one heading per section, each with its total. Used by By group and By customer. */
export default function GroupedOrders({
  testId,
  sections,
  heading,
}: {
  testId: string
  sections: Section[]
  /** The first line of an order: whatever the section heading does not already say. */
  heading: (o: AdminOrder) => string
}) {
  if (sections.length === 0) return <p className="text-stone-600">No orders to show.</p>
  return (
    <ul className="space-y-4">
      {sections.map((g) => (
        <li key={g.key} data-testid={testId} className="rounded-2xl border border-oat-border bg-white p-4 shadow-xs">
          <div className="flex items-baseline justify-between gap-3">
            <div className="min-w-0">
              <h2 className="font-display break-words text-lg font-semibold text-ink">{g.title}</h2>
              {g.subtitle && <p className="break-all text-sm text-stone-600">{g.subtitle}</p>}
            </div>
            <p className="shrink-0 font-bold tabular-nums text-forest" aria-label={`Total for ${g.title}`}>
              {formatRupees(g.totalPaise)}
            </p>
          </div>
          <ul className="mt-2 divide-y divide-oat-border">
            {g.orders.map((o) => (
              <li key={o.id} className={`py-3 ${o.status === 'cancelled' ? 'text-stone-600' : ''}`}>
                <div className="flex items-start justify-between gap-3">
                  <p className="text-sm font-medium">
                    {heading(o)}
                  </p>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_STYLE[o.status]}`}>
                    {STATUS_LABEL[o.status]}
                  </span>
                </div>
                <p className="text-xs text-stone-600">{formatIST(o.created_at)}</p>
                <ul className="mt-1 space-y-0.5 text-sm">
                  {o.items.map((it) => (
                    <li key={it.product_id} className="flex justify-between gap-3">
                      <span className="min-w-0 break-words">
                        {formatQuantity(it.quantity, it.unit)} x {it.product_name}
                      </span>
                      <span className="shrink-0 text-stone-600">{formatRupees(linePaise(it.quantity, it.unit_price_paise))}</span>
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
