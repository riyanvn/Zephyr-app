import { beforeEach, describe, expect, it } from 'vitest'
import { asAdminDb, asAnon, asUser, resetDb, SEED, SEED_GROUPS, SEED_PRODUCTS, signUpUser } from './helpers'

const { mango, lime } = SEED_PRODUCTS
const { north, south } = SEED_GROUPS

beforeEach(async () => {
  await resetDb()
})

const p0001 = (message: string) => ({ code: 'P0001', message })

async function placeOrder(userId: string, groupId: number, lines: [number, number][]): Promise<number> {
  return asUser(userId, async (db) => {
    const { rows } = await db.query<{ id: string }>('select public.place_order($1, $2::jsonb) as id', [
      groupId,
      JSON.stringify(lines.map(([product_id, quantity]) => ({ product_id, quantity }))),
    ])
    return Number(rows[0].id)
  })
}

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

async function adminOrders(
  from?: string | null,
  to?: string | null,
): Promise<(Record<string, unknown> & { id: number })[]> {
  const { rows } = await asUser(SEED.admin, (db) =>
    db.query('select public.admin_orders($1, $2) as orders', [from ?? null, to ?? null]),
  )
  expect(rows).toHaveLength(1)
  expect(Array.isArray(rows[0].orders)).toBe(true)
  return (rows[0].orders as Record<string, unknown>[]).map((r) => ({ ...r, id: Number(r.id) }))
}

async function adminCustomers(): Promise<Record<string, unknown>[]> {
  const { rows } = await asUser(SEED.admin, (db) => db.query('select public.admin_customers() as c'))
  expect(rows).toHaveLength(1)
  expect(Array.isArray(rows[0].c)).toBe(true)
  return rows[0].c as Record<string, unknown>[]
}

async function profile(id: string) {
  const { rows } = await asAdminDb((db) =>
    db.query('select full_name, address, role, active from public.profiles where id = $1', [id]),
  )
  return rows[0]
}

