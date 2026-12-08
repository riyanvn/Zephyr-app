import { beforeEach, describe, expect, it } from 'vitest'
import { asAdminDb, asAnon, asUser, resetDb, SEED, SEED_PRODUCTS } from './helpers'

const { pickle, chutney } = SEED_PRODUCTS

beforeEach(async () => {
  await resetDb()
})

const p0001 = (message: string) => ({ code: 'P0001', message })

async function placeOrder(userId: string, lines: [number, number][]): Promise<number> {
  return asUser(userId, async (db) => {
    const { rows } = await db.query<{ id: string }>('select public.place_order($1::jsonb) as id', [
      JSON.stringify(lines.map(([product_id, quantity]) => ({ product_id, quantity }))),
    ])
    return Number(rows[0].id)
  })
}

/** Calls public.<fn>(...args) as userId (the admin unless given). */
const call = (fn: string, args: unknown[], userId: string = SEED.admin) =>
  asUser(userId, (db) =>
    db.query(`select * from public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')})`, args),
  )

const setStatus = (orderId: number, status: string, userId?: string) =>
  call('admin_set_status', [orderId, status], userId)
const setPaid = (orderId: number, paid: boolean) => call('admin_set_paid', [orderId, paid])
const setRefunded = (orderId: number, refunded: boolean) =>
  call('admin_set_refunded', [orderId, refunded])

async function stock(id: number): Promise<number> {
  const { rows } = await asAdminDb((db) =>
    db.query<{ stock: number }>('select stock from public.products where id = $1', [id]),
  )
  return rows[0].stock
}

const setStock = (id: number, n: number) =>
  asAdminDb((db) => db.query('update public.products set stock = $2 where id = $1', [id, n]))

async function orderState(id: number) {
  const { rows } = await asAdminDb((db) =>
    db.query(
      `select o.status, a.paid, a.refunded
         from public.orders o join public.order_admin a on a.order_id = o.id
        where o.id = $1`,
      [id],
    ),
  )
  return rows[0]
}

/** admin_orders returns one jsonb array (a scalar, so PostgREST's max_rows cannot cut it short). */
async function adminOrders(from?: string | null, to?: string | null): Promise<(Record<string, unknown> & { id: number })[]> {
  const { rows } = await asUser(SEED.admin, (db) =>
    db.query('select public.admin_orders($1, $2) as orders', [from ?? null, to ?? null]),
  )
  expect(rows).toHaveLength(1)
  expect(Array.isArray(rows[0].orders)).toBe(true)
  return (rows[0].orders as Record<string, unknown>[]).map((r) => ({ ...r, id: Number(r.id) }))
}

async function profile(id: string) {
  const { rows } = await asAdminDb((db) =>
    db.query('select full_name, apartment, role, active from public.profiles where id = $1', [id]),
  )
  return rows[0]
}

describe('not_admin', () => {
  let orderId: number
  beforeEach(async () => {
    orderId = await placeOrder(SEED.meera, [[pickle, 1]])
  })

  const calls: [string, () => unknown[]][] = [
    ['admin_set_status', () => [orderId, 'cancelled']],
    ['admin_set_paid', () => [orderId, true]],
    ['admin_set_refunded', () => [orderId, true]],
    ['admin_update_profile', () => [SEED.meera, 'Hacker', '1A']],
    ['admin_set_role', () => [SEED.meera, 'admin']],
    ['admin_orders', () => [null, null]],
  ]

  it.each(calls)('%s raises not_admin for a resident', async (fn, args) => {
    await expect(call(fn, args(), SEED.meera)).rejects.toMatchObject(p0001('not_admin'))
    expect(await orderState(orderId)).toEqual({ status: 'pending', paid: false, refunded: false })
    expect(await profile(SEED.meera)).toMatchObject({ full_name: 'Meera Nair', role: 'resident' })
    expect(await stock(pickle)).toBe(19)
  })

  it.each(calls)('%s raises not_admin for a deactivated admin', async (fn, args) => {
    await asAdminDb((db) => db.query('update public.profiles set active = false where id = $1', [SEED.admin]))
    await expect(call(fn, args(), SEED.admin)).rejects.toMatchObject(p0001('not_admin'))
  })

  it.each(calls)('%s is not executable by anon', async (fn, args) => {
    const a = args()
    await expect(
      asAnon((db) =>
        db.query(`select * from public.${fn}(${a.map((_, i) => `$${i + 1}`).join(', ')})`, a),
      ),
    ).rejects.toMatchObject({ code: '42501' })
  })
})

