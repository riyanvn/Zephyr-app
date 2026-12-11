import { addQuantity, istDay, linePaise } from './format'

export type OrderStatus = 'pending' | 'fulfilled' | 'cancelled'

export type AdminOrder = {
  id: number
  created_at: string
  status: OrderStatus
  /** When the admin confirmed the order; null until then. */
  confirmed_at: string | null
  total_paise: number
  paid: boolean
  refunded: boolean
  refund_due: boolean
  customer_id: string
  username: string
  full_name: string
  phone: string
  group_id: number
  group_name: string
  items: { id: number; product_id: number; product_name: string; unit: string; unit_price_paise: number; quantity: number }[]
  /** What was paid and sent back; refund_amount_paise is what is still owed. */
  paid_paise: number
  refunded_paise: number
  refund_amount_paise: number
  status_changed_at: string
  fulfilled_at: string | null
  cancelled_at: string | null
  paid_at: string | null
  refunded_at: string | null
  events: OrderEvent[]
}

export type OrderEvent = {
  event_type: 'created' | 'status' | 'paid' | 'refunded' | 'quantity' | 'order_date'
  from_value: string | null
  to_value: string | null
  note: string | null
  event_at: string
}

export type OrderFilter = {
  statuses?: string[]
  paid?: boolean
  /** true: confirmed orders. false: pending orders still waiting for the admin to confirm them. */
  confirmed?: boolean
  refundDue?: boolean
  groupId?: number
  customerId?: string
  search?: string
  /** Leaves cancelled orders out, unless the status or refund filter is asking for them. */
  hideCancelled?: boolean
}

export function filterOrders(orders: AdminOrder[], f: OrderFilter): AdminOrder[] {
  const q = f.search?.trim().toLowerCase()
  return orders.filter(
    (o) =>
      (!f.statuses?.length || f.statuses.includes(o.status)) &&
      (f.paid === undefined || o.paid === f.paid) &&
      (f.confirmed === undefined ||
        (f.confirmed ? o.confirmed_at !== null : o.confirmed_at === null && o.status === 'pending')) &&
      (!f.refundDue || o.refund_due) &&
      (!f.hideCancelled || o.status !== 'cancelled' || f.refundDue || !!f.statuses?.includes('cancelled')) &&
      (!f.groupId || o.group_id === f.groupId) &&
      (!f.customerId || o.customer_id === f.customerId) &&
      (!q ||
        o.full_name.toLowerCase().includes(q) ||
        o.username.includes(q.replace(/^@/, '')) ||
        o.phone.includes(q)),
  )
}

/** Cancelled orders are always shown apart from the rest. */
export function splitCancelled<T extends { status: OrderStatus }>(orders: T[]) {
  return {
    live: orders.filter((o) => o.status !== 'cancelled'),
    cancelled: orders.filter((o) => o.status === 'cancelled'),
  }
}

/** Orders bucketed by a key, each bucket with the total of its orders that are not cancelled. */
function bucket<H extends object>(orders: AdminOrder[], keyOf: (o: AdminOrder) => unknown, head: (o: AdminOrder) => H) {
  const map = new Map<unknown, H & { orders: AdminOrder[]; totalPaise: number }>()
  for (const o of orders) {
    const g = map.get(keyOf(o)) ?? { ...head(o), orders: [], totalPaise: 0 }
    g.orders.push(o)
    if (o.status !== 'cancelled') g.totalPaise += o.total_paise
    map.set(keyOf(o), g)
  }
  return [...map.values()]
}

export function groupByGroup(orders: AdminOrder[]) {
  return bucket(
    orders,
    (o) => o.group_id,
    (o) => ({ groupId: o.group_id, groupName: o.group_name }),
  ).sort((a, b) => a.groupName.localeCompare(b.groupName))
}

export function groupByCustomer(orders: AdminOrder[]) {
  return bucket(
    orders,
    (o) => o.customer_id,
    (o) => ({ customerId: o.customer_id, fullName: o.full_name, username: o.username, phone: o.phone }),
  ).sort((a, b) => a.fullName.localeCompare(b.fullName) || a.username.localeCompare(b.username))
}

