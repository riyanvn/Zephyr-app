import { beforeEach, describe, expect, it } from 'vitest'
import { asAdminDb, asAnon, asUser, resetDb, SEED, SEED_GROUPS, SEED_PRODUCTS, signUpUser, type Db } from './helpers'

const { mango, lime, archived } = SEED_PRODUCTS
const { north, south } = SEED_GROUPS

beforeEach(async () => {
  await resetDb()
})

type Line = Record<string, unknown>

async function placeOrder(userId: string, groupId: number | null, items: Line[] | unknown): Promise<number> {
  return asUser(userId, async (db) => {
    const { rows } = await db.query<{ id: string }>('select public.place_order($1, $2::jsonb) as id', [
      groupId,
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
  return rows[0] ? { ...rows[0], id: Number(rows[0].id), group_id: Number(rows[0].group_id) } : undefined
}

const setPaid = (orderId: number) =>
  asUser(SEED.admin, (db) => db.query('select public.admin_set_paid($1, true)', [orderId]))

const deactivate = (userId: string) =>
  asAdminDb((db) => db.query('update public.profiles set active = false where id = $1', [userId]))

const myGroups = (userId: string) =>
  asUser(userId, async (db: Db) => (await db.query<{ g: unknown[] }>('select public.my_groups() as g')).rows[0].g)

const groupCatalogue = (userId: string, groupId: number | null) =>
  asUser(
    userId,
    async (db: Db) =>
      (await db.query<{ c: unknown[] }>('select public.group_catalogue($1) as c', [groupId])).rows[0].c,
  )

const myOrders = (userId: string) =>
  asUser(userId, async (db: Db) => (await db.query<{ o: Record<string, unknown>[] }>('select public.my_orders() as o')).rows[0].o)

describe('my_groups and group_catalogue', () => {
  it('my_groups returns only caller groups ordered by name as one jsonb value', async () => {
    expect(await myGroups(SEED.meera)).toEqual([
      { id: north, name: 'North' },
      { id: south, name: 'South' },
    ])
    expect(await myGroups(SEED.arjun)).toEqual([{ id: south, name: 'South' }])
    expect(await myGroups(SEED.admin)).toEqual([])

    const zaraId = await signUpUser('9876543210@residents.invalid', 'pass-123', {
      phone: '9876543210',
      full_name: 'Zara K',
    })
    expect(await myGroups(zaraId)).toEqual([])

    await expect(asAnon((db) => db.query('select public.my_groups()'))).rejects.toMatchObject({
      code: '42501',
    })

    const { rows } = await asAdminDb((db) =>
      db.query(
        `select p.proretset, format_type(p.prorettype, null) as rettype
           from pg_proc p where p.oid = 'public.my_groups()'::regprocedure`,
      ),
    )
    expect(rows[0]).toEqual({ proretset: false, rettype: 'jsonb' })
  })

  it('group_catalogue returns active, available listings with that group price and shared stock, ordered by name', async () => {
    expect(await groupCatalogue(SEED.meera, north)).toEqual([
      { product_id: lime, name: 'Lime pickle', description: 'Tart, 250 g', photo_path: null, price_paise: 8000, stock: 1, unit: 'numbers', increment: 1 },
      { product_id: mango, name: 'Mango pickle', description: 'Homemade, 500 g jar', photo_path: null, price_paise: 12000, stock: 20, unit: 'numbers', increment: 1 },
    ])
    expect(await groupCatalogue(SEED.meera, south)).toEqual([
      { product_id: mango, name: 'Mango pickle', description: 'Homemade, 500 g jar', photo_path: null, price_paise: 13000, stock: 20, unit: 'numbers', increment: 1 },
    ])
    expect(await groupCatalogue(SEED.arjun, south)).toEqual([
      { product_id: mango, name: 'Mango pickle', description: 'Homemade, 500 g jar', photo_path: null, price_paise: 13000, stock: 20, unit: 'numbers', increment: 1 },
    ])
  })

  it('group_catalogue hides listings with available=false and products with active=false even when listed', async () => {
    await asAdminDb(async (db) => {
      await db.query(
        'insert into public.group_products (group_id, product_id, price_paise, available) values ($1, $2, 5000, true)',
        [north, archived],
      )
      await db.query(
        'update public.group_products set available = false where group_id = $1 and product_id = $2',
        [north, lime],
      )
    })
    expect(await groupCatalogue(SEED.meera, north)).toEqual([
      { product_id: mango, name: 'Mango pickle', description: 'Homemade, 500 g jar', photo_path: null, price_paise: 12000, stock: 20, unit: 'numbers', increment: 1 },
    ])
  })

  it('group_catalogue raises not_in_group for non-members (including admin) and missing groups, and rejects anon', async () => {
    await expect(groupCatalogue(SEED.arjun, north)).rejects.toMatchObject(p0001('not_in_group'))
    await expect(groupCatalogue(SEED.admin, north)).rejects.toMatchObject(p0001('not_in_group'))
    await expect(groupCatalogue(SEED.meera, 999)).rejects.toMatchObject(p0001('not_in_group'))
    await expect(groupCatalogue(SEED.meera, null)).rejects.toMatchObject(p0001('not_in_group'))
    await expect(asAnon((db) => db.query('select public.group_catalogue(1)'))).rejects.toMatchObject({
      code: '42501',
    })

    const { rows } = await asAdminDb((db) =>
      db.query(
        `select p.proretset, format_type(p.prorettype, null) as rettype
           from pg_proc p where p.oid = 'public.group_catalogue(bigint)'::regprocedure`,
      ),
    )
    expect(rows[0]).toEqual({ proretset: false, rettype: 'jsonb' })
  })
})

describe('place_order', () => {
  it('charges the ordering group price, records group_id, and subtracts shared stock', async () => {
    const northId = await placeOrder(SEED.meera, north, [{ product_id: mango, quantity: 2 }])
    expect(await stock(mango)).toBe(18)
    expect(await orderRow(northId)).toMatchObject({
      customer_id: SEED.meera,
      group_id: north,
      status: 'pending',
      total_paise: 24000,
    })

    const southId = await placeOrder(SEED.meera, south, [{ product_id: mango, quantity: 1 }])
    expect(await stock(mango)).toBe(17)
    expect(await orderRow(southId)).toMatchObject({
      customer_id: SEED.meera,
      group_id: south,
      status: 'pending',
      total_paise: 13000,
    })

    const { rows: items } = await asAdminDb((db) =>
      db.query(
        'select product_id, product_name, unit_price_paise, quantity from public.order_items where order_id = $1',
        [southId],
      ),
    )
    expect(items.map((r) => ({ ...r, product_id: Number(r.product_id) }))).toEqual([
      { product_id: mango, product_name: 'Mango pickle', unit_price_paise: 13000, quantity: 1 },
    ])

    const { rows: admin } = await asAdminDb((db) =>
      db.query('select paid, refunded from public.order_admin where order_id = $1', [southId]),
    )
    expect(admin).toEqual([{ paid: false, refunded: false }])
  })

  it('keeps the price and name at order time even if group price, product name or listing changes later', async () => {
    const id = await placeOrder(SEED.meera, north, [{ product_id: mango, quantity: 1 }])
    await asAdminDb(async (db) => {
      await db.query('update public.group_products set price_paise = 1 where group_id = $1 and product_id = $2', [
        north,
        mango,
      ])
      await db.query(`update public.products set name = 'Renamed' where id = $1`, [mango])
      await db.query('delete from public.group_products where group_id = $1 and product_id = $2', [
        north,
        mango,
      ])
    })
    const { rows } = await asAdminDb((db) =>
      db.query('select product_name, unit_price_paise from public.order_items where order_id = $1', [id]),
    )
    expect(rows).toEqual([{ product_name: 'Mango pickle', unit_price_paise: 12000 }])
    expect(await orderRow(id)).toMatchObject({ total_paise: 12000 })
  })

  it('refuses not_in_group when ordering for a group the caller does not belong to', async () => {
    await expect(
      placeOrder(SEED.arjun, north, [{ product_id: mango, quantity: 1 }]),
    ).rejects.toMatchObject(p0001('not_in_group'))
    await expect(
      placeOrder(SEED.admin, north, [{ product_id: mango, quantity: 1 }]),
    ).rejects.toMatchObject(p0001('not_in_group'))
    await expect(
      placeOrder(SEED.meera, 999, [{ product_id: mango, quantity: 1 }]),
    ).rejects.toMatchObject(p0001('not_in_group'))
    await expect(
      placeOrder(SEED.meera, null, [{ product_id: mango, quantity: 1 }]),
    ).rejects.toMatchObject(p0001('not_in_group'))
    expect(await stock(mango)).toBe(20)
  })

  it('refuses products unlisted in that group, unavailable listings, archived products, and missing products', async () => {
    // Lime is listed in North, NOT in South.
    await expect(
      placeOrder(SEED.arjun, south, [{ product_id: lime, quantity: 1 }]),
    ).rejects.toMatchObject(p0001(`product_unavailable:${lime}`))
    await expect(
      placeOrder(SEED.meera, south, [{ product_id: lime, quantity: 1 }]),
    ).rejects.toMatchObject(p0001(`product_unavailable:${lime}`))

    // Archived jam, even if listed+available in North, is refused.
    await asAdminDb((db) =>
      db.query(
        'insert into public.group_products (group_id, product_id, price_paise, available) values ($1, $2, 5000, true)',
        [north, archived],
      ),
    )
    await expect(
      placeOrder(SEED.meera, north, [{ product_id: archived, quantity: 1 }]),
    ).rejects.toMatchObject(p0001(`product_unavailable:${archived}`))

    // Listing available=false is refused.
    await asAdminDb((db) =>
      db.query('update public.group_products set available = false where group_id = $1 and product_id = $2', [
        north,
        lime,
      ]),
    )
    await expect(
      placeOrder(SEED.meera, north, [{ product_id: lime, quantity: 1 }]),
    ).rejects.toMatchObject(p0001(`product_unavailable:${lime}`))

    await expect(
      placeOrder(SEED.meera, north, [{ product_id: 999, quantity: 1 }]),
    ).rejects.toMatchObject(p0001('product_unavailable:999'))
    expect(await stock(lime)).toBe(1)
    expect(await stock(archived)).toBe(10)
  })

  it('merges duplicate lines before checking stock', async () => {
    await expect(
      placeOrder(SEED.meera, north, [
        { product_id: lime, quantity: 1 },
        { product_id: lime, quantity: 1 },
      ]),
    ).rejects.toMatchObject(p0001(`insufficient_stock:${lime}:1`))
    expect(await stock(lime)).toBe(1)
  })

  it('stores merged duplicate lines as one item', async () => {
    const id = await placeOrder(SEED.meera, north, [
      { product_id: mango, quantity: 2 },
      { product_id: mango, quantity: 3 },
    ])
    expect(await stock(mango)).toBe(15)
    const { rows } = await asAdminDb((db) =>
      db.query('select quantity from public.order_items where order_id = $1', [id]),
    )
    expect(rows).toEqual([{ quantity: 5 }])
    expect(await orderRow(id)).toMatchObject({ total_paise: 60000 })
  })

  it('refuses the whole order when a later line is short', async () => {
    await expect(
      placeOrder(SEED.meera, north, [
        { product_id: mango, quantity: 3 },
        { product_id: lime, quantity: 2 },
      ]),
    ).rejects.toMatchObject(p0001(`insufficient_stock:${lime}:1`))
    expect(await stock(mango)).toBe(20)
    expect(await stock(lime)).toBe(1)
    const { rows } = await asAdminDb((db) => db.query('select count(*)::int as n from public.orders'))
    expect(rows[0].n).toBe(0)
  })

  it('places a multi-line order and totals it', async () => {
    const id = await placeOrder(SEED.meera, north, [
      { product_id: lime, quantity: 1 },
      { product_id: mango, quantity: 2 },
    ])
    expect(await stock(mango)).toBe(18)
    expect(await stock(lime)).toBe(0)
    expect(await orderRow(id)).toMatchObject({ total_paise: 2 * 12000 + 8000 })
  })

  it.each([0, -1, 1.5, '2', null])('refuses quantity %j', async (quantity) => {
    await expect(
      placeOrder(SEED.meera, north, [{ product_id: mango, quantity }]),
    ).rejects.toMatchObject(p0001('invalid_quantity'))
    expect(await stock(mango)).toBe(20)
  })

  it('refuses an empty order or malformed lines', async () => {
    await expect(placeOrder(SEED.meera, north, [])).rejects.toMatchObject(p0001('empty_order'))
    await expect(placeOrder(SEED.meera, north, {})).rejects.toMatchObject(p0001('empty_order'))
    await expect(placeOrder(SEED.meera, north, null)).rejects.toMatchObject(p0001('empty_order'))
    await expect(placeOrder(SEED.meera, north, [1])).rejects.toMatchObject(p0001('invalid_quantity'))
    await expect(
      placeOrder(SEED.meera, north, [{ product_id: String(mango), quantity: 1 }]),
    ).rejects.toMatchObject(p0001(`product_unavailable:${mango}`))
    await expect(placeOrder(SEED.meera, north, [{ quantity: 1 }])).rejects.toMatchObject(
      p0001('product_unavailable:'),
    )
    await expect(
      placeOrder(SEED.meera, north, [{ product_id: mango, quantity: 2147483648 }]),
    ).rejects.toMatchObject(p0001('invalid_quantity'))
    expect(await stock(mango)).toBe(20)
  })

  it('refuses order_too_large when total exceeds int', async () => {
    await asAdminDb(async (db) => {
      await db.query('update public.products set stock = 999999999 where id = $1', [mango])
      await db.query(
        'update public.group_products set price_paise = 2147483647 where group_id = $1 and product_id = $2',
        [north, mango],
      )
    })
    await expect(
      placeOrder(SEED.meera, north, [{ product_id: mango, quantity: 2 }]),
    ).rejects.toMatchObject(p0001('order_too_large'))
    expect(await stock(mango)).toBe(999999999)

    const id = await placeOrder(SEED.meera, north, [{ product_id: mango, quantity: 1 }])
    expect(await orderRow(id)).toMatchObject({ total_paise: 2147483647 })
  })

  it('ignores a client-sent price', async () => {
    const id = await placeOrder(SEED.meera, south, [{ product_id: mango, quantity: 1, price: 1, price_paise: 1 }])
    expect(await orderRow(id)).toMatchObject({ total_paise: 13000 })
  })

  it('refuses a deactivated resident', async () => {
    await deactivate(SEED.meera)
    await expect(placeOrder(SEED.meera, north, [{ product_id: mango, quantity: 1 }])).rejects.toMatchObject(
      p0001('account_inactive'),
    )
    expect(await stock(mango)).toBe(20)
  })

  it('is not callable by anon', async () => {
    await expect(
      asAnon((db) => db.query(`select public.place_order(1, '[{"product_id":1,"quantity":1}]')`)),
    ).rejects.toMatchObject({ code: '42501' })
  })
})

describe('cancel_my_order', () => {
  let orderId: number
  beforeEach(async () => {
    orderId = await placeOrder(SEED.meera, north, [
      { product_id: mango, quantity: 2 },
      { product_id: lime, quantity: 1 },
    ])
  })

  it('cancels an own pending unpaid order and restores stock exactly once', async () => {
    await cancel(SEED.meera, orderId)
    expect(await orderRow(orderId)).toMatchObject({ status: 'cancelled' })
    expect(await stock(mango)).toBe(20)
    expect(await stock(lime)).toBe(1)

    await expect(cancel(SEED.meera, orderId)).rejects.toMatchObject(p0001('not_cancellable'))
    expect(await stock(mango)).toBe(20)
    expect(await stock(lime)).toBe(1)
  })

  it('allows cancelling a PAID pending order and restores stock', async () => {
    await setPaid(orderId)
    await cancel(SEED.meera, orderId)
    expect(await orderRow(orderId)).toMatchObject({ status: 'cancelled' })
    expect(await stock(mango)).toBe(20)
    expect(await stock(lime)).toBe(1)
  })

  it('allows a member removed from the group to cancel their own pending order, but not place a new one', async () => {
    await asUser(SEED.admin, (db) =>
      db.query('select public.admin_remove_member($1, $2)', [north, SEED.meera]),
    )
    await expect(
      placeOrder(SEED.meera, north, [{ product_id: mango, quantity: 1 }]),
    ).rejects.toMatchObject(p0001('not_in_group'))

    await cancel(SEED.meera, orderId)
    expect(await orderRow(orderId)).toMatchObject({ status: 'cancelled' })
    expect(await stock(mango)).toBe(20)
    expect(await stock(lime)).toBe(1)
  })

  it('refuses a fulfilled order', async () => {
    await asUser(SEED.admin, (db) =>
      db.query(`select public.admin_set_status($1, 'fulfilled')`, [orderId]),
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
    expect(await stock(mango)).toBe(18)
  })
})

describe('what residents can see and do', () => {
  let meeraOrder: number
  let arjunOrder: number
  beforeEach(async () => {
    meeraOrder = await placeOrder(SEED.meera, north, [{ product_id: mango, quantity: 1 }])
    arjunOrder = await placeOrder(SEED.arjun, south, [{ product_id: mango, quantity: 2 }])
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

  it('my_orders returns one jsonb array of own orders with group_name and no paid/refunded', async () => {
    const { rows: meta } = await asAdminDb((db) =>
      db.query(
        `select p.proretset, format_type(p.prorettype, null) as rettype
           from pg_proc p where p.oid = 'public.my_orders()'::regprocedure`,
      ),
    )
    expect(meta[0]).toEqual({ proretset: false, rettype: 'jsonb' })

    const rows = await myOrders(SEED.arjun)
    expect(rows).toHaveLength(1)
    expect(Object.keys(rows[0]).sort()).toEqual(
      ['can_cancel', 'confirmed_at', 'created_at', 'group_name', 'id', 'items', 'status', 'total_paise'].sort(),
    )
    expect(rows[0]).toMatchObject({
      id: arjunOrder,
      group_name: 'South',
      status: 'pending',
      total_paise: 26000,
      can_cancel: true,
      items: [{ product_name: 'Mango pickle', unit_price_paise: 13000, quantity: 2 }],
    })
  })

  it('my_orders has can_cancel true even for a paid pending order, false when cancelled or fulfilled or inactive', async () => {
    const second = await placeOrder(SEED.meera, south, [{ product_id: mango, quantity: 1 }])
    await setPaid(meeraOrder)
    await asUser(SEED.admin, (db) =>
      db.query(`select public.admin_set_status($1, 'fulfilled')`, [second]),
    )
    const rows = await myOrders(SEED.meera)
    const byId = new Map(rows.map((r) => [Number(r.id), r]))
    expect(byId.get(meeraOrder)).toMatchObject({ group_name: 'North', status: 'pending', can_cancel: true })
    expect(byId.get(second)).toMatchObject({ group_name: 'South', status: 'fulfilled', can_cancel: false })

    await cancel(SEED.meera, meeraOrder)
    const afterCancel = await myOrders(SEED.meera)
    expect(afterCancel.find((r) => Number(r.id) === meeraOrder)).toMatchObject({
      status: 'cancelled',
      can_cancel: false,
    })
  })

  it('my_orders returns nothing for anon', async () => {
    await expect(asAnon((db) => db.query('select public.my_orders()'))).rejects.toMatchObject({
      code: '42501',
    })
  })

  it('residents cannot insert, update or delete orders, items or order_admin', async () => {
    for (const sql of [
      `insert into public.orders (customer_id, group_id, total_paise) values ('${SEED.meera}', ${north}, 1)`,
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
    const a = await placeOrder(SEED.meera, north, [{ product_id: mango, quantity: 1 }])
    const b = await placeOrder(SEED.arjun, south, [{ product_id: mango, quantity: 1 }])
    await asUser(SEED.admin, async (db) => {
      const ids = (q: string) => db.query(q).then((r) => r.rows.map((x) => Number(x.id)))
      expect(await ids('select id from public.orders order by id')).toEqual([a, b])
      expect(await ids('select order_id as id from public.order_items order by order_id')).toEqual([a, b])
      expect(await ids('select order_id as id from public.order_admin order by order_id')).toEqual([a, b])
    })
  })

  it('cannot write order_admin directly, only through admin_set_paid / admin_set_refunded', async () => {
    const a = await placeOrder(SEED.meera, north, [{ product_id: mango, quantity: 1 }])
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
    await placeOrder(SEED.meera, north, [{ product_id: mango, quantity: 1 }])
    await expect(
      asUser(SEED.admin, (db) => db.query('delete from public.products where id = $1', [mango])),
    ).rejects.toMatchObject({ code: '23503' })
    expect(await stock(mango)).toBe(19)
  })
})

describe('units and decimal quantities', () => {
  // Mango sold by the kg in steps of 0.25: North ₹120.50 per kg.
  async function byTheKg(stockKg = 2) {
    await asAdminDb(async (db) => {
      await db.query("update public.products set unit = 'kg', increment = 0.25, stock = $2 where id = $1", [mango, stockKg])
      await db.query('update public.group_products set price_paise = 12050 where group_id = $1 and product_id = $2', [north, mango])
    })
  }
  const items = async (orderId: number) =>
    (await asAdminDb((db) => db.query('select unit, quantity from public.order_items where order_id = $1', [orderId]))).rows

  it('group_catalogue returns the unit and increment with the stock', async () => {
    await byTheKg(2.5)
    const rows = await groupCatalogue(SEED.meera, north)
    expect(rows).toContainEqual(
      expect.objectContaining({ product_id: mango, unit: 'kg', increment: 0.25, stock: 2.5 }),
    )
  })

  it('sells fractions in steps of the increment, with exact stock and a rounded total', async () => {
    await byTheKg(2)
    const id = await placeOrder(SEED.meera, north, [{ product_id: mango, quantity: 0.25 }])
    expect(await stock(mango)).toBe(1.75)
    // 0.25 * 12050 = 3012.5, rounded half up.
    expect(await orderRow(id)).toMatchObject({ total_paise: 3013 })
    expect(await items(id)).toEqual([{ unit: 'kg', quantity: 0.25 }])
    expect((await myOrders(SEED.meera))[0].items).toEqual([
      { product_name: 'Mango pickle', unit: 'kg', unit_price_paise: 12050, quantity: 0.25 },
    ])

    await cancel(SEED.meera, id)
    expect(await stock(mango)).toBe(2)
  })

  it('merges lines before checking the step', async () => {
    await byTheKg(2)
    const id = await placeOrder(SEED.meera, north, [
      { product_id: mango, quantity: 0.1 },
      { product_id: mango, quantity: 0.4 },
    ])
    expect(await items(id)).toEqual([{ unit: 'kg', quantity: 0.5 }])
  })

  it.each([0.3, 0.2, 0.2501, 1000000000])('refuses %j kg when sold in steps of 0.25', async (quantity) => {
    await byTheKg(2)
    await expect(placeOrder(SEED.meera, north, [{ product_id: mango, quantity }])).rejects.toMatchObject(
      p0001('invalid_quantity'),
    )
    expect(await stock(mango)).toBe(2)
  })

  it('reports what is left without trailing zeros', async () => {
    await byTheKg(0.5)
    await expect(placeOrder(SEED.meera, north, [{ product_id: mango, quantity: 0.75 }])).rejects.toMatchObject(
      p0001(`insufficient_stock:${mango}:0.5`),
    )
  })
})