describe('admin_set_status', () => {
  let orderId: number
  beforeEach(async () => {
    orderId = await placeOrder(SEED.meera, [
      [pickle, 2],
      [chutney, 1],
    ])
    expect(await stock(pickle)).toBe(18)
    expect(await stock(chutney)).toBe(0)
  })

  it('cancelling a pending order restores stock once; cancelling again changes nothing', async () => {
    await setStatus(orderId, 'cancelled')
    expect(await orderState(orderId)).toMatchObject({ status: 'cancelled' })
    expect(await stock(pickle)).toBe(20)
    expect(await stock(chutney)).toBe(1)

    await setStatus(orderId, 'cancelled')
    expect(await orderState(orderId)).toMatchObject({ status: 'cancelled' })
    expect(await stock(pickle)).toBe(20)
    expect(await stock(chutney)).toBe(1)
  })

  it('cancelling a completed order restores stock', async () => {
    await setStatus(orderId, 'completed')
    expect(await stock(pickle)).toBe(18)
    await setStatus(orderId, 'cancelled')
    expect(await orderState(orderId)).toMatchObject({ status: 'cancelled' })
    expect(await stock(pickle)).toBe(20)
    expect(await stock(chutney)).toBe(1)
  })

  it('cancelling a paid order is allowed for the admin', async () => {
    await setPaid(orderId, true)
    await setStatus(orderId, 'cancelled')
    expect(await orderState(orderId)).toEqual({ status: 'cancelled', paid: true, refunded: false })
  })

  it.each(['pending', 'completed'])(
    'moving cancelled -> %s with enough stock takes the stock again',
    async (status) => {
      await setStatus(orderId, 'cancelled')
      await setStatus(orderId, status)
      expect(await orderState(orderId)).toMatchObject({ status })
      expect(await stock(pickle)).toBe(18)
      expect(await stock(chutney)).toBe(0)
    },
  )

  it('moving cancelled -> pending with too little stock raises insufficient_stock and stays cancelled', async () => {
    await setStatus(orderId, 'cancelled')
    // Someone else bought the last chutney meanwhile.
    await placeOrder(SEED.arjun, [[chutney, 1]])
    expect(await stock(chutney)).toBe(0)

    await expect(setStatus(orderId, 'pending')).rejects.toMatchObject(
      p0001(`insufficient_stock:${chutney}:0`),
    )
    expect(await orderState(orderId)).toMatchObject({ status: 'cancelled' })
    // Nothing was taken from the product that did have enough.
    expect(await stock(pickle)).toBe(20)
    expect(await stock(chutney)).toBe(0)
  })

  it('reports the lowest short product id when several are short', async () => {
    await setStatus(orderId, 'cancelled')
    await setStock(pickle, 1)
    await setStock(chutney, 0)
    await expect(setStatus(orderId, 'completed')).rejects.toMatchObject(
      p0001(`insufficient_stock:${pickle}:1`),
    )
    expect(await stock(pickle)).toBe(1)
  })

  it('pending <-> completed leaves stock unchanged', async () => {
    await setStatus(orderId, 'completed')
    expect(await orderState(orderId)).toMatchObject({ status: 'completed' })
    expect(await stock(pickle)).toBe(18)
    expect(await stock(chutney)).toBe(0)
    await setStatus(orderId, 'pending')
    expect(await orderState(orderId)).toMatchObject({ status: 'pending' })
    expect(await stock(pickle)).toBe(18)
    expect(await stock(chutney)).toBe(0)
  })

  it('setting the current status again changes nothing', async () => {
    await setStatus(orderId, 'pending')
    expect(await orderState(orderId)).toMatchObject({ status: 'pending' })
    expect(await stock(pickle)).toBe(18)
  })

  it('leaving cancelled resets refunded', async () => {
    await setPaid(orderId, true)
    await setStatus(orderId, 'cancelled')
    await setRefunded(orderId, true)
    expect(await orderState(orderId)).toEqual({ status: 'cancelled', paid: true, refunded: true })
    await setStatus(orderId, 'completed')
    expect(await orderState(orderId)).toEqual({ status: 'completed', paid: true, refunded: false })
  })

  it('refuses an unknown status and a missing order', async () => {
    await expect(setStatus(orderId, 'shipped')).rejects.toMatchObject(p0001('invalid_status'))
    await expect(setStatus(orderId, null as unknown as string)).rejects.toMatchObject(
      p0001('invalid_status'),
    )
    await expect(setStatus(999, 'cancelled')).rejects.toMatchObject(p0001('order_not_found'))
    expect(await orderState(orderId)).toMatchObject({ status: 'pending' })
  })
})

