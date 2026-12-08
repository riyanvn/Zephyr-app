import { beforeEach, describe, expect, it } from 'vitest'
import { asAdminDb, asAnon, asUser, resetDb, SEED, SEED_PRODUCTS, type Db } from './helpers'

const { pickle, chutney, hidden } = SEED_PRODUCTS

beforeEach(async () => {
  await resetDb()
})

type Line = Record<string, unknown>

async function placeOrder(userId: string, items: Line[] | unknown): Promise<number> {
  return asUser(userId, async (db) => {
    const { rows } = await db.query<{ id: string }>('select public.place_order($1::jsonb) as id', [
      JSON.stringify(items),
    ])
    return Number(rows[0].id)
  })
}

function cancel(userId: string, orderId: number) {
  return asUser(userId, (db) => db.query('select public.cancel_my_order($1)', [orderId]))
}

const p0001 = (message: string) => ({ code: 'P0001', message })

async function stock(id: number): Promise<number> {
  const { rows } = await asAdminDb((db) =>
    db.query<{ stock: number }>('select stock from public.products where id = $1', [id]),
  )
  return rows[0].stock
}

async function orderRow(id: number) {
  const { rows } = await asAdminDb((db) => db.query('select * from public.orders where id = $1', [id]))
  return rows[0]
}

const setPaid = (orderId: number) =>
  asUser(SEED.admin, (db) => db.query('select public.admin_set_paid($1, true)', [orderId]))

const deactivate = (userId: string) =>
  asAdminDb((db) => db.query('update public.profiles set active = false where id = $1', [userId]))

const myOrders = (userId: string) =>
  asUser(userId, async (db: Db) => (await db.query('select * from public.my_orders()')).rows)

