import { describe, expect, it } from 'vitest'
import {
  filterOrders,
  groupByCustomer,
  groupByGroup,
  groupByProduct,
  istRangeToUtc,
  monthLabel,
  monthOfRange,
  monthRange,
  orderSummary,
  recentMonths,
  summaryByMonth,
  type AdminOrder,
} from '../../src/lib/grouping'

let nextId = 1
type Item = Omit<AdminOrder['items'][number], 'id'>
function order({ items = [], ...p }: Partial<Omit<AdminOrder, 'items'>> & { items?: Item[] }): AdminOrder {
  const id = p.id ?? nextId++
  return {
    id,
    items: items.map((it, i) => ({ id: i + 1, ...it })),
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
    created_at: '2026-12-08T10:00:00Z',
    status: 'pending',
    confirmed_at: null,
    total_paise: 0,
    paid: false,
    refunded: false,
    refund_due: false,
    customer_id: 'c1',
    full_name: 'Some One',
    phone: '9000000002',
    group_id: 1,
    group_name: 'North',
    ...p,
  }
}

describe('groupByGroup', () => {
  it('sorts groups by name and sums totals', () => {
    const groups = groupByGroup([
      order({ group_id: 2, group_name: 'South', total_paise: 5000 }),
      order({ group_id: 1, group_name: 'North', total_paise: 1000 }),
      order({ group_id: 1, group_name: 'North', total_paise: 2500 }),
    ])
    expect(groups.map((g) => g.groupName)).toEqual(['North', 'South'])
    expect(groups[0].totalPaise).toBe(3500)
    expect(groups[0].orders).toHaveLength(2)
    expect(groups[1].totalPaise).toBe(5000)
  })
})

describe('cancelled orders are listed but not counted', () => {
  it('groupByGroup leaves them out of the total', () => {
    const [g] = groupByGroup([
      order({ group_id: 1, group_name: 'North', total_paise: 1000 }),
      order({ group_id: 1, group_name: 'North', total_paise: 7000, status: 'cancelled' }),
    ])
    expect(g.orders).toHaveLength(2)
    expect(g.totalPaise).toBe(1000)
  })
  it('groupByProduct leaves them out of totalQuantity and byGroup, but still lists the buyer', () => {
    const [row] = groupByProduct([
      order({
        id: 1,
        group_name: 'North',
        items: [{ product_id: 1, product_name: 'Pickle', unit: 'numbers', unit_price_paise: 12000, quantity: 1 }],
      }),
      order({
        id: 2,
        group_name: 'South',
        status: 'cancelled',
        items: [{ product_id: 1, product_name: 'Pickle', unit: 'numbers', unit_price_paise: 13000, quantity: 7 }],
      }),
    ])
    expect(row.totalQuantity).toBe(1)
    expect(row.byGroup).toEqual([{ groupName: 'North', quantity: 1 }])
    expect(row.buyers.map((b) => b.orderId)).toEqual([1, 2])
  })
})

describe('groupByProduct', () => {
  it('sums a product across groups with per-group breakdown and buyers', () => {
    const rows = groupByProduct([
      order({
        id: 7,
        full_name: 'Meera',
        phone: '9000000002',
        group_id: 1,
        group_name: 'North',
        items: [
          { product_id: 2, product_name: 'Lime', unit: 'numbers', unit_price_paise: 8000, quantity: 1 },
          { product_id: 1, product_name: 'Mango', unit: 'numbers', unit_price_paise: 12000, quantity: 2 },
        ],
      }),
      order({
        id: 8,
        full_name: 'Arjun',
        phone: '9000000003',
        group_id: 2,
        group_name: 'South',
        status: 'fulfilled',
        items: [{ product_id: 1, product_name: 'Mango', unit: 'numbers', unit_price_paise: 13000, quantity: 3 }],
      }),
    ])
    expect(rows.map((r) => r.productName)).toEqual(['Lime', 'Mango'])
    const mango = rows[1]
    expect(mango.productId).toBe(1)
    expect(mango.totalQuantity).toBe(5)
    expect(mango.byGroup).toEqual([
      { groupName: 'North', quantity: 2 },
      { groupName: 'South', quantity: 3 },
    ])
    expect(mango.buyers).toEqual([
      {
        fullName: 'Meera',
        phone: '9000000002',
        groupName: 'North',
        quantity: 2,
        unitPricePaise: 12000,
        linePaise: 24000,
        orderId: 7,
        status: 'pending',
      },
      {
        fullName: 'Arjun',
        phone: '9000000003',
        groupName: 'South',
        quantity: 3,
        unitPricePaise: 13000,
        linePaise: 39000,
        orderId: 8,
        status: 'fulfilled',
      },
    ])
  })
})

