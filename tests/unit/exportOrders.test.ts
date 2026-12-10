import { describe, expect, it } from 'vitest'
import writeXlsxFile from 'write-excel-file/node'
import type { AdminOrder } from '../../src/lib/grouping'
import { buildOrderWorkbook, excelFilename } from '../../src/lib/exportOrders'

const sampleOrders: AdminOrder[] = [
  {
    id: 42,
    created_at: '2026-12-09T09:15:00.000Z',
    status: 'fulfilled',
    total_paise: 26188,
    paid: true,
    refunded: true,
    refund_due: false,
    customer_id: 'u1',
    username: 'someone',
    paid_paise: 30550,
    refunded_paise: 6000,
    refund_amount_paise: 0,
    confirmed_at: null,
  status_changed_at: '2026-12-09T10:00:00Z',
    fulfilled_at: '2026-12-09T10:00:00Z',
    cancelled_at: null,
    paid_at: '2026-12-09T09:30:00Z',
    refunded_at: '2026-12-09T11:00:00Z',
    events: [
      { event_type: 'created', from_value: null, to_value: 'pending', note: null, event_at: '2026-12-09T09:15:00Z' },
      { event_type: 'status', from_value: 'pending', to_value: 'fulfilled', note: null, event_at: '2026-12-09T10:00:00Z' },
      { event_type: 'quantity', from_value: '1.5', to_value: '1.25', note: 'Baby Spinach', event_at: '2026-12-09T10:30:00Z' },
    ],
    full_name: 'Meera Nair',
    phone: '9876543210',
    group_id: 1,
    group_name: 'Meadow Homes',
    items: [
      { id: 1, product_id: 10, product_name: 'Heirloom Tomatoes', unit: 'numbers', unit_price_paise: 9000, quantity: 2 },
      { id: 2, product_id: 11, product_name: 'Baby Spinach', unit: 'kg', unit_price_paise: 6550, quantity: 1.25 },
    ],
  },
  {
    id: 41,
    created_at: '2026-12-08T19:00:00.000Z',
    status: 'cancelled',
    total_paise: 11000,
    paid: true,
    refunded: false,
    refund_due: true,
    customer_id: 'u2',
    username: 'someone',
    paid_paise: 11000,
    refunded_paise: 0,
    refund_amount_paise: 11000,
    confirmed_at: null,
  status_changed_at: '2026-12-08T20:00:00Z',
    fulfilled_at: null,
    cancelled_at: '2026-12-08T20:00:00Z',
    paid_at: null,
    refunded_at: null,
    events: [],
    full_name: 'Arjun Rao',
    phone: '9123456789',
    group_id: 2,
    group_name: 'Riverside Colony',
    items: [{ id: 3, product_id: 10, product_name: 'Heirloom Tomatoes', unit: 'numbers', unit_price_paise: 11000, quantity: 1 }],
  },
]

describe('excelFilename', () => {
  it('builds IST-dated filenames for all and filtered exports', () => {
    expect(excelFilename('all', new Date('2026-12-09T10:00:00Z'))).toBe('zypher-orders-all-2026-12-09.xlsx')
    expect(excelFilename('filtered', new Date('2026-12-09T19:00:00Z'))).toBe('zypher-orders-filtered-2026-12-10.xlsx')
  })
})

type Cell = { value: unknown; type?: unknown; format?: string } | null

/** A sheet's rows as plain values, keyed by the header titles; missing cells read as ''. */
function rows(sheet: { data: unknown[] }): Record<string, unknown>[] {
  const [header, ...body] = sheet.data as Cell[][]
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h!.value as string, r[i]?.value ?? ''])))
}
const titles = (sheet: { data: unknown[] }) => (sheet.data[0] as Cell[]).map((c) => c!.value)
const cell = (sheet: { data: unknown[] }, row: number, title: string) =>
  (sheet.data[row] as Cell[])[titles(sheet).indexOf(title)]!

