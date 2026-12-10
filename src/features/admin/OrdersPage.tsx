import { CancelledSection } from '../../components/Cancelled'
import { splitCancelled, type AdminOrder } from '../../lib/grouping'
import { useAdminData } from './adminContext'
import OrderCard from './OrderCard'

const list = (orders: AdminOrder[]) => (
  <ul className="space-y-3">
    {orders.map((o) => (
      <OrderCard key={o.id} order={o} />
    ))}
  </ul>
)

export default function OrdersPage() {
  const { orders } = useAdminData()
  if (orders.length === 0) return <p className="text-stone-600">No orders match these filters.</p>
  const { live, cancelled } = splitCancelled(orders)
  return (
    <>
      {list(live)}
      {cancelled.length > 0 && <CancelledSection>{list(cancelled)}</CancelledSection>}
    </>
  )
}
