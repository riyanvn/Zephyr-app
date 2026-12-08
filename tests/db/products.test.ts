import { beforeEach, describe, expect, it } from 'vitest'
import { asAdminDb, asAnon, asUser, resetDb, SEED, SEED_PRODUCTS } from './helpers'

beforeEach(async () => {
  await resetDb()
})

async function product(id: number) {
  return asAdminDb(async (db) => {
    const { rows } = await db.query('select * from public.products where id = $1', [id])
    return rows[0]
  })
}

const visibleIds = (userId: string) =>
  asUser(userId, async (db) =>
    (await db.query<{ id: string }>('select id from public.products order by id')).rows.map((r) =>
      Number(r.id),
    ),
  )

describe('seed products', () => {
  it('has one with plenty of stock, one with stock 1 and one hidden, priced in paise', async () => {
    const { rows } = await asAdminDb((db) =>
      db.query('select id, name, price_paise, stock, shown from public.products order by id'),
    )
    expect(rows.map((r) => ({ ...r, id: Number(r.id) }))).toEqual([
      { id: SEED_PRODUCTS.pickle, name: 'Mango Pickle', price_paise: 18000, stock: 20, shown: true },
      { id: SEED_PRODUCTS.chutney, name: 'Coconut Chutney', price_paise: 9050, stock: 1, shown: true },
      { id: SEED_PRODUCTS.hidden, name: 'Banana Chips', price_paise: 12000, stock: 10, shown: false },
    ])
  })
})

describe('products as a resident (meera)', () => {
  it('sees only shown products', async () => {
    expect(await visibleIds(SEED.meera)).toEqual([SEED_PRODUCTS.pickle, SEED_PRODUCTS.chutney])
  })

  it('cannot insert a product', async () => {
    await expect(
      asUser(SEED.meera, (db) =>
        db.query(`insert into public.products (name, price_paise, stock) values ('Fake', 100, 5)`),
      ),
    ).rejects.toMatchObject({ code: '42501' })
    const { rows } = await asAdminDb((db) => db.query('select count(*)::int as n from public.products'))
    expect(rows[0].n).toBe(3)
  })

  it('cannot update stock, price or shown (0 rows affected)', async () => {
    for (const sql of [
      'update public.products set stock = 999',
      'update public.products set price_paise = 1',
      'update public.products set shown = true',
    ]) {
      const res = await asUser(SEED.meera, (db) => db.query(sql))
      expect(res.rowCount).toBe(0)
    }
    expect(await product(SEED_PRODUCTS.pickle)).toMatchObject({ stock: 20, price_paise: 18000 })
    expect(await product(SEED_PRODUCTS.hidden)).toMatchObject({ shown: false })
  })

  it('cannot delete products (0 rows affected)', async () => {
    const res = await asUser(SEED.meera, (db) => db.query('delete from public.products'))
    expect(res.rowCount).toBe(0)
    expect(await product(SEED_PRODUCTS.chutney)).toBeDefined()
  })
})

describe('products as a deactivated admin', () => {
  it('is treated like a resident', async () => {
    await asAdminDb((db) =>
      db.query('update public.profiles set active = false where id = $1', [SEED.admin]),
    )
    expect(await visibleIds(SEED.admin)).toEqual([SEED_PRODUCTS.pickle, SEED_PRODUCTS.chutney])
    const res = await asUser(SEED.admin, (db) => db.query('update public.products set stock = 0'))
    expect(res.rowCount).toBe(0)
  })
})

describe('products as anon', () => {
  it('cannot read or write products', async () => {
    for (const sql of [
      'select * from public.products',
      `insert into public.products (name, price_paise, stock) values ('Fake', 100, 5)`,
      'update public.products set stock = 0',
      'delete from public.products',
    ]) {
      await expect(asAnon((db) => db.query(sql))).rejects.toMatchObject({ code: '42501' })
    }
  })
})

