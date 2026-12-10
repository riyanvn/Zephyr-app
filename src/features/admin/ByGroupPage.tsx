import { groupByGroup } from '../../lib/grouping'
import GroupedOrders from './GroupedOrders'

export default function ByGroupPage() {
  return (
    <GroupedOrders
      testId="order-group"
      sectionsOf={(orders) => groupByGroup(orders).map((g) => ({ ...g, key: g.groupId, title: g.groupName }))}
    />
  )
}
