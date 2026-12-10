import { beforeEach, describe, expect, it } from 'vitest'
import { asAdminDb, asAnon, asUser, migrate, resetDb, SEED, SEED_GROUPS, SEED_PRODUCTS, signUpUser } from './helpers'

const { mango, lime } = SEED_PRODUCTS
const { north } = SEED_GROUPS

const p0001 = (message: string) => ({ code: 'P0001', message })

const call = (fn: string, args: unknown[], userId: string = SEED.admin) =>
  asUser(userId, (db) =>
    db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')})`, args),
  )

/** Meera's order: 2 mango at ₹120 and 1 lime at ₹80 = ₹320. Leaves mango 18, lime 0. */
async function placeOrder(): Promise<number> {
  return asUser(SEED.meera, async (db) => {
    const { rows } = await db.query<{ id: string }>('select public.place_order($1, $2::jsonb) as id', [
      north,
      JSON.stringify([
        { product_id: mango, quantity: 2 },
        { product_id: lime, quantity: 1 },
      ]),
    ])
    return Number(rows[0].id)
  })
}

type Item = { id: number; product_id: number; quantity: number }
type Event = { event_type: string; from_value: string | null; to_value: string | null; note: string | null; event_at: string }
type Order = {
  id: number
  username: string
  status: string
  total_paise: number
  paid: boolean
  refunded: boolean
  refund_due: boolean
  paid_paise: number
  refunded_paise: number
  refund_amount_paise: number
  created_at: string
  status_changed_at: string
  fulfilled_at: string | null
  cancelled_at: string | null
  paid_at: string | null
  refunded_at: string | null
  items: Item[]
  events: Event[]
}

async function order(id: number): Promise<Order> {
  const { rows } = await asUser(SEED.admin, (db) => db.query('select public.admin_orders(null, null) as o'))
  return (rows[0].o as Order[]).find((o) => o.id === id)!
}

const itemOf = async (orderId: number, productId: number) =>
  (await order(orderId)).items.find((i) => i.product_id === productId)!.id

const setQuantity = async (orderId: number, productId: number, quantity: number, at?: string) =>
  call('admin_set_order_item_quantity', [await itemOf(orderId, productId), quantity, at ?? null])

const stocks = async () => {
  const { rows } = await asAdminDb((db) =>
    db.query('select id::int, stock from public.products where id = any($1) order by id', [[mango, lime]]),
  )
  return rows.map((r) => r.stock)
}

const AT = '2026-01-15T12:00:00+05:30'
const same = (a: string | null, b: string) => expect(new Date(a!).getTime()).toBe(new Date(b).getTime())

let id: number
beforeEach(async () => {
  await resetDb()
  id = await placeOrder()
})

describe('admin_set_order_item_quantity', () => {
  it('changes the quantity and total, and never touches product stock', async () => {
    await setQuantity(id, mango, 1.5)
    expect(await order(id)).toMatchObject({ total_paise: 18000 + 8000 })
    expect(await stocks()).toEqual([18, 0])
    await setQuantity(id, mango, 5)
    expect(await order(id)).toMatchObject({ total_paise: 60000 + 8000 })
    expect(await stocks()).toEqual([18, 0])
  })

  it('rounds each line to whole paise', async () => {
    await setQuantity(id, mango, 0.333)
    expect(await order(id)).toMatchObject({ total_paise: 3996 + 8000 })
  })

  it('takes an item that ran out down to 0, refunding it, without touching stock', async () => {
    await call('admin_set_paid', [id, true])
    await setQuantity(id, lime, 0)
    const o = await order(id)
    expect(o).toMatchObject({ total_paise: 24000, refund_due: true, refund_amount_paise: 8000 })
    expect(o.items.find((i) => i.product_id === lime)!.quantity).toBe(0)
    expect(o.events.at(-1)).toMatchObject({ from_value: '1', to_value: '0', note: 'Lime pickle' })
    expect(await stocks()).toEqual([18, 0])

    // There was none to give back, so cancelling returns only the other line.
    await call('admin_set_status', [id, 'cancelled'])
    expect(await stocks()).toEqual([20, 0])
  })

  it.each([-1, 1.0005, 1e12])('refuses the quantity %d', async (q) => {
    await expect(setQuantity(id, mango, q)).rejects.toMatchObject(p0001('invalid_quantity'))
    expect(await order(id)).toMatchObject({ total_paise: 32000 })
  })

  it('refuses a total too large to store', async () => {
    await expect(setQuantity(id, mango, 999999)).rejects.toMatchObject(p0001('order_too_large'))
  })

  it('refuses an unknown line and a cancelled order', async () => {
    await expect(call('admin_set_order_item_quantity', [999999, 1, null])).rejects.toMatchObject(
      p0001('order_not_found'),
    )
    await call('admin_set_status', [id, 'cancelled'])
    await expect(setQuantity(id, mango, 1)).rejects.toMatchObject(p0001('order_cancelled'))
  })

  it('logs the change with the product, both quantities and the given date', async () => {
    await setQuantity(id, mango, 1.5, AT)
    const e = (await order(id)).events.at(-1)!
    expect(e).toMatchObject({ event_type: 'quantity', from_value: '2', to_value: '1.5', note: 'Mango pickle' })
    same(e.event_at, AT)
  })

  it('cancelling returns what was reserved, never more than the edited quantity', async () => {
    await setQuantity(id, mango, 5)
    await call('admin_set_status', [id, 'cancelled'])
    expect(await stocks()).toEqual([20, 1])
    await call('admin_set_status', [id, 'pending'])
    expect(await stocks()).toEqual([18, 0])
    await setQuantity(id, mango, 0.5)
    await asUser(SEED.meera, (db) => db.query('select public.cancel_my_order($1)', [id]))
    expect(await stocks()).toEqual([18.5, 1])
  })
})