describe('products as admin', () => {
  it('sees hidden products', async () => {
    expect(await visibleIds(SEED.admin)).toEqual([
      SEED_PRODUCTS.pickle,
      SEED_PRODUCTS.chutney,
      SEED_PRODUCTS.hidden,
    ])
  })

  it('can insert a product, which defaults to shown', async () => {
    const row = await asUser(SEED.admin, async (db) => {
      const { rows } = await db.query(
        `insert into public.products (name, price_paise, description, stock)
         values ('Lemon Pickle', 15050, 'Homemade', 8) returning *`,
      )
      return rows[0]
    })
    expect(row).toMatchObject({
      name: 'Lemon Pickle',
      price_paise: 15050,
      description: 'Homemade',
      photo_path: null,
      stock: 8,
      shown: true,
    })
    expect(Number(row.id)).toBeGreaterThan(SEED_PRODUCTS.hidden)
  })

  it('can update stock and shown', async () => {
    await asUser(SEED.admin, async (db) => {
      expect((await db.query('update public.products set stock = 0 where id = $1', [SEED_PRODUCTS.pickle])).rowCount).toBe(1)
      expect((await db.query('update public.products set shown = true where id = $1', [SEED_PRODUCTS.hidden])).rowCount).toBe(1)
    })
    expect(await product(SEED_PRODUCTS.pickle)).toMatchObject({ stock: 0 })
    expect(await product(SEED_PRODUCTS.hidden)).toMatchObject({ shown: true })
    expect(await visibleIds(SEED.meera)).toContain(SEED_PRODUCTS.hidden)
  })

  it('can delete a product', async () => {
    const res = await asUser(SEED.admin, (db) =>
      db.query('delete from public.products where id = $1', [SEED_PRODUCTS.hidden]),
    )
    expect(res.rowCount).toBe(1)
  })

  it('gets a check violation for negative stock or price', async () => {
    await expect(
      asUser(SEED.admin, (db) => db.query('update public.products set stock = -1')),
    ).rejects.toMatchObject({ code: '23514' })
    await expect(
      asUser(SEED.admin, (db) => db.query('update public.products set price_paise = -1')),
    ).rejects.toMatchObject({ code: '23514' })
    expect(await product(SEED_PRODUCTS.pickle)).toMatchObject({ stock: 20 })
  })

  it('cannot set a blank name', async () => {
    await expect(
      asUser(SEED.admin, (db) => db.query(`update public.products set name = '  '`)),
    ).rejects.toMatchObject({ code: '23514' })
  })
})

describe('updated_at', () => {
  it('moves forward on update and keeps created_at', async () => {
    await asAdminDb((db) =>
      db.query(
        `update public.products set created_at = now() - interval '1 day', updated_at = now() - interval '1 day'`,
      ),
    )
    const before = await product(SEED_PRODUCTS.pickle)
    await asUser(SEED.admin, (db) =>
      db.query('update public.products set stock = 5 where id = $1', [SEED_PRODUCTS.pickle]),
    )
    const after = await product(SEED_PRODUCTS.pickle)
    expect(after.updated_at.getTime()).toBeGreaterThan(before.updated_at.getTime())
    expect(after.created_at).toEqual(before.created_at)
  })
})

describe('product-photos storage', () => {
  const upload = (userId: string, name: string) =>
    asUser(userId, (db) =>
      db.query(
        `insert into storage.objects (bucket_id, name, owner) values ('product-photos', $1, $2)`,
        [name, userId],
      ),
    )

  it('is a public bucket', async () => {
    const { rows } = await asAdminDb((db) =>
      db.query(`select id, public from storage.buckets where id = 'product-photos'`),
    )
    expect(rows).toEqual([{ id: 'product-photos', public: true }])
  })

  it('lets the admin upload, replace and delete photos', async () => {
    await upload(SEED.admin, 'pickle.jpg')
    await asUser(SEED.admin, async (db) => {
      const upd = await db.query(
        `update storage.objects set name = 'pickle-2.jpg' where bucket_id = 'product-photos' and name = 'pickle.jpg'`,
      )
      expect(upd.rowCount).toBe(1)
      const del = await db.query(
        `delete from storage.objects where bucket_id = 'product-photos' and name = 'pickle-2.jpg'`,
      )
      expect(del.rowCount).toBe(1)
    })
  })

  it('does not let meera or anon upload', async () => {
    await expect(upload(SEED.meera, 'evil.jpg')).rejects.toMatchObject({ code: '42501' })
    await expect(
      asAnon((db) =>
        db.query(`insert into storage.objects (bucket_id, name) values ('product-photos', 'anon.jpg')`),
      ),
    ).rejects.toMatchObject({ code: '42501' })
  })

  // Photos are served to everyone through the public bucket URL, which does
  // not go through these policies; listing objects is for the admin only.
  it('lets only the admin list and change photos', async () => {
    await upload(SEED.admin, 'pickle.jpg')
    const list = (run: typeof asAnon) =>
      run(async (db) => {
        const { rows } = await db.query(
          `select name from storage.objects where bucket_id = 'product-photos'`,
        )
        return rows.map((r) => r.name)
      })
    expect(await list((fn) => asUser(SEED.admin, fn))).toEqual(['pickle.jpg'])
    expect(await list(asAnon)).toEqual([])
    expect(await list((fn) => asUser(SEED.meera, fn))).toEqual([])
    await asUser(SEED.meera, async (db) => {
      expect((await db.query(`update storage.objects set name = 'x.jpg'`)).rowCount).toBe(0)
      expect((await db.query('delete from storage.objects')).rowCount).toBe(0)
    })
    const { rows } = await asAdminDb((db) => db.query('select name from storage.objects'))
    expect(rows).toEqual([{ name: 'pickle.jpg' }])
  })

  it('does not let the admin write outside product-photos', async () => {
    await asAdminDb((db) =>
      db.query(`insert into storage.buckets (id, name, public) values ('other', 'other', false)`),
    )
    await expect(
      asUser(SEED.admin, (db) =>
        db.query(`insert into storage.objects (bucket_id, name) values ('other', 'x.jpg')`),
      ),
    ).rejects.toMatchObject({ code: '42501' })
  })
})
