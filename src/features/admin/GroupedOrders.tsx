import { CancelledSection } from '../../components/Cancelled'
import { formatRupees } from '../../lib/format'
import { splitCancelled, type AdminOrder } from '../../lib/grouping'
import { useAdminData } from './adminContext'
import OrderCard from './OrderCard'

type Section = { key: string | number; title: string; subtitle?: string; totalPaise: number; orders: AdminOrder[] }

/** Orders under one heading per section, each editable. Used by By group and By customer. */
export default function GroupedOrders({
  testId,
  sectionsOf,
}: {
  testId: string
  sectionsOf: (orders: AdminOrder[]) => Section[]
}) {
  const { orders } = useAdminData()
  if (orders.length === 0) return <p className="text-stone-600">No orders to show.</p>
  const { live, cancelled } = splitCancelled(orders)

  const list = (sections: Section[], withTotals: boolean) => (
    <ul className="space-y-6">
      {sections.map((g) => (
        <li key={g.key} data-testid={testId}>
          <div className="mb-2 flex items-baseline justify-between gap-3 rounded-2xl bg-sage px-4 py-3">
            <div className="min-w-0">
              <h2 className="font-display break-words text-lg font-semibold text-ink">{g.title}</h2>
              {g.subtitle && <p className="break-all text-sm text-ink-muted">{g.subtitle}</p>}
            </div>
            {withTotals && (
              <p className="shrink-0 font-bold tabular-nums text-forest" aria-label={`Total for ${g.title}`}>
                {formatRupees(g.totalPaise)}
              </p>
            )}
          </div>
          <ul className="space-y-3">
            {g.orders.map((o) => (
              <OrderCard key={o.id} order={o} />
            ))}
          </ul>
        </li>
      ))}
    </ul>
  )

  return (
    <>
      {list(sectionsOf(live), true)}
      {cancelled.length > 0 && <CancelledSection>{list(sectionsOf(cancelled), false)}</CancelledSection>}
    </>
  )
}
