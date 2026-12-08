import { describe, expect, it } from 'vitest'
import {
  filterOrders,
  groupByApartment,
  groupByProduct,
  istRangeToUtc,
  type AdminOrder,
} from '../../src/lib/grouping'

let nextId = 1
function order(p: Partial<AdminOrder> & { items?: AdminOrder['items'] }): AdminOrder {
  const id = p.id ?? nextId++
  return {
    id,
    created_at: '2026-12-08T10:00:00Z',
    status: 'pending',
    total_paise: 0,
    paid: false,
    refunded: false,
    refund_due: false,
    customer_id: 'c1',
    username: 'user',
    full_name: 'Some One',
    apartment: '1A',
    items: [],
    ...p,
  }
}

describe('groupByApartment', () => {
  it('puts 2A before 10A and sums totals', () => {
    const groups = groupByApartment([
      order({ apartment: '10A', total_paise: 5000 }),
      order({ apartment: '2A', total_paise: 1000 }),
      order({ apartment: '2A', total_paise: 2500 }),
    ])
    expect(groups.map((g) => g.apartment)).toEqual(['2A', '10A'])
    expect(groups[0].totalPaise).toBe(3500)
    expect(groups[0].orders).toHaveLength(2)
    expect(groups[1].totalPaise).toBe(5000)
  })
})

describe('cancelled orders are listed but not counted', () => {
  it('groupByApartment leaves them out of the total', () => {
    const [g] = groupByApartment([
      order({ apartment: '2A', total_paise: 1000 }),
      order({ apartment: '2A', total_paise: 7000, status: 'cancelled' }),
    ])
    expect(g.orders).toHaveLength(2)
    expect(g.totalPaise).toBe(1000)
  })
  it('groupByProduct leaves them out of the quantity but still lists the buyer', () => {
    const [row] = groupByProduct([
      order({ id: 1, items: [{ product_id: 1, product_name: 'Pickle', unit_price_paise: 1, quantity: 1 }] }),
      order({ id: 2, status: 'cancelled', items: [{ product_id: 1, product_name: 'Pickle', unit_price_paise: 1, quantity: 7 }] }),
    ])
    expect(row.totalQuantity).toBe(1)
    expect(row.buyers.map((b) => b.orderId)).toEqual([1, 2])
  })
})

describe('groupByProduct', () => {
  it('sums a product across orders and lists each buyer, sorted by name', () => {
    const rows = groupByProduct([
      order({
        id: 7,
        full_name: 'Meera',
        apartment: '4B',
        items: [
          { product_id: 2, product_name: 'Chutney', unit_price_paise: 100, quantity: 1 },
          { product_id: 1, product_name: 'Pickle', unit_price_paise: 200, quantity: 2 },
        ],
      }),
      order({
        id: 8,
        full_name: 'Arjun',
        apartment: '2A',
        status: 'completed',
        items: [{ product_id: 1, product_name: 'Pickle', unit_price_paise: 200, quantity: 3 }],
      }),
    ])
    expect(rows.map((r) => r.productName)).toEqual(['Chutney', 'Pickle'])
    const pickle = rows[1]
    expect(pickle.productId).toBe(1)
    expect(pickle.totalQuantity).toBe(5)
    expect(pickle.buyers).toEqual([
      { fullName: 'Meera', apartment: '4B', quantity: 2, orderId: 7, status: 'pending' },
      { fullName: 'Arjun', apartment: '2A', quantity: 3, orderId: 8, status: 'completed' },
    ])
  })
})

describe('filterOrders', () => {
  const all = [
    order({ id: 1, status: 'pending', paid: false, username: 'meera', full_name: 'Meera Nair', apartment: '4B', customer_id: 'm' }),
    order({ id: 2, status: 'completed', paid: true, username: 'arjun', full_name: 'Arjun Rao', apartment: '2A', customer_id: 'a' }),
    order({ id: 3, status: 'cancelled', paid: true, refund_due: true, username: 'arjun', full_name: 'Arjun Rao', apartment: '2A', customer_id: 'a' }),
  ]
  const ids = (xs: AdminOrder[]) => xs.map((o) => o.id)

  it('keeps everything with an empty filter', () => {
    expect(ids(filterOrders(all, {}))).toEqual([1, 2, 3])
  })
  it('statuses drops others', () => {
    expect(ids(filterOrders(all, { statuses: ['pending'] }))).toEqual([1])
    expect(ids(filterOrders(all, { statuses: [] }))).toEqual([1, 2, 3])
  })
  it('paid true and false', () => {
    expect(ids(filterOrders(all, { paid: true }))).toEqual([2, 3])
    expect(ids(filterOrders(all, { paid: false }))).toEqual([1])
  })
  it('refundDue keeps only refund-due orders', () => {
    expect(ids(filterOrders(all, { refundDue: true }))).toEqual([3])
  })
  it('apartment and resident', () => {
    expect(ids(filterOrders(all, { apartment: '2A' }))).toEqual([2, 3])
    expect(ids(filterOrders(all, { customerId: 'm' }))).toEqual([1])
  })
  it('search matches name or username, case-insensitively', () => {
    expect(ids(filterOrders(all, { search: 'mee' }))).toEqual([1])
    expect(ids(filterOrders(all, { search: 'ARJ' }))).toEqual([2, 3])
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