describe('not_admin', () => {
  let orderId: number
  beforeEach(async () => {
    orderId = await placeOrder(SEED.meera, north, [[mango, 1]])
  })

  const calls: [string, () => unknown[]][] = [
    ['admin_set_status', () => [orderId, 'cancelled']],
    ['admin_set_paid', () => [orderId, true]],
    ['admin_set_refunded', () => [orderId, true]],
    ['admin_update_profile', () => [SEED.meera, 'Hacker', '1A']],
    ['admin_set_role', () => [SEED.meera, 'admin']],
    ['admin_orders', () => [null, null]],
    ['admin_customers', () => []],
    ['admin_dismiss_signup', () => [SEED.meera]],
    ['admin_add_member', () => [north, SEED.arjun]],
    ['admin_remove_member', () => [north, SEED.meera]],
  ]

  it.each(calls)('%s raises not_admin for a resident', async (fn, args) => {
    await expect(call(fn, args(), SEED.meera)).rejects.toMatchObject(p0001('not_admin'))
    expect(await orderState(orderId)).toEqual({ status: 'pending', paid: false, refunded: false })
    expect(await profile(SEED.meera)).toMatchObject({ full_name: 'Meera Nair', role: 'resident' })
    expect(await stock(mango)).toBe(19)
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
    orderId = await placeOrder(SEED.meera, north, [
      [mango, 2],
      [lime, 1],
    ])
    expect(await stock(mango)).toBe(18)
    expect(await stock(lime)).toBe(0)
  })

  it('cancelling a pending order restores stock once; cancelling again changes nothing', async () => {
    await setStatus(orderId, 'cancelled')
    expect(await orderState(orderId)).toMatchObject({ status: 'cancelled' })
    expect(await stock(mango)).toBe(20)
    expect(await stock(lime)).toBe(1)

    await setStatus(orderId, 'cancelled')
    expect(await orderState(orderId)).toMatchObject({ status: 'cancelled' })
    expect(await stock(mango)).toBe(20)
    expect(await stock(lime)).toBe(1)
  })

  it('cancelling a fulfilled order restores stock', async () => {
    await setStatus(orderId, 'fulfilled')
    expect(await stock(mango)).toBe(18)
    await setStatus(orderId, 'cancelled')
    expect(await orderState(orderId)).toMatchObject({ status: 'cancelled' })
    expect(await stock(mango)).toBe(20)
    expect(await stock(lime)).toBe(1)
  })

  it('cancelling a paid order is allowed for the admin', async () => {
    await setPaid(orderId, true)
    await setStatus(orderId, 'cancelled')
    expect(await orderState(orderId)).toEqual({ status: 'cancelled', paid: true, refunded: false })
  })

  it.each(['pending', 'fulfilled'])(
    'moving cancelled -> %s with enough stock takes the stock again',
    async (status) => {
      await setStatus(orderId, 'cancelled')
      await setStatus(orderId, status)
      expect(await orderState(orderId)).toMatchObject({ status })
      expect(await stock(mango)).toBe(18)
      expect(await stock(lime)).toBe(0)
    },
  )

  it('reopening a cancelled order checks stock only (succeeds even if member removed, listing off or product archived)', async () => {
    await setStatus(orderId, 'cancelled')
    await call('admin_remove_member', [north, SEED.meera])
    await asAdminDb(async (db) => {
      await db.query('update public.group_products set available = false where group_id = $1', [north])
      await db.query('update public.products set active = false where id = $1', [lime])
    })
    await setStatus(orderId, 'pending')
    expect(await orderState(orderId)).toMatchObject({ status: 'pending' })
    expect(await stock(mango)).toBe(18)
    expect(await stock(lime)).toBe(0)
  })

  it('moving cancelled -> pending with too little stock raises insufficient_stock and stays cancelled', async () => {
    await setStatus(orderId, 'cancelled')
    await asAdminDb((db) =>
      db.query('insert into public.group_products (group_id, product_id, price_paise) values ($1, $2, 8500)', [
        south,
        lime,
      ]),
    )
    await placeOrder(SEED.arjun, south, [[lime, 1]])
    expect(await stock(lime)).toBe(0)

    await expect(setStatus(orderId, 'pending')).rejects.toMatchObject(
      p0001(`insufficient_stock:${lime}:0`),
    )
    expect(await orderState(orderId)).toMatchObject({ status: 'cancelled' })
    expect(await stock(mango)).toBe(20)
    expect(await stock(lime)).toBe(0)
  })

  it('reports the lowest short product id when several are short', async () => {
    await setStatus(orderId, 'cancelled')
    await setStock(mango, 1)
    await setStock(lime, 0)
    await expect(setStatus(orderId, 'fulfilled')).rejects.toMatchObject(
      p0001(`insufficient_stock:${mango}:1`),
    )
    expect(await stock(mango)).toBe(1)
  })

  it('pending <-> fulfilled leaves stock unchanged', async () => {
    await setStatus(orderId, 'fulfilled')
    expect(await orderState(orderId)).toMatchObject({ status: 'fulfilled' })
    expect(await stock(mango)).toBe(18)
    expect(await stock(lime)).toBe(0)
    await setStatus(orderId, 'pending')
    expect(await orderState(orderId)).toMatchObject({ status: 'pending' })
    expect(await stock(mango)).toBe(18)
    expect(await stock(lime)).toBe(0)
  })

  it('setting the current status again changes nothing', async () => {
    await setStatus(orderId, 'pending')
    expect(await orderState(orderId)).toMatchObject({ status: 'pending' })
    expect(await stock(mango)).toBe(18)
  })

  it('leaving cancelled resets refunded', async () => {
    await setPaid(orderId, true)
    await setStatus(orderId, 'cancelled')
    await setRefunded(orderId, true)
    expect(await orderState(orderId)).toEqual({ status: 'cancelled', paid: true, refunded: true })
    await setStatus(orderId, 'fulfilled')
    expect(await orderState(orderId)).toEqual({ status: 'fulfilled', paid: true, refunded: false })
  })

  it('refuses completed (v1), unknown status and missing order', async () => {
    await expect(setStatus(orderId, 'completed')).rejects.toMatchObject(p0001('invalid_status'))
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
    orderId = await placeOrder(SEED.meera, north, [[mango, 1]])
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

  it('a paid pending order cancelled by the customer is refund due until refunded', async () => {
    await setPaid(orderId, true)
    await asUser(SEED.meera, (db) => db.query('select public.cancel_my_order($1)', [orderId]))
    expect(await refundDue(orderId)).toBe(true)
    await setRefunded(orderId, true)
    expect(await refundDue(orderId)).toBe(false)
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
    expect(await stock(mango)).toBe(19)
  })
})

describe('admin_update_profile', () => {
  it('stores the full name and address trimmed', async () => {
    await call('admin_update_profile', [SEED.meera, ' Meera S ', '  12 Lake Road '])
    expect(await profile(SEED.meera)).toMatchObject({ full_name: 'Meera S', address: '12 Lake Road' })
  })

  it.each(['', '   ', null])('clears the address for %j', async (address) => {
    await call('admin_update_profile', [SEED.meera, 'Meera S', '12 Lake Road'])
    await call('admin_update_profile', [SEED.meera, 'Meera S', address])
    expect(await profile(SEED.meera)).toMatchObject({ full_name: 'Meera S', address: null })
  })

  it.each([
    ['', 'invalid_full_name'],
    ['   ', 'invalid_full_name'],
    [null, 'invalid_full_name'],
  ])('refuses full name %j', async (name, code) => {
    await expect(call('admin_update_profile', [SEED.meera, name, 'Somewhere'])).rejects.toMatchObject(
      p0001(code),
    )
    expect(await profile(SEED.meera)).toMatchObject({ full_name: 'Meera Nair', address: null })
  })

  it('refuses a missing profile', async () => {
    await expect(
      call('admin_update_profile', ['a0000000-0000-4000-8000-0000000000ff', 'X', null]),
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
    const orderId = await placeOrder(SEED.arjun, south, [[mango, 1]])
    await setPaid(orderId, true)
    await call('admin_set_status', [orderId, 'fulfilled'], SEED.meera)
    expect(await orderState(orderId)).toMatchObject({ status: 'fulfilled' })
  })
})

describe('admin_customers, groups membership and needs_group alert', () => {
  it('admin_customers returns one jsonb array newest first with groups and needs_group', async () => {
    const { rows: meta } = await asAdminDb((db) =>
      db.query(
        `select p.proretset, format_type(p.prorettype, null) as rettype
           from pg_proc p where p.oid = 'public.admin_customers()'::regprocedure`,
      ),
    )
    expect(meta[0]).toEqual({ proretset: false, rettype: 'jsonb' })

    const zaraId = await signUpUser('9876543210@residents.invalid', 'pass-123', {
      phone: '9876543210',
      full_name: 'Zara K',
      address: '7C',
    })
    const rows = await adminCustomers()
    expect(rows[0]).toMatchObject({
      id: zaraId,
      full_name: 'Zara K',
      phone: '9876543210',
      address: '7C',
      role: 'resident',
      active: true,
      groups: [],
      needs_group: true,
    })
    expect(Object.keys(rows[0]).sort()).toEqual(
      ['active', 'address', 'created_at', 'full_name', 'groups', 'id', 'needs_group', 'phone', 'role', 'username'].sort(),
    )

    const meera = rows.find((r) => r.id === SEED.meera)
    expect(meera).toMatchObject({
      groups: [
        { id: north, name: 'North' },
        { id: south, name: 'South' },
      ],
      needs_group: false,
    })
    const admin = rows.find((r) => r.id === SEED.admin)
    expect(admin).toMatchObject({ role: 'admin', groups: [], needs_group: false })
  })

  it('dismisses, clears dismissal on add, and re-flags on removal from last group', async () => {
    const zaraId = await signUpUser('9876543210@residents.invalid', 'pass-123', {
      phone: '9876543210',
      full_name: 'Zara K',
    })
    const zara = async () => (await adminCustomers()).find((r) => r.id === zaraId)!

    expect((await zara()).needs_group).toBe(true)

    await call('admin_dismiss_signup', [zaraId])
    expect((await zara()).needs_group).toBe(false)

    // Adding to a group clears signup_dismissed and is idempotent.
    await call('admin_add_member', [north, zaraId])
    await call('admin_add_member', [north, zaraId])
    expect(await zara()).toMatchObject({ groups: [{ id: north, name: 'North' }], needs_group: false })

    // Removing from last group re-flags needs_group because signup_dismissed was cleared.
    await call('admin_remove_member', [north, zaraId])
    expect(await zara()).toMatchObject({ groups: [], needs_group: true })

    // Deactivated residents never have needs_group = true.
    await asAdminDb((db) => db.query('update public.profiles set active = false where id = $1', [zaraId]))
    expect((await zara()).needs_group).toBe(false)
  })

  it('refuses unknown profile or group where expected', async () => {
    const fake = 'a0000000-0000-4000-8000-0000000000ff'
    await expect(call('admin_dismiss_signup', [fake])).rejects.toMatchObject(p0001('profile_not_found'))
    await expect(call('admin_add_member', [north, fake])).rejects.toMatchObject(p0001('profile_not_found'))
    await expect(call('admin_add_member', [999, SEED.meera])).rejects.toMatchObject(p0001('group_not_found'))
    // Removing a non-member is a clean no-op.
    await call('admin_remove_member', [north, SEED.arjun])
  })
})

describe('admin_orders', () => {
  it('returns all orders newest first with customer name, phone, group_id, group_name and items', async () => {
    const a = await placeOrder(SEED.meera, north, [
      [lime, 1],
      [mango, 2],
    ])
    const b = await placeOrder(SEED.arjun, south, [[mango, 1]])
    await setPaid(b, true)

    const rows = await adminOrders()
    expect(rows.map((r) => r.id)).toEqual([b, a])
    expect(Object.keys(rows[0]).sort()).toEqual(
      [
        'created_at',
        'confirmed_at',
        'customer_id',
        'full_name',
        'username',
        'group_id',
        'group_name',
        'id',
        'items',
        'paid',
        'phone',
        'refund_due',
        'refunded',
        'status',
        'total_paise',
        'paid_paise',
        'refunded_paise',
        'refund_amount_paise',
        'status_changed_at',
        'fulfilled_at',
        'cancelled_at',
        'paid_at',
        'refunded_at',
        'events',
      ].sort(),
    )
    expect(rows[0]).toMatchObject({
      status: 'pending',
      total_paise: 13000,
      paid: true,
      refunded: false,
      refund_due: false,
      customer_id: SEED.arjun,
      phone: '9000000003',
      full_name: 'Arjun Rao',
      group_id: south,
      group_name: 'South',
      items: [{ product_id: mango, product_name: 'Mango pickle', unit_price_paise: 13000, quantity: 1 }],
    })
    expect(rows[1]).toMatchObject({
      customer_id: SEED.meera,
      phone: '9000000002',
      full_name: 'Meera Nair',
      group_id: north,
      group_name: 'North',
      paid: false,
      total_paise: 2 * 12000 + 8000,
      items: [
        { product_id: mango, product_name: 'Mango pickle', unit_price_paise: 12000, quantity: 2 },
        { product_id: lime, product_name: 'Lime pickle', unit_price_paise: 8000, quantity: 1 },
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
    const a = await placeOrder(SEED.meera, north, [[mango, 1]])
    await asAdminDb((db) => db.query('update public.profiles set active = false where id = $1', [SEED.meera]))
    expect((await adminOrders()).map((r) => r.id)).toEqual([a])
  })

  it('filters by created_at: from inclusive, to exclusive', async () => {
    const a = await placeOrder(SEED.meera, north, [[mango, 1]])
    const b = await placeOrder(SEED.arjun, south, [[mango, 1]])
    const c = await placeOrder(SEED.meera, south, [[mango, 1]])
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