describe('place_order', () => {
  it('creates a pending order with prices from the database and subtracts stock', async () => {
    const id = await placeOrder(SEED.meera, [{ product_id: pickle, quantity: 2 }])
    expect(id).toBeGreaterThan(0)
    expect(await stock(pickle)).toBe(18)

    const order = await orderRow(id)
    expect(order).toMatchObject({ customer_id: SEED.meera, status: 'pending', total_paise: 36000 })

    const { rows: items } = await asAdminDb((db) =>
      db.query(
        'select product_id, product_name, unit_price_paise, quantity from public.order_items where order_id = $1',
        [id],
      ),
    )
    expect(items.map((r) => ({ ...r, product_id: Number(r.product_id) }))).toEqual([
      { product_id: pickle, product_name: 'Mango Pickle', unit_price_paise: 18000, quantity: 2 },
    ])

    const { rows: admin } = await asAdminDb((db) =>
      db.query('select paid, refunded from public.order_admin where order_id = $1', [id]),
    )
    expect(admin).toEqual([{ paid: false, refunded: false }])
  })

  it('keeps the price at order time when the product price changes later', async () => {
    const id = await placeOrder(SEED.meera, [{ product_id: pickle, quantity: 1 }])
    await asAdminDb((db) =>
      db.query(`update public.products set price_paise = 1, name = 'Renamed' where id = $1`, [pickle]),
    )
    const { rows } = await asAdminDb((db) =>
      db.query('select product_name, unit_price_paise from public.order_items where order_id = $1', [id]),
    )
    expect(rows).toEqual([{ product_name: 'Mango Pickle', unit_price_paise: 18000 }])
    expect(await orderRow(id)).toMatchObject({ total_paise: 18000 })
  })

  it('merges duplicate lines before checking stock', async () => {
    await expect(
      placeOrder(SEED.meera, [
        { product_id: chutney, quantity: 1 },
        { product_id: chutney, quantity: 1 },
      ]),
    ).rejects.toMatchObject(p0001(`insufficient_stock:${chutney}:1`))
    expect(await stock(chutney)).toBe(1)
  })

  it('stores merged duplicate lines as one item', async () => {
    const id = await placeOrder(SEED.meera, [
      { product_id: pickle, quantity: 2 },
      { product_id: pickle, quantity: 3 },
    ])
    expect(await stock(pickle)).toBe(15)
    const { rows } = await asAdminDb((db) =>
      db.query('select quantity from public.order_items where order_id = $1', [id]),
    )
    expect(rows).toEqual([{ quantity: 5 }])
    expect(await orderRow(id)).toMatchObject({ total_paise: 90000 })
  })

  it('refuses the whole order when a later line is short', async () => {
    await expect(
      placeOrder(SEED.meera, [
        { product_id: pickle, quantity: 3 },
        { product_id: chutney, quantity: 2 },
      ]),
    ).rejects.toMatchObject(p0001(`insufficient_stock:${chutney}:1`))
    expect(await stock(pickle)).toBe(20)
    expect(await stock(chutney)).toBe(1)
    const { rows } = await asAdminDb((db) => db.query('select count(*)::int as n from public.orders'))
    expect(rows[0].n).toBe(0)
  })

  it('places a multi-line order and totals it', async () => {
    const id = await placeOrder(SEED.meera, [
      { product_id: chutney, quantity: 1 },
      { product_id: pickle, quantity: 2 },
    ])
    expect(await stock(pickle)).toBe(18)
    expect(await stock(chutney)).toBe(0)
    expect(await orderRow(id)).toMatchObject({ total_paise: 2 * 18000 + 9050 })
  })

  it('refuses hidden and missing products', async () => {
    await expect(placeOrder(SEED.meera, [{ product_id: hidden, quantity: 1 }])).rejects.toMatchObject(
      p0001(`product_unavailable:${hidden}`),
    )
    expect(await stock(hidden)).toBe(10)
    await expect(placeOrder(SEED.meera, [{ product_id: 999, quantity: 1 }])).rejects.toMatchObject(
      p0001('product_unavailable:999'),
    )
  })

  it.each([0, -1, 1.5, '2', null])('refuses quantity %j', async (quantity) => {
    await expect(
      placeOrder(SEED.meera, [{ product_id: pickle, quantity }]),
    ).rejects.toMatchObject(p0001('invalid_quantity'))
    expect(await stock(pickle)).toBe(20)
  })

  it('refuses a missing quantity', async () => {
    await expect(placeOrder(SEED.meera, [{ product_id: pickle }])).rejects.toMatchObject(
      p0001('invalid_quantity'),
    )
  })

  it('refuses an empty order', async () => {
    await expect(placeOrder(SEED.meera, [])).rejects.toMatchObject(p0001('empty_order'))
    await expect(placeOrder(SEED.meera, {})).rejects.toMatchObject(p0001('empty_order'))
    await expect(placeOrder(SEED.meera, null)).rejects.toMatchObject(p0001('empty_order'))
  })

  it('refuses malformed lines', async () => {
    await expect(placeOrder(SEED.meera, [1])).rejects.toMatchObject(p0001('invalid_quantity'))
    await expect(
      placeOrder(SEED.meera, [{ product_id: String(pickle), quantity: 1 }]),
    ).rejects.toMatchObject(p0001(`product_unavailable:${pickle}`))
    await expect(placeOrder(SEED.meera, [{ quantity: 1 }])).rejects.toMatchObject(
      p0001('product_unavailable:'),
    )
    await expect(
      placeOrder(SEED.meera, [{ product_id: pickle, quantity: 2147483648 }]),
    ).rejects.toMatchObject(p0001('invalid_quantity'))
    expect(await stock(pickle)).toBe(20)
  })

  it('refuses an order whose total does not fit in an int with order_too_large', async () => {
    await asAdminDb((db) =>
      db.query('update public.products set stock = 2147483647 where id = $1', [pickle]),
    )
    // 200000 x 18000 paise = 3.6e9 > 2147483647.
    await expect(
      placeOrder(SEED.meera, [{ product_id: pickle, quantity: 200000 }]),
    ).rejects.toMatchObject(p0001('order_too_large'))
    expect(await stock(pickle)).toBe(2147483647)
    // Exactly at the limit is fine: 1 x 2147483647.
    await asAdminDb((db) =>
      db.query('update public.products set price_paise = 2147483647 where id = $1', [pickle]),
    )
    const id = await placeOrder(SEED.meera, [{ product_id: pickle, quantity: 1 }])
    expect(await orderRow(id)).toMatchObject({ total_paise: 2147483647 })
  })

  it('refuses order_too_large across several lines whose products overflow bigint', async () => {
    await asAdminDb((db) =>
      db.query(
        'update public.products set stock = 2147483647, price_paise = 2147483647, shown = true where id = any($1)',
        [[pickle, chutney, hidden]],
      ),
    )
    // Each line is about 4.6e18; three of them exceed bigint as well as int.
    await expect(
      placeOrder(SEED.meera, [
        { product_id: pickle, quantity: 2147483647 },
        { product_id: chutney, quantity: 2147483647 },
        { product_id: hidden, quantity: 2147483647 },
      ]),
    ).rejects.toMatchObject(p0001('order_too_large'))
  })

  it('ignores a client-sent price', async () => {
    const id = await placeOrder(SEED.meera, [{ product_id: pickle, quantity: 1, price: 1, price_paise: 1 }])
    expect(await orderRow(id)).toMatchObject({ total_paise: 18000 })
  })

  it('refuses a deactivated resident', async () => {
    await deactivate(SEED.meera)
    await expect(placeOrder(SEED.meera, [{ product_id: pickle, quantity: 1 }])).rejects.toMatchObject(
      p0001('account_inactive'),
    )
    expect(await stock(pickle)).toBe(20)
  })

  it('is not callable by anon', async () => {
    await expect(
      asAnon((db) => db.query(`select public.place_order('[{"product_id":1,"quantity":1}]')`)),
    ).rejects.toMatchObject({ code: '42501' })
  })
})

