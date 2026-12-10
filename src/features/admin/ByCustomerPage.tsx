import { groupByCustomer } from '../../lib/grouping'
import GroupedOrders from './GroupedOrders'

export default function ByCustomerPage() {
  return (
    <GroupedOrders
      testId="customer-group"
      sectionsOf={(orders) =>
        groupByCustomer(orders).map((c) => ({
          ...c,
          key: c.customerId,
          title: c.fullName,
          subtitle: `@${c.username} · ${c.phone}`,
        }))
      }
    />
  )
}