describe('refunds', () => {
  const refund = (on: boolean, at?: string) => call('admin_set_refunded', [id, on, at ?? null])
  const money = async () => {
    const o = await order(id)
    return {
      total: o.total_paise,
      paid: o.paid_paise,
      refunded: o.refunded_paise,
      owed: o.refund_amount_paise,
      due: o.refund_due,
      flag: o.refunded,
    }
  }

  it('records the amount paid, and owes nothing', async () => {
    await call('admin_set_paid', [id, true, AT])
    expect(await money()).toEqual({ total: 32000, paid: 32000, refunded: 0, owed: 0, due: false, flag: false })
    same((await order(id)).paid_at, AT)
  })

  it('owes the difference when a paid order shrinks, and again if it shrinks after a refund', async () => {
    await call('admin_set_paid', [id, true])
    await setQuantity(id, mango, 1.5)
    expect(await money()).toMatchObject({ total: 26000, owed: 6000, due: true, flag: false })
    await refund(true, AT)
    expect(await money()).toMatchObject({ paid: 32000, refunded: 6000, owed: 0, due: false, flag: true })
    same((await order(id)).refunded_at, AT)

    await setQuantity(id, mango, 1)
    expect(await money()).toMatchObject({ refunded: 6000, owed: 6000, due: true, flag: false })
    await refund(true)
    expect(await money()).toMatchObject({ refunded: 12000, owed: 0, flag: true })

    // Unticking undoes the last refund only.
    await refund(false)
    expect(await money()).toMatchObject({ refunded: 6000, owed: 6000, due: true, flag: false })
  })

  it('owes the rest of the money when a part-refunded order is cancelled', async () => {
    await call('admin_set_paid', [id, true])
    await setQuantity(id, mango, 1)
    await refund(true)
    await call('admin_set_status', [id, 'cancelled'])
    expect(await money()).toMatchObject({ owed: 20000, due: true, flag: false })
    await refund(true)
    expect(await money()).toMatchObject({ refunded: 32000, owed: 0, flag: true })
  })

  it('owes nothing when an unpaid order shrinks, and refuses a refund', async () => {
    await setQuantity(id, mango, 1)
    expect(await money()).toMatchObject({ owed: 0, due: false })
    await expect(refund(true)).rejects.toMatchObject(p0001('refund_not_applicable'))
  })

  it('marking unpaid clears the money record', async () => {
    await call('admin_set_paid', [id, true])
    await setQuantity(id, mango, 1)
    await refund(true)
    await call('admin_set_paid', [id, false])
    expect(await money()).toMatchObject({ paid: 0, refunded: 0, owed: 0, flag: false })
    expect(await order(id)).toMatchObject({ paid_at: null, refunded_at: null })
  })
})

