import type { Row, Sheet, SheetOptions } from 'write-excel-file/browser'
import { formatIST } from './format'
import type { AdminOrder } from './grouping'
import { STATUS_LABEL } from './statusStyle'

export type ExportScope = 'all' | 'filtered'

const istDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

const CURRENCY_FORMAT = '0.00'

const yesNo = (flag: boolean): string => (flag ? 'Yes' : 'No')

function headerRow(titles: string[]): Row {
  return titles.map((title) => ({ value: title, fontWeight: 'bold' as const }))
}

function summarizeItems(order: AdminOrder): string {
  return order.items.map((it) => `${it.quantity} x ${it.product_name}`).join(', ')
}

export function excelFilename(scope: ExportScope, now: Date = new Date()): string {
  return `zephyr-orders-${scope}-${istDate.format(now)}.xlsx`
}

const ORDERS_COLUMNS: SheetOptions<never>['columns'] = [
  { width: 10 },
  { width: 22 },
  { width: 20 },
  { width: 22 },
  { width: 15 },
  { width: 38 },
  { width: 13 },
  { width: 12 },
  { width: 8 },
  { width: 10 },
  { width: 12 },
]

const ITEMS_COLUMNS: SheetOptions<never>['columns'] = [
  { width: 10 },
  { width: 22 },
  { width: 20 },
  { width: 22 },
  { width: 15 },
  { width: 12 },
  { width: 28 },
  { width: 10 },
  { width: 16 },
  { width: 16 },
]

/** Shapes admin order records into two Excel sheets: summary Orders and line-by-line Order items. */
export function buildOrderWorkbook(orders: AdminOrder[]): Sheet<never>[] {
  const ordersData: Row[] = [
    headerRow([
      'Order #',
      'Date (IST)',
      'Group',
      'Customer',
      'Mobile number',
      'Items',
      'Total (INR)',
      'Status',
      'Paid',
      'Refunded',
      'Refund due',
    ]),
    ...orders.map((o): Row => [
      { type: Number, value: o.id },
      { type: String, value: formatIST(o.created_at) },
      { type: String, value: o.group_name },
      { type: String, value: o.full_name },
      { type: String, value: o.phone },
      { type: String, value: summarizeItems(o) },
      { type: Number, value: o.total_paise / 100, format: CURRENCY_FORMAT },
      { type: String, value: STATUS_LABEL[o.status] },
      { type: String, value: yesNo(o.paid) },
      { type: String, value: yesNo(o.refunded) },
      { type: String, value: yesNo(o.refund_due) },
    ]),
  ]

  const itemsData: Row[] = [
    headerRow([
      'Order #',
      'Date (IST)',
      'Group',
      'Customer',
      'Mobile number',
      'Status',
      'Product',
      'Quantity',
      'Unit price (INR)',
      'Line total (INR)',
    ]),
    ...orders.flatMap((o): Row[] => {
      const date = formatIST(o.created_at)
      const status = STATUS_LABEL[o.status]
      return o.items.map((it): Row => [
        { type: Number, value: o.id },
        { type: String, value: date },
        { type: String, value: o.group_name },
        { type: String, value: o.full_name },
        { type: String, value: o.phone },
        { type: String, value: status },
        { type: String, value: it.product_name },
        { type: Number, value: it.quantity },
        { type: Number, value: it.unit_price_paise / 100, format: CURRENCY_FORMAT },
        { type: Number, value: (it.unit_price_paise * it.quantity) / 100, format: CURRENCY_FORMAT },
      ])
    }),
  ]

  return [
    { sheet: 'Orders', data: ordersData, columns: ORDERS_COLUMNS },
    { sheet: 'Order items', data: itemsData, columns: ITEMS_COLUMNS },
  ]
}

/** Triggers a browser download of the two-sheet .xlsx workbook. */
export async function downloadOrdersExcel(orders: AdminOrder[], scope: ExportScope): Promise<void> {
  const { default: writeXlsxFile } = await import('write-excel-file/browser')
  await writeXlsxFile(buildOrderWorkbook(orders), { worker: false }).toFile(excelFilename(scope))
}
