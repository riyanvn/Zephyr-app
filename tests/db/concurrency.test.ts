import pg from 'pg'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { asAdminDb, asUser, DATABASE_URL, resetDb, SEED, SEED_PRODUCTS } from './helpers'

const { pickle, chutney } = SEED_PRODUCTS

/** A connection with an open transaction, acting as `authenticated` for userId (or as superuser). */
type Session = { client: pg.Client; pid: number }

let open: pg.Client[] = []

async function session(userId: string | null): Promise<Session> {
  const client = new pg.Client({ connectionString: DATABASE_URL })
  open.push(client)
  await client.connect()
  const { rows } = await client.query<{ pid: number }>('select pg_backend_pid() as pid')
  await client.query('begin')
  if (userId) {
    await client.query('set local role authenticated')
    await client.query(`select set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub: userId, role: 'authenticated' }),
    ])
  }
  return { client, pid: rows[0].pid }
}

/** Resolves once every listed backend is blocked waiting for a lock. */
async function waitUntilBlocked(pids: number[]): Promise<void> {
  const deadline = Date.now() + 3000
  for (;;) {
    const { rows } = await asAdminDb((db) =>
      db.query<{ n: number }>(
        `select count(*)::int as n from pg_stat_activity
         where pid = any($1) and wait_event_type = 'Lock'`,
        [pids],
      ),
    )
    if (rows[0].n === pids.length) return
    if (Date.now() > deadline) throw new Error(`backends ${pids} never blocked on a lock`)
    await new Promise((r) => setTimeout(r, 20))
  }
}

/**
 * Starts both queries at once, each in its own open transaction. Waits until
 * one has finished and the other is blocked on a row lock (or also finished),
 * then commits the first. Returns both settled results.
 */
async function race(sessions: Session[], sqls: [string, unknown[]][]) {
  const done = [false, false]
  const calls = sessions.map(({ client }, i) =>
    client.query(sqls[i][0], sqls[i][1]).finally(() => {
      done[i] = true
    }),
  )
  calls.forEach((c) => c.catch(() => {}))
  const deadline = Date.now() + 3000
  while (!done.some(Boolean)) {
    if (Date.now() > deadline) throw new Error('neither call finished')
    await new Promise((r) => setTimeout(r, 10))
  }
  const first = done.indexOf(true)
  const second = 1 - first
  const secondBlocked = !done[second]
  if (secondBlocked) await waitUntilBlocked([sessions[second].pid])
  await sessions[first].client.query('commit')
  const results = await Promise.allSettled(calls)
  return { first, second, secondBlocked, results }
}

async function stock(id: number): Promise<number> {
  const { rows } = await asAdminDb((db) =>
    db.query<{ stock: number }>('select stock from public.products where id = $1', [id]),
  )
  return rows[0].stock
}

const placeSql = 'select public.place_order($1::jsonb) as id'
const lines = (...l: [number, number][]) =>
  JSON.stringify(l.map(([product_id, quantity]) => ({ product_id, quantity })))

beforeEach(async () => {
  await resetDb()
})

afterEach(async () => {
  await Promise.all(open.map((c) => c.end().catch(() => {})))
  open = []
})

describe('concurrent orders', () => {
  it('lets exactly one of two buyers take the last unit', async () => {
    const sessions = [await session(SEED.meera), await session(SEED.arjun)]
    const { first, second, secondBlocked, results } = await race(sessions, [
      [placeSql, [lines([chutney, 1])]],
      [placeSql, [lines([chutney, 1])]],
    ])
    // The loser waited on the winner's row lock rather than reading stale stock.
    expect(secondBlocked).toBe(true)
    expect(results[first].status).toBe('fulfilled')
    expect(results[second]).toMatchObject({
      status: 'rejected',
      reason: { code: 'P0001', message: `insufficient_stock:${chutney}:0` },
    })
    await sessions[second].client.query('rollback')

    expect(await stock(chutney)).toBe(0)
    const { rows } = await asAdminDb((db) => db.query('select customer_id from public.orders'))
    expect(rows).toEqual([{ customer_id: [SEED.meera, SEED.arjun][first] }])
  })

  it('locks products in ascending id order, whatever the order of the lines', async () => {
    // Someone holds the higher-id product. Meera lists it first; if products
    // are locked in id order she already holds the lower-id one while she
    // waits, so Arjun's order for the lower-id product must wait too. Locking
    // in line order instead could deadlock two opposite orders.
    const holder = await session(null)
    await holder.client.query('select 1 from public.products where id = $1 for update', [chutney])

    const meera = await session(SEED.meera)
    const meeraCall = meera.client.query(placeSql, [lines([chutney, 1], [pickle, 1])])
    meeraCall.catch(() => {})
    await waitUntilBlocked([meera.pid])

    const arjun = await session(SEED.arjun)
    const arjunCall = arjun.client.query(placeSql, [lines([pickle, 1])])
    arjunCall.catch(() => {})
    await waitUntilBlocked([arjun.pid])

    await holder.client.query('commit')
    await meeraCall
    await meera.client.query('commit')
    await arjunCall
    await arjun.client.query('commit')

    expect(await stock(pickle)).toBe(18)
    expect(await stock(chutney)).toBe(0)
  })
})

describe('admin marks paid while the resident cancels', () => {
  it('the cancel waits for the admin and then refuses', async () => {
    const orderId = await asUser(SEED.meera, async (db) => {
      const { rows } = await db.query(placeSql, [lines([pickle, 2])])
      return Number(rows[0].id)
    })

    const admin = await session(SEED.admin)
    await admin.client.query('select public.admin_set_paid($1, true)', [orderId])

    const meera = await session(SEED.meera)
    const cancel = meera.client.query('select public.cancel_my_order($1)', [orderId])
    await waitUntilBlocked([meera.pid])

    await admin.client.query('commit')
    const [result] = await Promise.allSettled([cancel])
    expect(result).toMatchObject({
      status: 'rejected',
      reason: { code: 'P0001', message: 'not_cancellable' },
    })
    await meera.client.query('rollback')

    const { rows } = await asAdminDb((db) =>
      db.query('select status from public.orders where id = $1', [orderId]),
    )
    expect(rows).toEqual([{ status: 'pending' }])
    expect(await stock(pickle)).toBe(18)
  })
})

describe('the owner cancels twice at once', () => {
  it('exactly one cancel succeeds and stock is restored once', async () => {
    const orderId = await asUser(SEED.meera, async (db) => {
      const { rows } = await db.query(placeSql, [lines([pickle, 2], [chutney, 1])])
      return Number(rows[0].id)
    })
    expect(await stock(pickle)).toBe(18)
    expect(await stock(chutney)).toBe(0)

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

    expect(await stock(pickle)).toBe(20)
    expect(await stock(chutney)).toBe(1)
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
    // The loser was demoted while it waited.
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

  it('admin cancel and resident cancel at once restore stock exactly once', async () => {
    const orderId = await asUser(SEED.meera, async (db) => {
      const { rows } = await db.query(placeSql, [lines([pickle, 2])])
      return Number(rows[0].id)
    })
    expect(await stock(pickle)).toBe(18)

    const sessions = [await session(SEED.admin), await session(SEED.meera)]
    const { first, second, secondBlocked, results } = await race(sessions, [
      [`select public.admin_set_status($1, 'cancelled')`, [orderId]],
      ['select public.cancel_my_order($1)', [orderId]],
    ])
    expect(secondBlocked).toBe(true)
    expect(results[first].status).toBe('fulfilled')
    if (second === 0) {
      // The admin came second: cancelling a cancelled order is a no-op.
      expect(results[second].status).toBe('fulfilled')
      await sessions[second].client.query('commit')
    } else {
      expect(results[second]).toMatchObject({
        status: 'rejected',
        reason: { code: 'P0001', message: 'not_cancellable' },
      })
      await sessions[second].client.query('rollback')
    }

    expect(await stock(pickle)).toBe(20)
    const { rows } = await asAdminDb((db) =>
      db.query('select status from public.orders where id = $1', [orderId]),
    )
    expect(rows).toEqual([{ status: 'cancelled' }])
  })

  it('admin_set_status waits for a resident order holding the product lock', async () => {
    // Order is cancelled; while another buyer's place_order holds the chutney
    // lock, the admin's un-cancel must wait and then see the stock it left.
    const orderId = await asUser(SEED.meera, async (db) => {
      const { rows } = await db.query(placeSql, [lines([chutney, 1])])
      return Number(rows[0].id)
    })
    await asUser(SEED.admin, (db) => db.query(`select public.admin_set_status($1, 'cancelled')`, [orderId]))
    expect(await stock(chutney)).toBe(1)

    const arjun = await session(SEED.arjun)
    await arjun.client.query(placeSql, [lines([chutney, 1])])

    const admin = await session(SEED.admin)
    const call = admin.client.query(`select public.admin_set_status($1, 'pending')`, [orderId])
    call.catch(() => {})
    await waitUntilBlocked([admin.pid])

    await arjun.client.query('commit')
    const [result] = await Promise.allSettled([call])
    expect(result).toMatchObject({
      status: 'rejected',
      reason: { code: 'P0001', message: `insufficient_stock:${chutney}:0` },
    })
    await admin.client.query('rollback')
    expect(await stock(chutney)).toBe(0)
  })
})