describe('cancel_my_order', () => {
  let orderId: number
  beforeEach(async () => {
    orderId = await placeOrder(SEED.meera, [
      { product_id: pickle, quantity: 2 },
      { product_id: chutney, quantity: 1 },
    ])
  })

  it('cancels an own pending unpaid order and restores stock exactly once', async () => {
    await cancel(SEED.meera, orderId)
    expect(await orderRow(orderId)).toMatchObject({ status: 'cancelled' })
    expect(await stock(pickle)).toBe(20)
    expect(await stock(chutney)).toBe(1)

    await expect(cancel(SEED.meera, orderId)).rejects.toMatchObject(p0001('not_cancellable'))
    expect(await stock(pickle)).toBe(20)
    expect(await stock(chutney)).toBe(1)
  })

  it('refuses a paid order and leaves it pending', async () => {
    await setPaid(orderId)
    await expect(cancel(SEED.meera, orderId)).rejects.toMatchObject(p0001('not_cancellable'))
    expect(await orderRow(orderId)).toMatchObject({ status: 'pending' })
    expect(await stock(pickle)).toBe(18)
  })

  it('refuses a completed order', async () => {
    await asAdminDb((db) =>
      db.query(`update public.orders set status = 'completed' where id = $1`, [orderId]),
    )
    await expect(cancel(SEED.meera, orderId)).rejects.toMatchObject(p0001('not_cancellable'))
  })

  it('refuses a deactivated resident', async () => {
    await deactivate(SEED.meera)
    await expect(cancel(SEED.meera, orderId)).rejects.toMatchObject(p0001('not_cancellable'))
    expect(await orderRow(orderId)).toMatchObject({ status: 'pending' })
  })

  it("refuses someone else's order and a missing one", async () => {
    await expect(cancel(SEED.arjun, orderId)).rejects.toMatchObject(p0001('not_cancellable'))
    await expect(cancel(SEED.meera, 999)).rejects.toMatchObject(p0001('not_cancellable'))
    expect(await orderRow(orderId)).toMatchObject({ status: 'pending' })
    expect(await stock(pickle)).toBe(18)
  })
})

