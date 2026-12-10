import { groupByGroup } from '../../lib/grouping'
import { useAdminData } from './adminContext'
import GroupedOrders from './GroupedOrders'

export default function ByGroupPage() {
  const { orders } = useAdminData()
  return (
    <GroupedOrders
      testId="order-group"
      sections={groupByGroup(orders).map((g) => ({ ...g, key: g.groupId, title: g.groupName }))}
      heading={(o) => `#${o.id}, ${o.full_name} (${o.phone})`}
    />
  )
}
