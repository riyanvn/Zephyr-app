import { beforeEach, describe, expect, it } from 'vitest'
import { asAdminDb, asUser, resetDb, SEED, SEED_GROUPS, SEED_PRODUCTS } from './helpers'

const { mango, lime } = SEED_PRODUCTS
const { north } = SEED_GROUPS

const p0001 = (message: string) => ({ code: 'P0001', message })

const call = (fn: string, args: unknown[], userId: string = SEED.admin) =>
  asUser(userId, (db) =>
    db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')})`, args),
  )

/** Meera's order: 2 mango and 1 lime. Leaves mango 18, lime 0. */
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

type Row = { id: number; status: string; confirmed_at: string | null; total_paise: number; can_cancel?: boolean }

const adminOrders = async () =>
  (await asUser(SEED.admin, (db) => db.query('select public.admin_orders(null, null) as o'))).rows[0].o as Row[]
const myOrders = async () =>
  (await asUser(SEED.meera, (db) => db.query('select public.my_orders() as o'))).rows[0].o as Row[]

const stocks = async () => {
  const { rows } = await asAdminDb((db) =>
    db.query('select stock from public.products where id = any($1) order by id', [[mango, lime]]),
  )
  return rows.map((r) => r.stock)
}

const count = async (table: string) =>
  Number((await asAdminDb((db) => db.query(`select count(*) from public.${table}`))).rows[0].count)

let id: number
beforeEach(async () => {
  await resetDb()
  id = await placeOrder()
})

describe('admin_confirm_order', () => {
  it('a new order is unconfirmed; confirming shows on both screens and changes nothing else', async () => {
    expect((await myOrders())[0].confirmed_at).toBeNull()
    const [before] = await adminOrders()
    expect(before.confirmed_at).toBeNull()

    await call('admin_confirm_order', [id])

    const [after] = await adminOrders()
    expect(after.confirmed_at).not.toBeNull()
    expect({ ...after, confirmed_at: null }).toEqual(before)
    const [mine] = await myOrders()
    expect(mine.confirmed_at).toBe(after.confirmed_at)
    expect(mine.can_cancel).toBe(true)
    expect(await stocks()).toEqual([18, 0])
  })

  it('confirming twice keeps the first time', async () => {
    await call('admin_confirm_order', [id])
    const first = (await adminOrders())[0].confirmed_at
    await call('admin_confirm_order', [id])
    expect((await adminOrders())[0].confirmed_at).toBe(first)
  })

  it('a confirmed order can still be edited and cancelled', async () => {
    await call('admin_confirm_order', [id])
    const { rows } = await asAdminDb((db) =>
      db.query('select id::int from public.order_items where order_id = $1 and product_id = $2', [id, mango]),
    )
    await call('admin_set_order_item_quantity', [rows[0].id, 1, null])
    await call('cancel_my_order', [id], SEED.meera)
    const [o] = await adminOrders()
    expect(o.status).toBe('cancelled')
    expect(o.confirmed_at).not.toBeNull()
  })

  it('refuses a cancelled order, an unknown order, and a customer', async () => {
    await expect(call('admin_confirm_order', [id], SEED.meera)).rejects.toMatchObject(p0001('not_admin'))
    await expect(call('admin_confirm_order', [999999])).rejects.toMatchObject(p0001('order_not_found'))
    await call('admin_set_status', [id, 'cancelled', null])
    await expect(call('admin_confirm_order', [id])).rejects.toMatchObject(p0001('invalid_status'))
  })
})

describe('admin_delete_order', () => {
  it('removes a pending order with its lines and history, and gives its stock back', async () => {
    await call('admin_delete_order', [id])
    expect(await adminOrders()).toEqual([])
    expect(await myOrders()).toEqual([])
    for (const t of ['order_items', 'order_admin', 'order_events']) expect(await count(t)).toBe(0)
    expect(await stocks()).toEqual([20, 1])
  })

  it('keeps stock as it is for a fulfilled order', async () => {
    await call('admin_set_status', [id, 'fulfilled', null])
    await call('admin_delete_order', [id])
    expect(await stocks()).toEqual([18, 0])
  })

  it('does not give the stock of a cancelled order back a second time', async () => {
    await call('admin_set_status', [id, 'cancelled', null])
    await call('admin_delete_order', [id])
    expect(await stocks()).toEqual([20, 1])
  })

  it('keeps a private copy of what was deleted', async () => {
    await call('admin_set_paid', [id, true, null])
    await call('admin_delete_order', [id])
    const { rows } = await asAdminDb((db) => db.query('select * from public.deleted_orders'))
    expect(rows).toHaveLength(1)
    expect(Number(rows[0].order_id)).toBe(id)
    expect(rows[0].deleted_by).toBe(SEED.admin)
    expect(rows[0].snapshot.order.total_paise).toBeGreaterThan(0)
    expect(rows[0].snapshot.items).toHaveLength(2)
    expect(rows[0].snapshot.payment.paid).toBe(true)
    expect(rows[0].snapshot.events.length).toBeGreaterThan(0)
    for (const user of [SEED.admin, SEED.meera]) {
      await expect(asUser(user, (db) => db.query('select * from public.deleted_orders'))).rejects.toMatchObject({
        code: '42501',
      })
    }
  })

  it('refuses a customer and an unknown order, and deletes nothing', async () => {
    await expect(call('admin_delete_order', [id], SEED.meera)).rejects.toMatchObject(p0001('not_admin'))
    await expect(call('admin_delete_order', [999999])).rejects.toMatchObject(p0001('order_not_found'))
    expect(await count('orders')).toBe(1)
  })
})