export function groupByProduct(orders: AdminOrder[]) {
  // Keyed by product and unit: 2 kg and 2 pieces of one product cannot be added.
  const map = new Map<
    string,
    {
      productId: number
      unit: string
      productName: string
      totalQuantity: number
      totalPaise: number
      groupTotals: Map<string, number>
      buyers: {
        fullName: string
        phone: string
        groupName: string
        quantity: number
        unitPricePaise: number
        linePaise: number
        orderId: number
        status: OrderStatus
      }[]
    }
  >()
  for (const o of orders) {
    for (const it of o.items) {
      const key = `${it.product_id}:${it.unit}`
      const g = map.get(key) ?? {
        productId: it.product_id,
        unit: it.unit,
        productName: it.product_name,
        totalQuantity: 0,
        totalPaise: 0,
        groupTotals: new Map<string, number>(),
        buyers: [],
      }
      const paise = linePaise(it.quantity, it.unit_price_paise)
      if (o.status !== 'cancelled') {
        g.totalPaise += paise
        g.totalQuantity = addQuantity(g.totalQuantity, it.quantity)
        g.groupTotals.set(o.group_name, addQuantity(g.groupTotals.get(o.group_name) ?? 0, it.quantity))
      }
      g.buyers.push({
        fullName: o.full_name,
        phone: o.phone,
        groupName: o.group_name,
        quantity: it.quantity,
        unitPricePaise: it.unit_price_paise,
        linePaise: paise,
        orderId: o.id,
        status: o.status,
      })
      map.set(key, g)
    }
  }
  return [...map.values()]
    .map(({ groupTotals, ...rest }) => ({
      ...rest,
      byGroup: [...groupTotals.entries()]
        .map(([groupName, quantity]) => ({ groupName, quantity }))
        .sort((a, b) => a.groupName.localeCompare(b.groupName)),
    }))
    .sort((a, b) => a.productName.localeCompare(b.productName))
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

/** First and last day ('YYYY-MM-DD') of a 'YYYY-MM' month. */
export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` }
}

/** The month a date range covers exactly, or '' if it is not one whole month. */
export function monthOfRange(from: string, to: string): string {
  if (!from) return ''
  const month = from.slice(0, 7)
  const r = monthRange(month)
  return r.from === from && r.to === to ? month : ''
}

/** The last `count` months in India, newest first, as 'YYYY-MM'. */
export function recentMonths(now: number, count: number): string[] {
  const [y, m] = istDay(now).split('-').map(Number)
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - i, 1))
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
  })
}

const monthName = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
export const monthLabel = (month: string): string => monthName.format(new Date(`${month}-01T00:00:00Z`))

export type OrderSummary = { count: number; revenuePaise: number; toCollectPaise: number; unpaidCount: number }

/** What an order still has to bring in: all of it if unpaid, any increase since it was paid. */
function toCollect(o: AdminOrder): number {
  if (!o.paid) return o.total_paise
  return Math.max(0, o.total_paise - (o.paid_paise - o.refunded_paise))
}

/** Orders, revenue and money still to collect; cancelled orders count for nothing. */
export function orderSummary(orders: AdminOrder[]): OrderSummary {
  const s: OrderSummary = { count: 0, revenuePaise: 0, toCollectPaise: 0, unpaidCount: 0 }
  for (const o of orders) {
    if (o.status === 'cancelled') continue
    s.count += 1
    s.revenuePaise += o.total_paise
    s.toCollectPaise += toCollect(o)
    if (!o.paid) s.unpaidCount += 1
  }
  return s
}

/** orderSummary for each month in India that has orders, newest first. */
export function summaryByMonth(orders: AdminOrder[]): (OrderSummary & { month: string })[] {
  const map = new Map<string, AdminOrder[]>()
  for (const o of orders) {
    if (o.status === 'cancelled') continue
    const month = istDay(o.created_at).slice(0, 7)
    map.set(month, [...(map.get(month) ?? []), o])
  }
  return [...map]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([month, list]) => ({ month, ...orderSummary(list) }))
}
