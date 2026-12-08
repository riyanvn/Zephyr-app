import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { asAdminDb, asUser, resetDb, SEED, SEED_GROUPS, SEED_PRODUCTS } from './helpers'
import { closeSessions, race, session, waitUntilBlocked } from './race'

const { mango, lime } = SEED_PRODUCTS
const { north, south } = SEED_GROUPS

async function stock(id: number): Promise<number> {
  const { rows } = await asAdminDb((db) =>
    db.query<{ stock: number }>('select stock from public.products where id = $1', [id]),
  )
  return rows[0].stock
}

const placeSql = 'select public.place_order($1, $2::jsonb) as id'
const lines = (...l: [number, number][]) =>
  JSON.stringify(l.map(([product_id, quantity]) => ({ product_id, quantity })))

beforeEach(async () => {
  await resetDb()
})

afterEach(async () => {
  await closeSessions()
})

describe('concurrent orders across groups (shared stock)', () => {
  it('two buyers in different groups racing for the last unit: exactly one succeeds', async () => {
    // List Lime pickle in South too so Meera (North) and Arjun (South) compete for its 1 unit.
    await asAdminDb((db) =>
      db.query(
        'insert into public.group_products (group_id, product_id, price_paise) values ($1, $2, 9500)',
        [south, lime],
      ),
    )

    const sessions = [await session(SEED.meera), await session(SEED.arjun)]
    const { first, second, secondBlocked, results } = await race(sessions, [
      [placeSql, [north, lines([lime, 1])]],
      [placeSql, [south, lines([lime, 1])]],
    ])
    expect(secondBlocked).toBe(true)
    expect(results[first].status).toBe('fulfilled')
    expect(results[second]).toMatchObject({
      status: 'rejected',
      reason: { code: 'P0001', message: `insufficient_stock:${lime}:0` },
    })
    await sessions[second].client.query('rollback')

    expect(await stock(lime)).toBe(0)
    const { rows } = await asAdminDb((db) => db.query('select customer_id, group_id from public.orders'))
    expect(rows.map((r) => ({ customer_id: r.customer_id, group_id: Number(r.group_id) }))).toEqual([
      { customer_id: [SEED.meera, SEED.arjun][first], group_id: [north, south][first] },
    ])
  })

  it('locks products in ascending id order, whatever the order of the lines', async () => {
    const holder = await session(null)
    await holder.client.query('select 1 from public.products where id = $1 for update', [lime])

    const meera = await session(SEED.meera)
    const meeraCall = meera.client.query(placeSql, [north, lines([lime, 1], [mango, 1])])
    meeraCall.catch(() => {})
    await waitUntilBlocked([meera.pid])

    const arjun = await session(SEED.arjun)
    const arjunCall = arjun.client.query(placeSql, [south, lines([mango, 1])])
    arjunCall.catch(() => {})
    await waitUntilBlocked([arjun.pid])

    await holder.client.query('commit')
    await meeraCall
    await meera.client.query('commit')
    await arjunCall
    await arjun.client.query('commit')

    expect(await stock(mango)).toBe(18)
    expect(await stock(lime)).toBe(0)
  })

  it('serializes with a concurrent group_products price edit so total_paise and order_items always match', async () => {
    const admin = await session(SEED.admin)
    await admin.client.query(
      'update public.group_products set price_paise = 15500 where group_id = $1 and product_id = $2',
      [north, mango],
    )

    const meera = await session(SEED.meera)
    const meeraCall = meera.client.query(placeSql, [north, lines([mango, 2])])
    meeraCall.catch(() => {})
    await waitUntilBlocked([meera.pid])

    await admin.client.query('commit')
    const { rows } = await meeraCall
    await meera.client.query('commit')

    const orderId = Number(rows[0].id)
    const { rows: check } = await asAdminDb((db) =>
      db.query(
        `select o.total_paise, oi.unit_price_paise, oi.quantity
           from public.orders o join public.order_items oi on oi.order_id = o.id
          where o.id = $1`,
        [orderId],
      ),
    )
    expect(check).toEqual([{ total_paise: 31000, unit_price_paise: 15500, quantity: 2 }])
  })
})

describe('admin marks paid while the resident cancels', () => {
  it('both succeed without deadlock, leaving the order paid, cancelled and refund_due', async () => {
    const orderId = await asUser(SEED.meera, async (db) => {
      const { rows } = await db.query(placeSql, [north, lines([mango, 2])])
      return Number(rows[0].id)
    })

    const admin = await session(SEED.admin)
    await admin.client.query('select public.admin_set_paid($1, true)', [orderId])

    const meera = await session(SEED.meera)
    const cancel = meera.client.query('select public.cancel_my_order($1)', [orderId])
    await waitUntilBlocked([meera.pid])

    await admin.client.query('commit')
    await cancel
    await meera.client.query('commit')

    const { rows } = await asAdminDb((db) =>
      db.query(
        `select o.status, a.paid, a.refunded
           from public.orders o join public.order_admin a on a.order_id = o.id
          where o.id = $1`,
        [orderId],
      ),
    )
    expect(rows).toEqual([{ status: 'cancelled', paid: true, refunded: false }])
    expect(await stock(mango)).toBe(20)
  })
})

