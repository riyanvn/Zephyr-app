import { groupByCustomer } from '../../lib/grouping'
import { useAdminData } from './adminContext'
import GroupedOrders from './GroupedOrders'

export default function ByCustomerPage() {
  const { orders } = useAdminData()
  return (
    <GroupedOrders
      testId="customer-group"
      sections={groupByCustomer(orders).map((c) => ({
        ...c,
        key: c.customerId,
        title: c.fullName,
        subtitle: `@${c.username} · ${c.phone}`,
      }))}
      heading={(o) => `#${o.id} · ${o.group_name}`}
    />
  )
}