describe('groupByProduct with units', () => {
  const item = (quantity: number, unit: string) => [
    { product_id: 5, product_name: 'Rice', unit_price_paise: 100, quantity, unit },
  ]
  it('adds decimal quantities exactly and keeps different units apart', () => {
    const rows = groupByProduct([
      order({ items: item(0.1, 'kg') }),
      order({ items: item(0.2, 'kg') }),
      order({ items: item(2, 'numbers') }),
    ])
    expect(rows.map((r) => [r.unit, r.totalQuantity, r.byGroup[0].quantity])).toEqual([
      ['kg', 0.3, 0.3],
      ['numbers', 2, 2],
    ])
  })
})

describe('filterOrders', () => {
  const all = [
    order({ id: 1, status: 'pending', paid: false, phone: '9000000002', full_name: 'Meera Nair', group_id: 1, group_name: 'North', customer_id: 'm' }),
    order({ id: 2, status: 'fulfilled', paid: true, phone: '9000000003', full_name: 'Arjun Rao', group_id: 2, group_name: 'South', customer_id: 'a' }),
    order({ id: 3, status: 'cancelled', paid: true, refund_due: true, phone: '9000000003', full_name: 'Arjun Rao', group_id: 2, group_name: 'South', customer_id: 'a' }),
  ]
  const ids = (xs: AdminOrder[]) => xs.map((o) => o.id)

  it('keeps everything with an empty filter', () => {
    expect(ids(filterOrders(all, {}))).toEqual([1, 2, 3])
  })
  it('statuses drops others', () => {
    expect(ids(filterOrders(all, { statuses: ['pending'] }))).toEqual([1])
    expect(ids(filterOrders(all, { statuses: [] }))).toEqual([1, 2, 3])
  })
  it('hideCancelled drops cancelled orders unless the filter asks for them', () => {
    expect(ids(filterOrders(all, { hideCancelled: true }))).toEqual([1, 2])
    expect(ids(filterOrders(all, { hideCancelled: true, statuses: ['cancelled'] }))).toEqual([3])
    expect(ids(filterOrders(all, { hideCancelled: true, refundDue: true }))).toEqual([3])
  })
  it('paid true and false', () => {
    expect(ids(filterOrders(all, { paid: true }))).toEqual([2, 3])
    expect(ids(filterOrders(all, { paid: false }))).toEqual([1])
  })
  it('confirmed: yes keeps confirmed orders; no keeps pending orders still waiting to be confirmed', () => {
    const at = '2026-12-09T10:00:00Z'
    const mixed = [
      order({ id: 11, status: 'pending', confirmed_at: null }),
      order({ id: 12, status: 'pending', confirmed_at: at }),
      order({ id: 13, status: 'fulfilled', confirmed_at: null }),
      order({ id: 14, status: 'fulfilled', confirmed_at: at }),
      order({ id: 15, status: 'cancelled', confirmed_at: null }),
    ]
    expect(ids(filterOrders(mixed, { confirmed: true }))).toEqual([12, 14])
    expect(ids(filterOrders(mixed, { confirmed: false }))).toEqual([11])
    expect(ids(filterOrders(mixed, {}))).toEqual([11, 12, 13, 14, 15])
  })
  it('refundDue keeps only refund-due orders', () => {
    expect(ids(filterOrders(all, { refundDue: true }))).toEqual([3])
  })
  it('groupId and customerId', () => {
    expect(ids(filterOrders(all, { groupId: 2 }))).toEqual([2, 3])
    expect(ids(filterOrders(all, { customerId: 'm' }))).toEqual([1])
  })
  it('search matches a username, with or without @', () => {
    const rows = [order({ id: 7, username: 'ripe.mango', full_name: 'A B' }), order({ id: 8 })]
    expect(ids(filterOrders(rows, { search: 'RIPE' }))).toEqual([7])
    expect(ids(filterOrders(rows, { search: '@ripe' }))).toEqual([7])
  })
  it('search matches name or phone, case-insensitively', () => {
    expect(ids(filterOrders(all, { search: 'mee' }))).toEqual([1])
    expect(ids(filterOrders(all, { search: '0003' }))).toEqual([2, 3])
    expect(ids(filterOrders(all, { search: 'rao' }))).toEqual([2, 3])
    expect(ids(filterOrders(all, { search: '  ' }))).toEqual([1, 2, 3])
  })
})