describe('dates and history', () => {
  it('starts with a created event', async () => {
    const o = await order(id)
    expect(o.username).toBe('meera')
    expect(o.events).toEqual([expect.objectContaining({ event_type: 'created', to_value: 'pending' })])
    same(o.events[0].event_at, o.created_at)
    same(o.status_changed_at, o.created_at)
    expect(o).toMatchObject({ fulfilled_at: null, cancelled_at: null, paid_at: null, refunded_at: null })
  })

  it('dates status changes with the given date, or now', async () => {
    await call('admin_set_status', [id, 'fulfilled', AT])
    let o = await order(id)
    same(o.status_changed_at, AT)
    same(o.fulfilled_at, AT)
    expect(o.events.at(-1)).toMatchObject({ event_type: 'status', from_value: 'pending', to_value: 'fulfilled' })

    await call('admin_set_status', [id, 'cancelled'])
    o = await order(id)
    expect(Date.now() - new Date(o.cancelled_at!).getTime()).toBeLessThan(60_000)
    same(o.fulfilled_at, AT)

    await call('admin_set_status', [id, 'pending'])
    expect(await order(id)).toMatchObject({ fulfilled_at: null, cancelled_at: null })
  })

  it('dates a customer cancellation', async () => {
    await asUser(SEED.meera, (db) => db.query('select public.cancel_my_order($1)', [id]))
    const o = await order(id)
    expect(o.cancelled_at).not.toBeNull()
    expect(o.events.at(-1)).toMatchObject({ event_type: 'status', to_value: 'cancelled' })
  })

  it('changes the order date and logs the old and new days in IST', async () => {
    await call('admin_set_order_created_at', [id, '2026-01-14T19:00:00Z'])
    const o = await order(id)
    same(o.created_at, '2026-01-14T19:00:00Z')
    expect(o.events.at(-1)).toMatchObject({ event_type: 'order_date', to_value: '2026-01-15' })
    await expect(call('admin_set_order_created_at', [id, null])).rejects.toMatchObject(p0001('invalid_date'))
    await expect(call('admin_set_order_created_at', [999999, AT])).rejects.toMatchObject(p0001('order_not_found'))
  })
})

describe('access', () => {
  it.each([
    ['admin_set_order_item_quantity', [1, 1, null]],
    ['admin_set_order_created_at', [1, AT]],
  ] as [string, unknown[]][])('%s is for admins only', async (fn, args) => {
    await expect(call(fn, args, SEED.meera)).rejects.toMatchObject(p0001('not_admin'))
    await expect(asAnon((db) => db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`)})`, args))).rejects
      .toMatchObject({ code: '42501' })
  })

  it('shows the history to admins only', async () => {
    const count = (userId: string) =>
      asUser(userId, async (db) => (await db.query('select * from public.order_events')).rows.length)
    expect(await count(SEED.admin)).toBe(1)
    expect(await count(SEED.meera)).toBe(0)
    await expect(
      asUser(SEED.admin, (db) => db.query('delete from public.order_events')),
    ).rejects.toMatchObject({ code: '42501' })
  })
})

describe('migrating orders that already exist', () => {
  it('records what was paid and refunded, and a history for each order', async () => {
    await resetDb('0009')
    const user = await signUpUser('9876543210@residents.invalid', 'pass-123', {
      phone: '9876543210',
      full_name: 'Old Hand',
      username: 'oldhand',
    })
    await asAdminDb(async (db) => {
      await db.query(`insert into public.groups (name) values ('North')`)
      await db.query(`insert into public.products (name, stock) values ('Rice', 5)`)
      for (const [status, paid, refunded] of [
        ['pending', false, false],
        ['fulfilled', true, false],
        ['cancelled', true, true],
      ]) {
        const { rows } = await db.query(
          `insert into public.orders (customer_id, group_id, status, total_paise, created_at, updated_at)
           values ($1, (select id from public.groups), $2, 5000, '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z')
           returning id`,
          [user, status],
        )
        await db.query(
          `insert into public.order_items (order_id, product_id, product_name, unit_price_paise, quantity)
           values ($1, (select id from public.products), 'Rice', 5000, 1)`,
          [rows[0].id],
        )
        await db.query(
          `insert into public.order_admin (order_id, paid, refunded, updated_at) values ($1, $2, $3, '2026-01-03T00:00:00Z')`,
          [rows[0].id, paid, refunded],
        )
      }
    })
    await migrate('0009')

    const { rows } = await asAdminDb((db) =>
      db.query(
        `select o.status, o.updated_at, o.status_changed_at, o.fulfilled_at, o.cancelled_at,
                a.paid_at, a.paid_paise, a.refunded_paise, a.refunded_at, i.reserved_quantity,
                (select array_agg(e.event_type order by e.id) from public.order_events e where e.order_id = o.id) as events
           from public.orders o
           join public.order_admin a on a.order_id = o.id
           join public.order_items i on i.order_id = o.id
          order by o.id`,
      ),
    )
    const day = (n: number) => new Date(`2026-01-0${n}T00:00:00Z`)
    expect(rows).toEqual([
      expect.objectContaining({
        status_changed_at: day(1), fulfilled_at: null, cancelled_at: null, updated_at: day(2),
        paid_at: null, paid_paise: 0, refunded_paise: 0, reserved_quantity: 1, events: ['created'],
      }),
      expect.objectContaining({
        status_changed_at: day(2), fulfilled_at: day(2), cancelled_at: null,
        paid_at: day(3), paid_paise: 5000, refunded_paise: 0, events: ['created', 'status', 'paid'],
      }),
      expect.objectContaining({
        status_changed_at: day(2), fulfilled_at: null, cancelled_at: day(2),
        paid_paise: 5000, refunded_paise: 5000, refunded_at: day(3), events: ['created', 'status', 'paid', 'refunded'],
      }),
    ])
  })
})