describe('what residents can see and do', () => {
  let meeraOrder: number
  let arjunOrder: number
  beforeEach(async () => {
    meeraOrder = await placeOrder(SEED.meera, [{ product_id: pickle, quantity: 1 }])
    arjunOrder = await placeOrder(SEED.arjun, [{ product_id: pickle, quantity: 2 }])
  })

  it("arjun sees none of meera's orders, items or any order_admin row", async () => {
    await asUser(SEED.arjun, async (db) => {
      const orders = (await db.query('select id from public.orders')).rows.map((r) => Number(r.id))
      expect(orders).toEqual([arjunOrder])
      const items = (await db.query('select order_id from public.order_items')).rows.map((r) =>
        Number(r.order_id),
      )
      expect(items).toEqual([arjunOrder])
    })
    const { rows } = await asUser(SEED.arjun, (db) => db.query('select * from public.order_admin'))
    expect(rows).toEqual([])
  })

  it('my_orders returns only own orders, with items and no paid or refunded column', async () => {
    const rows = await myOrders(SEED.arjun)
    expect(rows).toHaveLength(1)
    expect(Object.keys(rows[0]).sort()).toEqual(
      ['can_cancel', 'created_at', 'id', 'items', 'status', 'total_paise'].sort(),
    )
    expect(rows[0]).toMatchObject({
      status: 'pending',
      total_paise: 36000,
      can_cancel: true,
      items: [{ product_name: 'Mango Pickle', unit_price_paise: 18000, quantity: 2 }],
    })
    expect(Number(rows[0].id)).toBe(arjunOrder)
  })

  it('my_orders has can_cancel false for a paid pending order, true for an unpaid one', async () => {
    const second = await placeOrder(SEED.meera, [{ product_id: chutney, quantity: 1 }])
    await setPaid(meeraOrder)
    const rows = await myOrders(SEED.meera)
    const byId = new Map(rows.map((r) => [Number(r.id), r]))
    expect(byId.get(meeraOrder)).toMatchObject({ status: 'pending', can_cancel: false })
    expect(byId.get(second)).toMatchObject({ status: 'pending', can_cancel: true })
  })

  it('my_orders has can_cancel false for cancelled orders', async () => {
    await cancel(SEED.meera, meeraOrder)
    const [row] = await myOrders(SEED.meera)
    expect(row).toMatchObject({ status: 'cancelled', can_cancel: false })
  })

  it('my_orders returns nothing for anon', async () => {
    await expect(
      asAnon((db) => db.query('select * from public.my_orders()')),
    ).rejects.toMatchObject({ code: '42501' })
  })

  it('residents cannot insert, update or delete orders, items or order_admin', async () => {
    for (const sql of [
      `insert into public.orders (customer_id, total_paise) values ('${SEED.meera}', 1)`,
      `update public.orders set status = 'cancelled'`,
      'delete from public.orders',
      `insert into public.order_items (order_id, product_id, product_name, unit_price_paise, quantity)
       values (${meeraOrder}, 1, 'x', 1, 1)`,
      'update public.order_items set quantity = 100',
      'delete from public.order_items',
      `insert into public.order_admin (order_id) values (${meeraOrder})`,
      'update public.order_admin set paid = false',
      'delete from public.order_admin',
    ]) {
      await expect(asUser(SEED.meera, (db) => db.query(sql)), sql).rejects.toMatchObject({
        code: '42501',
      })
    }
    await setPaid(meeraOrder)
    const { rows } = await asAdminDb((db) =>
      db.query('select paid from public.order_admin where order_id = $1', [meeraOrder]),
    )
    expect(rows).toEqual([{ paid: true }])
    expect(await orderRow(meeraOrder)).toMatchObject({ status: 'pending' })
  })

  it('anon cannot read orders, items or order_admin', async () => {
    for (const sql of [
      'select * from public.orders',
      'select * from public.order_items',
      'select * from public.order_admin',
    ]) {
      await expect(asAnon((db) => db.query(sql)), sql).rejects.toMatchObject({ code: '42501' })
    }
  })

  it('a deactivated admin cannot read order_admin rows', async () => {
    await deactivate(SEED.admin)
    const { rows } = await asUser(SEED.admin, (db) => db.query('select * from public.order_admin'))
    expect(rows).toEqual([])
  })
})

describe('admin', () => {
  it('sees all orders, items and order_admin rows', async () => {
    const a = await placeOrder(SEED.meera, [{ product_id: pickle, quantity: 1 }])
    const b = await placeOrder(SEED.arjun, [{ product_id: chutney, quantity: 1 }])
    await asUser(SEED.admin, async (db) => {
      const ids = (q: string) => db.query(q).then((r) => r.rows.map((x) => Number(x.id)))
      expect(await ids('select id from public.orders order by id')).toEqual([a, b])
      expect(await ids('select order_id as id from public.order_items order by order_id')).toEqual([a, b])
      expect(await ids('select order_id as id from public.order_admin order by order_id')).toEqual([a, b])
    })
  })

  it('cannot write order_admin directly, only through admin_set_paid / admin_set_refunded', async () => {
    const a = await placeOrder(SEED.meera, [{ product_id: pickle, quantity: 1 }])
    for (const sql of [
      `update public.order_admin set paid = true where order_id = ${a}`,
      `update public.order_admin set refunded = true where order_id = ${a}`,
      `delete from public.order_admin where order_id = ${a}`,
      `insert into public.order_admin (order_id) values (${a})`,
    ]) {
      await expect(asUser(SEED.admin, (db) => db.query(sql)), sql).rejects.toMatchObject({
        code: '42501',
      })
    }
    const { rows } = await asAdminDb((db) =>
      db.query('select paid, refunded from public.order_admin where order_id = $1', [a]),
    )
    expect(rows).toEqual([{ paid: false, refunded: false }])
  })

  it('cannot delete a product that has been ordered', async () => {
    await placeOrder(SEED.meera, [{ product_id: pickle, quantity: 1 }])
    await expect(
      asUser(SEED.admin, (db) => db.query('delete from public.products where id = $1', [pickle])),
    ).rejects.toMatchObject({ code: '23503' })
    expect(await stock(pickle)).toBe(19)
  })
})
