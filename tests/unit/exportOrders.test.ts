import { describe, expect, it } from 'vitest'
import writeXlsxFile from 'write-excel-file/node'
import type { AdminOrder } from '../../src/lib/grouping'
import { buildOrderWorkbook, excelFilename } from '../../src/lib/exportOrders'

const sampleOrders: AdminOrder[] = [
  {
    id: 42,
    created_at: '2026-12-09T09:15:00.000Z',
    status: 'fulfilled',
    total_paise: 24550,
    paid: true,
    refunded: false,
    refund_due: false,
    customer_id: 'u1',
    username: 'someone',
    paid_paise: 0,
    refunded_paise: 0,
    refund_amount_paise: 0,
    status_changed_at: '2026-12-08T10:00:00Z',
    fulfilled_at: null,
    cancelled_at: null,
    paid_at: null,
    refunded_at: null,
    events: [],
    full_name: 'Meera Nair',
    phone: '9876543210',
    group_id: 1,
    group_name: 'Meadow Homes',
    items: [
      { id: 1, product_id: 10, product_name: 'Heirloom Tomatoes', unit: 'numbers', unit_price_paise: 9000, quantity: 2 },
      { id: 2, product_id: 11, product_name: 'Baby Spinach', unit: 'numbers', unit_price_paise: 6550, quantity: 1 },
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
    paid_paise: 0,
    refunded_paise: 0,
    refund_amount_paise: 0,
    status_changed_at: '2026-12-08T10:00:00Z',
    fulfilled_at: null,
    cancelled_at: null,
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

describe('buildOrderWorkbook', () => {
  it('builds Orders and Order items sheets with string phones and INR currency cells', () => {
    const sheets = buildOrderWorkbook(sampleOrders)
    expect(sheets.map((s) => s.sheet)).toEqual(['Orders', 'Order items'])

    const [ordersSheet, itemsSheet] = sheets
    expect(ordersSheet.data).toHaveLength(3)
    expect(itemsSheet.data).toHaveLength(4)

    const firstOrderRow = ordersSheet.data[1] as { value: unknown; type?: unknown; format?: string }[]
    expect(firstOrderRow.map((c) => c.value)).toEqual([
      42,
      '9 Dec 2026, 2:45 pm',
      'Meadow Homes',
      'Meera Nair',
      '9876543210',
      '2 x Heirloom Tomatoes, 1 x Baby Spinach',
      245.5,
      'Fulfilled',
      'Yes',
      'No',
      'No',
    ])
    expect(firstOrderRow[4].type).toBe(String)
    expect(firstOrderRow[6]).toMatchObject({ type: Number, format: '0.00' })

    const secondOrderRow = ordersSheet.data[2] as { value: unknown }[]
    expect(secondOrderRow[7].value).toBe('Cancelled')
    expect(secondOrderRow[10].value).toBe('Yes')

    const firstItemRow = itemsSheet.data[1] as { value: unknown; type?: unknown; format?: string }[]
    expect(firstItemRow.map((c) => c.value)).toEqual([
      42,
      '9 Dec 2026, 2:45 pm',
      'Meadow Homes',
      'Meera Nair',
      '9876543210',
      'Fulfilled',
      'Heirloom Tomatoes',
      2,
      90,
      180,
    ])
    expect(firstItemRow[4].type).toBe(String)
    expect(firstItemRow[8]).toMatchObject({ type: Number, format: '0.00' })
    expect(firstItemRow[9]).toMatchObject({ type: Number, format: '0.00' })
  })

  it('handles empty orders and produces a valid xlsx archive buffer', async () => {
    const emptySheets = buildOrderWorkbook([])
    expect(emptySheets[0].data).toHaveLength(1)
    expect(emptySheets[1].data).toHaveLength(1)

    const buf = await writeXlsxFile(buildOrderWorkbook(sampleOrders), { worker: false }).toBuffer()
    expect(buf.subarray(0, 2).toString('utf8')).toBe('PK')
    expect(buf.toString('latin1')).toContain('xl/worksheets/sheet2.xml')
  })
})
