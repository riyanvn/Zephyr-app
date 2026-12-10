import type { Row, Sheet, SheetOptions } from 'write-excel-file/browser'
import { formatIST, formatQuantity, linePaise } from './format'
import type { AdminOrder, OrderEvent } from './grouping'
import { STATUS_LABEL } from './statusStyle'

export type ExportScope = 'all' | 'filtered'

const istDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

export function excelFilename(scope: ExportScope, now: Date = new Date()): string {
  return `zypher-orders-${scope}-${istDate.format(now)}.xlsx`
}

type Cell = Row[number]

const text = (value: string): Cell => ({ type: String, value })
const num = (value: number): Cell => ({ type: Number, value })
const money = (paise: number): Cell => ({ type: Number, value: paise / 100, format: '0.00' })
const yesNo = (flag: boolean): Cell => text(flag ? 'Yes' : 'No')
const when = (iso: string | null): Cell => (iso ? text(formatIST(iso)) : null)

const EVENT_LABEL: Record<OrderEvent['event_type'], string> = {
  created: 'Order placed',
  status: 'Status',
  paid: 'Payment',
  refunded: 'Refund',
  quantity: 'Quantity',
  order_date: 'Order date',
}

/** Statuses read as on screen; quantities, dates and paid/unpaid are already words or numbers. */
const eventValue = (value: string | null): Cell =>
  value === null ? null : text(STATUS_LABEL[value as keyof typeof STATUS_LABEL] ?? value)

/** One column: its title, width, and the cell for a row. */
type Column<T> = [title: string, width: number, cell: (row: T) => Cell]

function sheet<T>(name: string, columns: Column<T>[], rows: T[]): Sheet<never> {
  return {
    sheet: name,
    columns: columns.map(([, width]) => ({ width })) as SheetOptions<never>['columns'],
    data: [
      columns.map(([title]) => ({ value: title, fontWeight: 'bold' as const })),
      ...rows.map((row): Row => columns.map(([, , cell]) => cell(row))),
    ],
  }
}

const ORDER_COLUMNS: Column<AdminOrder>[] = [
  ['Order #', 10, (o) => num(o.id)],
  ['Order date (IST)', 22, (o) => when(o.created_at)],
  ['Group', 20, (o) => text(o.group_name)],
  ['Customer', 22, (o) => text(o.full_name)],
  ['Username', 18, (o) => text(o.username)],
  ['Mobile number', 15, (o) => text(o.phone)],
  ['Items', 38, (o) => text(o.items.map((it) => `${formatQuantity(it.quantity, it.unit)} x ${it.product_name}`).join(', '))],
  ['Total (INR)', 13, (o) => money(o.total_paise)],
  ['Paid (INR)', 13, (o) => money(o.paid_paise)],
  // Sent back already plus still owed.
  ['Refund amount (INR)', 20, (o) => money(o.refunded_paise + o.refund_amount_paise)],
  ['Status', 12, (o) => text(STATUS_LABEL[o.status])],
  ['Status changed date', 22, (o) => when(o.status_changed_at)],
  ['Fulfilled date', 22, (o) => when(o.fulfilled_at)],
  ['Cancelled date', 22, (o) => when(o.cancelled_at)],
  ['Paid', 8, (o) => yesNo(o.paid)],
  ['Paid date', 22, (o) => when(o.paid_at)],
  ['Refund due', 12, (o) => yesNo(o.refund_due)],
  ['Refunded', 10, (o) => yesNo(o.refunded)],
  ['Refunded date', 22, (o) => when(o.refunded_at)],
]

type Line = { order: AdminOrder; item: AdminOrder['items'][number] }

const ITEM_COLUMNS: Column<Line>[] = [
  ['Order #', 10, ({ order }) => num(order.id)],
  ['Order date (IST)', 22, ({ order }) => when(order.created_at)],
  ['Group', 20, ({ order }) => text(order.group_name)],
  ['Customer', 22, ({ order }) => text(order.full_name)],
  ['Username', 18, ({ order }) => text(order.username)],
  ['Mobile number', 15, ({ order }) => text(order.phone)],
  ['Status', 12, ({ order }) => text(STATUS_LABEL[order.status])],
  ['Product', 28, ({ item }) => text(item.product_name)],
  ['Unit', 10, ({ item }) => text(item.unit)],
  ['Quantity', 10, ({ item }) => num(item.quantity)],
  ['Unit price (INR)', 16, ({ item }) => money(item.unit_price_paise)],
  ['Line total (INR)', 16, ({ item }) => money(linePaise(item.quantity, item.unit_price_paise))],
]

type Change = { order: AdminOrder; event: OrderEvent }

const HISTORY_COLUMNS: Column<Change>[] = [
  ['Order #', 10, ({ order }) => num(order.id)],
  ['Customer', 22, ({ order }) => text(order.full_name)],
  ['Group', 20, ({ order }) => text(order.group_name)],
  // A corrected date says which one in its note ('Paid date'); the order date has none.
  ['Event', 14, ({ event }) => text((event.event_type === 'order_date' && event.note) || EVENT_LABEL[event.event_type])],
  ['From', 14, ({ event }) => eventValue(event.from_value)],
  ['To', 14, ({ event }) => eventValue(event.to_value)],
  ['Details', 34, ({ event }) => (event.note && event.event_type !== 'order_date' ? text(event.note) : null)],
  ['Event date (IST)', 22, ({ event }) => when(event.event_at)],
]

/** Three sheets: one row per order, one per line item, and one per recorded change. */
export function buildOrderWorkbook(orders: AdminOrder[]): Sheet<never>[] {
  return [
    sheet('Orders', ORDER_COLUMNS, orders),
    sheet('Order items', ITEM_COLUMNS, orders.flatMap((order) => order.items.map((item) => ({ order, item })))),
    sheet('Status & edit history', HISTORY_COLUMNS, orders.flatMap((order) => order.events.map((event) => ({ order, event })))),
  ]
}

/** Triggers a browser download of the .xlsx workbook. */
export async function downloadOrdersExcel(orders: AdminOrder[], scope: ExportScope): Promise<void> {
  const { default: writeXlsxFile } = await import('write-excel-file/browser')
  await writeXlsxFile(buildOrderWorkbook(orders), { worker: false }).toFile(excelFilename(scope))
}
