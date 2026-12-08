import { compareApartments } from './apartments'

export type OrderStatus = 'pending' | 'completed' | 'cancelled'

export type AdminOrder = {
  id: number
  created_at: string
  status: OrderStatus
  total_paise: number
  paid: boolean
  refunded: boolean
  refund_due: boolean
  customer_id: string
  username: string
  full_name: string
  apartment: string
  items: { product_id: number; product_name: string; unit_price_paise: number; quantity: number }[]
}

export type OrderFilter = {
  statuses?: string[]
  paid?: boolean
  refundDue?: boolean
  apartment?: string
  customerId?: string
  search?: string
}

export function filterOrders(orders: AdminOrder[], f: OrderFilter): AdminOrder[] {
  const q = f.search?.trim().toLowerCase()
  return orders.filter(
    (o) =>
      (!f.statuses?.length || f.statuses.includes(o.status)) &&
      (f.paid === undefined || o.paid === f.paid) &&
      (!f.refundDue || o.refund_due) &&
      (!f.apartment || o.apartment === f.apartment) &&
      (!f.customerId || o.customer_id === f.customerId) &&
      (!q || o.full_name.toLowerCase().includes(q) || o.username.toLowerCase().includes(q)),
  )
}

export function groupByApartment(orders: AdminOrder[]) {
  const map = new Map<string, { apartment: string; orders: AdminOrder[]; totalPaise: number }>()
  for (const o of orders) {
    const g = map.get(o.apartment) ?? { apartment: o.apartment, orders: [], totalPaise: 0 }
    g.orders.push(o)
    // A cancelled order is listed but not counted: its stock is back and nothing is owed.
    if (o.status !== 'cancelled') g.totalPaise += o.total_paise
    map.set(o.apartment, g)
  }
  return [...map.values()].sort((a, b) => compareApartments(a.apartment, b.apartment))
}

export function groupByProduct(orders: AdminOrder[]) {
  const map = new Map<
    number,
    {
      productId: number
      productName: string
      totalQuantity: number
      buyers: { fullName: string; apartment: string; quantity: number; orderId: number; status: string }[]
    }
  >()
  for (const o of orders) {
    for (const it of o.items) {
      const g = map.get(it.product_id) ?? {
        productId: it.product_id,
        productName: it.product_name,
        totalQuantity: 0,
        buyers: [],
      }
      if (o.status !== 'cancelled') g.totalQuantity += it.quantity
      g.buyers.push({
        fullName: o.full_name,
        apartment: o.apartment,
        quantity: it.quantity,
        orderId: o.id,
        status: o.status,
      })
      map.set(it.product_id, g)
    }
  }
  return [...map.values()].sort((a, b) => a.productName.localeCompare(b.productName))
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000

/** IST start of the given 'YYYY-MM-DD' day, as a UTC ISO string. */
function istDayStart(day: string, plusDays = 0): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + plusDays) - IST_OFFSET_MS).toISOString()
}

/** Inclusive IST days (from, to) to the RPC's UTC instants: from inclusive, to exclusive. */
export function istRangeToUtc(fromDay: string, toDay: string): { from: string | null; to: string | null } {
  return {
    from: fromDay ? istDayStart(fromDay) : null,
    to: toDay ? istDayStart(toDay, 1) : null,
  }
}