describe('istRangeToUtc', () => {
  it('turns inclusive IST days into a UTC from (inclusive) and to (exclusive)', () => {
    expect(istRangeToUtc('2026-12-08', '2026-12-08')).toEqual({
      from: '2026-12-07T18:30:00.000Z',
      to: '2026-12-08T18:30:00.000Z',
    })
  })
  it('leaves open ends null', () => {
    expect(istRangeToUtc('', '')).toEqual({ from: null, to: null })
    expect(istRangeToUtc('2026-12-31', '')).toEqual({ from: '2026-12-30T18:30:00.000Z', to: null })
  })
})

describe('groupByCustomer', () => {
  it('sorts customers by name, keeps namesakes apart, and leaves cancelled orders out of totals', () => {
    const groups = groupByCustomer([
      order({ customer_id: 'z', full_name: 'Zoya', username: 'zoya', total_paise: 5000 }),
      order({ customer_id: 'a', full_name: 'Asha', username: 'asha', total_paise: 1000 }),
      order({ customer_id: 'a', full_name: 'Asha', username: 'asha', total_paise: 700, status: 'cancelled' }),
      order({ customer_id: 'a2', full_name: 'Asha', username: 'asha2', total_paise: 300 }),
    ])
    expect(groups.map((g) => g.username)).toEqual(['asha', 'asha2', 'zoya'])
    expect(groups[0]).toMatchObject({ customerId: 'a', fullName: 'Asha', totalPaise: 1000 })
    expect(groups[0].orders).toHaveLength(2)
  })
})

describe('groupByProduct money', () => {
  const line = (quantity: number, unit_price_paise: number) => ({
    product_id: 1,
    product_name: 'Rice',
    unit: 'kg',
    quantity,
    unit_price_paise,
  })

  it('adds up each line at its own price, leaving cancelled orders out', () => {
    const [rice] = groupByProduct([
      order({ items: [line(1.5, 10000)] }),
      order({ items: [line(0.333, 12000)] }),
      order({ items: [line(9, 10000)], status: 'cancelled' }),
    ])
    expect(rice.totalPaise).toBe(15000 + 3996)
    expect(rice.buyers.map((b) => b.linePaise)).toEqual([15000, 3996, 90000])
  })
})

describe('months', () => {
  it('turns a month into its first and last day', () => {
    expect(monthRange('2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(monthRange('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' })
  })

  it('recognises a date range that is exactly one month', () => {
    expect(monthOfRange('2026-11-01', '2026-11-30')).toBe('2026-11')
    expect(monthOfRange('2026-11-01', '2026-11-29')).toBe('')
    expect(monthOfRange('', '')).toBe('')
  })

  it('lists recent months newest first, by the date in India', () => {
    // 31 Dec 2026, 20:00 UTC is already 1 Jan 2027 in India.
    expect(recentMonths(Date.parse('2026-12-31T20:00:00Z'), 3)).toEqual(['2027-01', '2026-12', '2026-11'])
  })

  it('names a month', () => {
    expect(monthLabel('2026-12')).toBe('December 2026')
  })
})

describe('order money summary', () => {
  const orders = [
    order({ total_paise: 10000 }),
    order({ total_paise: 5000, paid: true, paid_paise: 5000 }),
    // Paid before a quantity went up: the difference is still to collect.
    order({ total_paise: 8000, paid: true, paid_paise: 6000 }),
    order({ total_paise: 7000, status: 'cancelled' }),
  ]

  it('counts orders and revenue without cancelled orders, and what is still to collect', () => {
    expect(orderSummary(orders)).toEqual({
      count: 3,
      revenuePaise: 23000,
      toCollectPaise: 12000,
      unpaidCount: 1,
    })
  })

  it('splits the summary by month in India, newest first', () => {
    const rows = summaryByMonth([
      order({ total_paise: 1000, created_at: '2026-11-30T19:00:00Z' }), // 1 Dec in India
      order({ total_paise: 2000, created_at: '2026-11-15T10:00:00Z' }),
      order({ total_paise: 4000, created_at: '2026-12-05T10:00:00Z', paid: true, paid_paise: 4000 }),
    ])
    expect(rows).toEqual([
      { month: '2026-12', count: 2, revenuePaise: 5000, toCollectPaise: 1000, unpaidCount: 1 },
      { month: '2026-11', count: 1, revenuePaise: 2000, toCollectPaise: 2000, unpaidCount: 1 },
    ])
  })
})