describe('buildOrderWorkbook', () => {
  it('has three sheets with the agreed columns', () => {
    const sheets = buildOrderWorkbook(sampleOrders)
    expect(sheets.map((s) => s.sheet)).toEqual(['Orders', 'Order items', 'Status & edit history'])
    expect(titles(sheets[0])).toEqual([
      'Order #', 'Order date (IST)', 'Group', 'Customer', 'Username', 'Mobile number', 'Items',
      'Total (INR)', 'Paid (INR)', 'Refund amount (INR)', 'Status', 'Status changed date',
      'Fulfilled date', 'Cancelled date', 'Paid', 'Paid date', 'Refund due', 'Refunded', 'Refunded date',
    ])
    expect(titles(sheets[1])).toEqual([
      'Order #', 'Order date (IST)', 'Group', 'Customer', 'Username', 'Mobile number', 'Status',
      'Product', 'Unit', 'Quantity', 'Unit price (INR)', 'Line total (INR)',
    ])
    expect(titles(sheets[2])).toEqual([
      'Order #', 'Customer', 'Group', 'Event', 'From', 'To', 'Details', 'Event date (IST)',
    ])
    for (const s of sheets) expect(s.columns).toHaveLength(titles(s).length)
  })

  it('writes one row per order with money, dates and string phones', () => {
    const [orders] = buildOrderWorkbook(sampleOrders)
    expect(rows(orders)).toEqual([
      {
        'Order #': 42,
        'Order date (IST)': '9 Dec 2026, 2:45 pm',
        Group: 'Meadow Homes',
        Customer: 'Meera Nair',
        Username: 'someone',
        'Mobile number': '9876543210',
        Items: '2 x Heirloom Tomatoes, 1.25 kg x Baby Spinach',
        'Total (INR)': 261.88,
        'Paid (INR)': 305.5,
        'Refund amount (INR)': 60,
        Status: 'Fulfilled',
        'Status changed date': '9 Dec 2026, 3:30 pm',
        'Fulfilled date': '9 Dec 2026, 3:30 pm',
        'Cancelled date': '',
        Paid: 'Yes',
        'Paid date': '9 Dec 2026, 3:00 pm',
        'Refund due': 'No',
        Refunded: 'Yes',
        'Refunded date': '9 Dec 2026, 4:30 pm',
      },
      expect.objectContaining({
        'Order #': 41,
        'Refund amount (INR)': 110,
        Status: 'Cancelled',
        'Cancelled date': '9 Dec 2026, 1:30 am',
        'Refund due': 'Yes',
        Refunded: 'No',
        'Refunded date': '',
      }),
    ])
    expect(cell(orders, 1, 'Mobile number').type).toBe(String)
    for (const title of ['Total (INR)', 'Paid (INR)', 'Refund amount (INR)']) {
      expect(cell(orders, 1, title)).toMatchObject({ type: Number, format: '0.00' })
    }
  })

  it('writes one row per line with its unit, numeric quantity and rounded line total', () => {
    const items = buildOrderWorkbook(sampleOrders)[1]
    expect(rows(items)).toHaveLength(3)
    expect(rows(items)[1]).toMatchObject({
      Username: 'someone',
      Product: 'Baby Spinach',
      Unit: 'kg',
      Quantity: 1.25,
      'Unit price (INR)': 65.5,
      'Line total (INR)': 81.88,
    })
    expect(cell(items, 2, 'Quantity').type).toBe(Number)
    expect(cell(items, 2, 'Line total (INR)')).toMatchObject({ type: Number, format: '0.00' })
  })

  it('lists every recorded change in the history sheet', () => {
    const history = rows(buildOrderWorkbook(sampleOrders)[2])
    expect(history.map((r) => [r.Event, r.From, r.To, r.Details])).toEqual([
      ['Order placed', '', 'Pending', ''],
      ['Status', 'Pending', 'Fulfilled', ''],
      ['Quantity', '1.5', '1.25', 'Baby Spinach'],
    ])
    expect(history[2]).toMatchObject({
      'Order #': 42,
      Customer: 'Meera Nair',
      Group: 'Meadow Homes',
      'Event date (IST)': '9 Dec 2026, 4:00 pm',
    })
  })

  it('handles empty orders and produces a valid xlsx archive buffer', async () => {
    for (const s of buildOrderWorkbook([])) expect(s.data).toHaveLength(1)

    const buf = await writeXlsxFile(buildOrderWorkbook(sampleOrders), { worker: false }).toBuffer()
    expect(buf.subarray(0, 2).toString('utf8')).toBe('PK')
    expect(buf.toString('latin1')).toContain('xl/worksheets/sheet3.xml')
  })
})

describe('date corrections in the history sheet', () => {
  it('name which date was changed', () => {
    const base = { from_value: '2026-01-01', to_value: '2026-01-02', event_at: '2026-12-10T06:30:00Z' }
    const history = buildOrderWorkbook([
      {
        ...sampleOrders[0],
        events: [
          { ...base, event_type: 'order_date', note: 'Paid date' },
          { ...base, event_type: 'order_date', note: null },
        ],
      },
    ])[2]
    expect(rows(history).map((r) => [r.Event, r.Details])).toEqual([
      ['Paid date', ''],
      ['Order date', ''],
    ])
  })
})