describe('paid and refunded', () => {
  let orderId: number
  beforeEach(async () => {
    orderId = await placeOrder(SEED.meera, [[pickle, 1]])
  })

  const refundDue = async (id: number) => (await adminOrders()).find((r) => r.id === id)?.refund_due

  it('a paid pending order cancelled by the admin is refund due until refunded', async () => {
    await setPaid(orderId, true)
    expect(await refundDue(orderId)).toBe(false)
    await setStatus(orderId, 'cancelled')
    expect(await refundDue(orderId)).toBe(true)
    await setRefunded(orderId, true)
    expect(await refundDue(orderId)).toBe(false)
    expect(await orderState(orderId)).toEqual({ status: 'cancelled', paid: true, refunded: true })
  })

  it('admin_set_refunded on a pending order raises refund_not_applicable', async () => {
    await setPaid(orderId, true)
    await expect(setRefunded(orderId, true)).rejects.toMatchObject(p0001('refund_not_applicable'))
    expect(await orderState(orderId)).toMatchObject({ refunded: false })
  })

  it('admin_set_refunded on an unpaid cancelled order raises refund_not_applicable', async () => {
    await setStatus(orderId, 'cancelled')
    await expect(setRefunded(orderId, true)).rejects.toMatchObject(p0001('refund_not_applicable'))
    expect(await orderState(orderId)).toMatchObject({ refunded: false })
  })

  it('admin_set_paid(false) resets refunded', async () => {
    await setPaid(orderId, true)
    await setStatus(orderId, 'cancelled')
    await setRefunded(orderId, true)
    await setPaid(orderId, false)
    expect(await orderState(orderId)).toEqual({ status: 'cancelled', paid: false, refunded: false })
    expect(await refundDue(orderId)).toBe(false)
  })

  it('setting paid again keeps refunded', async () => {
    await setPaid(orderId, true)
    await setStatus(orderId, 'cancelled')
    await setRefunded(orderId, true)
    await setPaid(orderId, true)
    expect(await orderState(orderId)).toEqual({ status: 'cancelled', paid: true, refunded: true })
  })

  it('refuses a missing order and a null flag', async () => {
    await expect(setPaid(999, true)).rejects.toMatchObject(p0001('order_not_found'))
    await expect(setRefunded(999, true)).rejects.toMatchObject(p0001('order_not_found'))
    await expect(setPaid(orderId, null as unknown as boolean)).rejects.toMatchObject(
      p0001('invalid_flag'),
    )
    await expect(setRefunded(orderId, null as unknown as boolean)).rejects.toMatchObject(
      p0001('invalid_flag'),
    )
  })

  it('setting paid does not change status or stock', async () => {
    await setPaid(orderId, true)
    expect(await orderState(orderId)).toEqual({ status: 'pending', paid: true, refunded: false })
    expect(await stock(pickle)).toBe(19)
  })
})

