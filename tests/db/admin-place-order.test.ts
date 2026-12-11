import { beforeEach, describe, expect, it } from 'vitest'
import { asAdminDb, asAnon, asUser, resetDb, SEED, SEED_GROUPS, SEED_PRODUCTS } from './helpers'

const { mango, lime, archived } = SEED_PRODUCTS
const { north, south } = SEED_GROUPS

const p0001 = (message: string) => ({ code: 'P0001', message })

type Item = { product_id: number; quantity: number }

/** An order placed by `userId` on behalf of `customerId`. */
const placeFor = (customerId: string, groupId: number, items: Item[], userId: string = SEED.admin) =>
  asUser(userId, async (db) => {
    const { rows } = await db.query<{ id: string }>(
      'select public.admin_place_order($1, $2, $3::jsonb) as id',
      [customerId, groupId, JSON.stringify(items)],
    )
    return Number(rows[0].id)
  })

type Row = {
  id: number
  customer_id?: string
  status: string
  confirmed_at: string | null
  total_paise: number
  paid?: boolean
  can_cancel?: boolean
}

const ordersOf = async (userId: string) =>
  (await asUser(userId, (db) => db.query('select public.my_orders() as o'))).rows[0].o as Row[]
const adminOrders = async () =>
  (await asUser(SEED.admin, (db) => db.query('select public.admin_orders(null, null) as o'))).rows[0].o as Row[]

const stock = async (productId: number) =>
  (await asAdminDb((db) => db.query('select stock from public.products where id = $1', [productId]))).rows[0]
    .stock as number

const orderCount = async () =>
  Number((await asAdminDb((db) => db.query('select count(*) from public.orders'))).rows[0].count)

beforeEach(async () => {
  await resetDb()
})

describe('admin_place_order', () => {
  it("places the order as the customer's, at their group price, and takes the stock", async () => {
    const id = await placeFor(SEED.meera, north, [
      { product_id: mango, quantity: 2 },
      { product_id: lime, quantity: 1 },
    ])

    const [mine] = await ordersOf(SEED.meera)
    expect(mine.id).toBe(id)
    expect(mine.total_paise).toBe(2 * 12000 + 8000)
    expect(mine.status).toBe('pending')
    expect(mine.can_cancel).toBe(true)
    const [o] = await adminOrders()
    expect(o.customer_id).toBe(SEED.meera)
    expect(o.paid).toBe(false)
    expect(await stock(mango)).toBe(18)
    expect(await stock(lime)).toBe(0)
    expect(await ordersOf(SEED.admin)).toEqual([])
  })

  it('is not confirmed until the admin confirms it, like any other new order', async () => {
    const id = await placeFor(SEED.meera, north, [{ product_id: mango, quantity: 1 }])
    expect((await ordersOf(SEED.meera))[0].confirmed_at).toBeNull()
    expect((await adminOrders())[0].confirmed_at).toBeNull()

    await asUser(SEED.admin, (db) => db.query('select public.admin_confirm_order($1)', [id]))
    expect((await ordersOf(SEED.meera))[0].confirmed_at).not.toBeNull()
  })

  it('uses the price of the group chosen', async () => {
    await placeFor(SEED.meera, south, [{ product_id: mango, quantity: 1 }])
    expect((await ordersOf(SEED.meera))[0].total_paise).toBe(13000)
  })

  it.each([
    ['more than is in stock', north, [{ product_id: lime, quantity: 2 }], `insufficient_stock:${lime}:1`],
    ['a product the group does not sell', south, [{ product_id: lime, quantity: 1 }], `product_unavailable:${lime}`],
    ['an archived product', north, [{ product_id: archived, quantity: 1 }], `product_unavailable:${archived}`],
    ['part of a unit', north, [{ product_id: mango, quantity: 0.5 }], 'invalid_quantity'],
    ['no items', north, [], 'empty_order'],
  ])('refuses %s and places nothing', async (_what, groupId, items, error) => {
    await expect(placeFor(SEED.meera, groupId, items)).rejects.toMatchObject(p0001(error))
    expect(await orderCount()).toBe(0)
    expect(await stock(mango)).toBe(20)
  })

  it('refuses a group the customer is not in', async () => {
    await expect(placeFor(SEED.arjun, north, [{ product_id: mango, quantity: 1 }])).rejects.toMatchObject(
      p0001('not_in_group'),
    )
  })

  it('refuses a customer whose account is switched off', async () => {
    await asAdminDb((db) => db.query('update public.profiles set active = false where id = $1', [SEED.meera]))
    await expect(placeFor(SEED.meera, north, [{ product_id: mango, quantity: 1 }])).rejects.toMatchObject(
      p0001('account_inactive'),
    )
  })

  it('is for admins only', async () => {
    const items = [{ product_id: mango, quantity: 1 }]
    await expect(placeFor(SEED.meera, south, items, SEED.arjun)).rejects.toMatchObject(p0001('not_admin'))
    // Not even for yourself: customers order through place_order.
    await expect(placeFor(SEED.meera, north, items, SEED.meera)).rejects.toMatchObject(p0001('not_admin'))
    await expect(
      asAnon((db) => db.query('select public.admin_place_order($1, 1, $2::jsonb)', [SEED.meera, '[]'])),
    ).rejects.toMatchObject({ code: '42501' })
    expect(await orderCount()).toBe(0)
  })

  it('the shared order function cannot be called directly to order as someone else', async () => {
    for (const user of [SEED.arjun, SEED.admin]) {
      await expect(
        asUser(user, (db) =>
          db.query('select public.place_order_for($1, $2, $3::jsonb)', [
            SEED.meera,
            north,
            JSON.stringify([{ product_id: mango, quantity: 1 }]),
          ]),
        ),
      ).rejects.toMatchObject({ code: '42501' })
    }
    expect(await orderCount()).toBe(0)
  })
})