describe('admin_set_order_date', () => {
  const LATER = '2026-02-20T12:00:00+05:30'
  const setDate = (kind: string, at: string | null, orderId = id, userId: string = SEED.admin) =>
    call('admin_set_order_date', [orderId, kind, at], userId)

  it('corrects the fulfilled date of a fulfilled order, with the status date and history', async () => {
    await call('admin_set_status', [id, 'fulfilled', AT])
    await setDate('fulfilled', LATER)
    const o = await order(id)
    same(o.fulfilled_at, LATER)
    same(o.status_changed_at, LATER)
    expect(o.events.at(-1)).toMatchObject({
      event_type: 'order_date',
      from_value: '2026-01-15',
      to_value: '2026-02-20',
      note: 'Fulfilled date',
    })
  })

  it('leaves the status date alone when correcting an earlier fulfilment of a cancelled order', async () => {
    await call('admin_set_status', [id, 'fulfilled', AT])
    await call('admin_set_status', [id, 'cancelled', LATER])
    await setDate('fulfilled', '2026-01-02T12:00:00+05:30')
    let o = await order(id)
    same(o.fulfilled_at, '2026-01-02T12:00:00+05:30')
    same(o.status_changed_at, LATER)
    await setDate('cancelled', '2026-03-01T12:00:00+05:30')
    o = await order(id)
    same(o.cancelled_at, '2026-03-01T12:00:00+05:30')
    same(o.status_changed_at, '2026-03-01T12:00:00+05:30')
  })

  it('corrects the paid and refunded dates', async () => {
    await call('admin_set_paid', [id, true, AT])
    await call('admin_set_status', [id, 'cancelled', AT])
    await call('admin_set_refunded', [id, true, AT])
    await setDate('paid', LATER)
    await setDate('refunded', LATER)
    const o = await order(id)
    same(o.paid_at, LATER)
    same(o.refunded_at, LATER)
    same(o.cancelled_at, AT)
    expect(o.events.slice(-2).map((e) => e.note)).toEqual(['Paid date', 'Refunded date'])
  })

  it('writes no history when the date is unchanged', async () => {
    await call('admin_set_paid', [id, true, AT])
    const before = (await order(id)).events.length
    await setDate('paid', AT)
    expect((await order(id)).events).toHaveLength(before)
  })

  it('refuses a date for something that has not happened', async () => {
    for (const kind of ['fulfilled', 'cancelled', 'paid', 'refunded']) {
      await expect(setDate(kind, AT)).rejects.toMatchObject(p0001('date_not_applicable'))
    }
  })

  it('refuses a missing date, an unknown kind, an unknown order and anyone but an admin', async () => {
    await call('admin_set_paid', [id, true, AT])
    await expect(setDate('paid', null)).rejects.toMatchObject(p0001('invalid_date'))
    await expect(setDate('created', AT)).rejects.toMatchObject(p0001('invalid_date'))
    await expect(setDate('paid', AT, 999999)).rejects.toMatchObject(p0001('order_not_found'))
    await expect(setDate('paid', LATER, id, SEED.meera)).rejects.toMatchObject(p0001('not_admin'))
    await expect(
      asAnon((db) => db.query('select public.admin_set_order_date($1, $2, $3)', [id, 'paid', LATER])),
    ).rejects.toMatchObject({ code: '42501' })
  })
})