describe('admin_update_profile', () => {
  it('stores the full name trimmed and the apartment normalised', async () => {
    await call('admin_update_profile', [SEED.meera, ' Meera S ', '4-b'])
    expect(await profile(SEED.meera)).toMatchObject({ full_name: 'Meera S', apartment: '4B' })
  })

  it.each([
    ['', 'invalid_full_name'],
    ['   ', 'invalid_full_name'],
    [null, 'invalid_full_name'],
  ])('refuses full name %j', async (name, code) => {
    await expect(call('admin_update_profile', [SEED.meera, name, '4B'])).rejects.toMatchObject(
      p0001(code),
    )
    expect(await profile(SEED.meera)).toMatchObject({ full_name: 'Meera Nair', apartment: '4B' })
  })

  it.each(['', ' - ', null])('refuses apartment %j', async (apt) => {
    await expect(call('admin_update_profile', [SEED.meera, 'Meera S', apt])).rejects.toMatchObject(
      p0001('invalid_apartment'),
    )
    expect(await profile(SEED.meera)).toMatchObject({ full_name: 'Meera Nair', apartment: '4B' })
  })

  it('refuses a missing profile', async () => {
    await expect(
      call('admin_update_profile', ['a0000000-0000-4000-8000-0000000000ff', 'X', '1A']),
    ).rejects.toMatchObject(p0001('profile_not_found'))
  })
})

describe('admin_set_role', () => {
  const setRole = (id: string, role: string | null, as: string = SEED.admin) =>
    call('admin_set_role', [id, role], as)

  it('refuses to demote the only admin, then succeeds once arjun is an admin', async () => {
    await expect(setRole(SEED.admin, 'resident')).rejects.toMatchObject(p0001('last_admin'))
    expect(await profile(SEED.admin)).toMatchObject({ role: 'admin' })

    await setRole(SEED.arjun, 'admin')
    expect(await profile(SEED.arjun)).toMatchObject({ role: 'admin' })

    await setRole(SEED.admin, 'resident')
    expect(await profile(SEED.admin)).toMatchObject({ role: 'resident' })

    // Arjun is now the last admin.
    await expect(setRole(SEED.arjun, 'resident', SEED.arjun)).rejects.toMatchObject(
      p0001('last_admin'),
    )
  })

  it('does not count an inactive admin', async () => {
    await setRole(SEED.arjun, 'admin')
    await asAdminDb((db) => db.query('update public.profiles set active = false where id = $1', [SEED.arjun]))
    await expect(setRole(SEED.admin, 'resident')).rejects.toMatchObject(p0001('last_admin'))
  })

  it('setting the current role again is a no-op, even for the last admin', async () => {
    await setRole(SEED.admin, 'admin')
    await setRole(SEED.meera, 'resident')
    expect(await profile(SEED.admin)).toMatchObject({ role: 'admin' })
    expect(await profile(SEED.meera)).toMatchObject({ role: 'resident' })
  })

  it.each(['superuser', 'Admin', '', null])('refuses role %j', async (role) => {
    await expect(setRole(SEED.meera, role)).rejects.toMatchObject(p0001('invalid_role'))
    expect(await profile(SEED.meera)).toMatchObject({ role: 'resident' })
  })

  it('refuses a missing profile', async () => {
    await expect(setRole('a0000000-0000-4000-8000-0000000000ff', 'admin')).rejects.toMatchObject(
      p0001('profile_not_found'),
    )
  })

  it('a promoted resident gains admin rights', async () => {
    await setRole(SEED.meera, 'admin')
    const orderId = await placeOrder(SEED.arjun, [[pickle, 1]])
    await setPaid(orderId, true)
    await call('admin_set_status', [orderId, 'completed'], SEED.meera)
    expect(await orderState(orderId)).toMatchObject({ status: 'completed' })
  })
})