describe('the owner cancels twice at once', () => {
  it('exactly one cancel succeeds and stock is restored once', async () => {
    const orderId = await asUser(SEED.meera, async (db) => {
      const { rows } = await db.query(placeSql, [north, lines([mango, 2], [lime, 1])])
      return Number(rows[0].id)
    })
    expect(await stock(mango)).toBe(18)
    expect(await stock(lime)).toBe(0)

    const sessions = [await session(SEED.meera), await session(SEED.meera)]
    const cancelSql = 'select public.cancel_my_order($1)'
    const { first, second, secondBlocked, results } = await race(sessions, [
      [cancelSql, [orderId]],
      [cancelSql, [orderId]],
    ])
    expect(secondBlocked).toBe(true)
    expect(results[first].status).toBe('fulfilled')
    expect(results[second]).toMatchObject({
      status: 'rejected',
      reason: { code: 'P0001', message: 'not_cancellable' },
    })
    await sessions[second].client.query('rollback')

    expect(await stock(mango)).toBe(20)
    expect(await stock(lime)).toBe(1)
  })
})

describe('admin functions under concurrency', () => {
  it('two admins demoting each other at once: exactly one succeeds and one admin remains', async () => {
    await asUser(SEED.admin, (db) => db.query(`select public.admin_set_role($1, 'admin')`, [SEED.arjun]))

    const sessions = [await session(SEED.admin), await session(SEED.arjun)]
    const { first, second, secondBlocked, results } = await race(sessions, [
      [`select public.admin_set_role($1, 'resident')`, [SEED.arjun]],
      [`select public.admin_set_role($1, 'resident')`, [SEED.admin]],
    ])
    expect(secondBlocked).toBe(true)
    expect(results[first].status).toBe('fulfilled')
    expect(results[second]).toMatchObject({
      status: 'rejected',
      reason: { code: 'P0001', message: 'not_admin' },
    })
    await sessions[second].client.query('rollback')

    const { rows } = await asAdminDb((db) =>
      db.query(`select id from public.profiles where role = 'admin' and active`),
    )
    expect(rows).toEqual([{ id: [SEED.admin, SEED.arjun][first] }])
  })

  it('one admin demoting while another deactivates: only one succeeds and an active admin remains', async () => {
    await asUser(SEED.admin, (db) => db.query(`select public.admin_set_role($1, 'admin')`, [SEED.arjun]))

    const sessions = [await session(SEED.admin), await session(SEED.arjun)]
    const { first, second, secondBlocked, results } = await race(sessions, [
      [`select public.admin_set_active($1, false)`, [SEED.arjun]],
      [`select public.admin_set_role($1, 'resident')`, [SEED.admin]],
    ])
    expect(secondBlocked).toBe(true)
    expect(results[first].status).toBe('fulfilled')
    expect(results[second]).toMatchObject({
      status: 'rejected',
      reason: { code: 'P0001', message: 'not_admin' },
    })
    await sessions[second].client.query('rollback')

    const { rows } = await asAdminDb((db) =>
      db.query(`select id from public.profiles where role = 'admin' and active`),
    )
    expect(rows).toEqual([{ id: [SEED.admin, SEED.arjun][first] }])
  })

  it('reopening and cancelling the same order at once serializes on the order lock', async () => {
    const orderId = await asUser(SEED.meera, async (db) => {
      const { rows } = await db.query(placeSql, [north, lines([lime, 1])])
      return Number(rows[0].id)
    })
    await asUser(SEED.admin, (db) => db.query(`select public.admin_set_status($1, 'cancelled')`, [orderId]))
    expect(await stock(lime)).toBe(1)

    const sessions = [await session(SEED.admin), await session(SEED.admin)]
    const { first, second, secondBlocked, results } = await race(sessions, [
      [`select public.admin_set_status($1, 'pending')`, [orderId]],
      [`select public.admin_set_status($1, 'cancelled')`, [orderId]],
    ])
    expect(secondBlocked).toBe(true)
    expect(results[first].status).toBe('fulfilled')
    expect(results[second].status).toBe('fulfilled')
    await sessions[second].client.query('commit')

    const expectedStatus = first === 0 ? 'cancelled' : 'pending'
    const expectedStock = first === 0 ? 1 : 0
    const { rows } = await asAdminDb((db) =>
      db.query('select status from public.orders where id = $1', [orderId]),
    )
    expect(rows).toEqual([{ status: expectedStatus }])
    expect(await stock(lime)).toBe(expectedStock)
  })
})