describe('admin_orders', () => {
  it('returns all orders newest first with resident name, apartment and items', async () => {
    const a = await placeOrder(SEED.meera, [
      [chutney, 1],
      [pickle, 2],
    ])
    const b = await placeOrder(SEED.arjun, [[pickle, 1]])
    await setPaid(b, true)

    const rows = await adminOrders()
    expect(rows.map((r) => r.id)).toEqual([b, a])
    expect(Object.keys(rows[0]).sort()).toEqual(
      [
        'apartment',
        'created_at',
        'customer_id',
        'full_name',
        'id',
        'items',
        'paid',
        'refund_due',
        'refunded',
        'status',
        'total_paise',
        'username',
      ].sort(),
    )
    expect(rows[0]).toMatchObject({
      status: 'pending',
      total_paise: 18000,
      paid: true,
      refunded: false,
      refund_due: false,
      customer_id: SEED.arjun,
      username: 'arjun',
      full_name: 'Arjun Rao',
      apartment: '2A',
      items: [{ product_id: pickle, product_name: 'Mango Pickle', unit_price_paise: 18000, quantity: 1 }],
    })
    expect(rows[1]).toMatchObject({
      customer_id: SEED.meera,
      username: 'meera',
      full_name: 'Meera Nair',
      apartment: '4B',
      paid: false,
      total_paise: 2 * 18000 + 9050,
      items: [
        { product_id: pickle, product_name: 'Mango Pickle', unit_price_paise: 18000, quantity: 2 },
        { product_id: chutney, product_name: 'Coconut Chutney', unit_price_paise: 9050, quantity: 1 },
      ],
    })
  })

  it('is one jsonb value, not a set of rows, so PostgREST max_rows does not apply', async () => {
    const { rows } = await asAdminDb((db) =>
      db.query(
        `select p.proretset, format_type(p.prorettype, null) as rettype, p.prosecdef, p.proconfig
           from pg_proc p where p.oid = 'public.admin_orders(timestamptz, timestamptz)'::regprocedure`,
      ),
    )
    expect(rows[0]).toEqual({ proretset: false, rettype: 'jsonb', prosecdef: true, proconfig: ['search_path=""'] })
  })

  it('returns an empty array when there are no orders', async () => {
    expect(await adminOrders()).toEqual([])
  })

  it('includes orders of deactivated residents', async () => {
    const a = await placeOrder(SEED.meera, [[pickle, 1]])
    await asAdminDb((db) => db.query('update public.profiles set active = false where id = $1', [SEED.meera]))
    expect((await adminOrders()).map((r) => r.id)).toEqual([a])
  })

  it('filters by created_at: from inclusive, to exclusive', async () => {
    const a = await placeOrder(SEED.meera, [[pickle, 1]])
    const b = await placeOrder(SEED.arjun, [[pickle, 1]])
    const c = await placeOrder(SEED.meera, [[pickle, 1]])
    await asAdminDb(async (db) => {
      const at = (id: number, t: string) =>
        db.query('update public.orders set created_at = $2 where id = $1', [id, t])
      await at(a, '2026-12-01T10:00:00+05:30')
      await at(b, '2026-12-02T10:00:00+05:30')
      await at(c, '2026-12-03T10:00:00+05:30')
    })
    const ids = async (from: string | null, to: string | null) =>
      (await adminOrders(from, to)).map((r) => r.id)

    expect(await ids(null, null)).toEqual([c, b, a])
    expect(await ids('2026-12-02T10:00:00+05:30', null)).toEqual([c, b])
    expect(await ids(null, '2026-12-02T10:00:00+05:30')).toEqual([a])
    expect(await ids('2026-12-02T00:00:00+05:30', '2026-12-03T00:00:00+05:30')).toEqual([b])
    expect(await ids('2026-12-04T00:00:00+05:30', null)).toEqual([])
  })
})
