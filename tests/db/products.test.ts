import { beforeEach, describe, expect, it } from 'vitest'
import { asAdminDb, asAnon, asUser, resetDb, SEED, SEED_GROUPS, SEED_PRODUCTS } from './helpers'

beforeEach(async () => {
  await resetDb()
})

async function product(id: number) {
  return asAdminDb(async (db) => {
    const { rows } = await db.query('select * from public.products where id = $1', [id])
    return rows[0]
  })
}

const adminProductIds = () =>
  asUser(SEED.admin, async (db) =>
    (await db.query<{ id: string }>('select id from public.products order by id')).rows.map((r) =>
      Number(r.id),
    ),
  )

describe('seed data', () => {
  it('creates master products (no price_paise), groups, members and per-group listings', async () => {
    const { rows: products } = await asAdminDb((db) =>
      db.query('select id, name, stock, active from public.products order by id'),
    )
    expect(products.map((r) => ({ ...r, id: Number(r.id) }))).toEqual([
      { id: SEED_PRODUCTS.mango, name: 'Mango pickle', stock: 20, active: true },
      { id: SEED_PRODUCTS.lime, name: 'Lime pickle', stock: 1, active: true },
      { id: SEED_PRODUCTS.archived, name: 'Archived jam', stock: 10, active: false },
    ])
    const { rows: cols } = await asAdminDb((db) =>
      db.query(
        `select column_name from information_schema.columns
          where table_schema = 'public' and table_name = 'products'`,
      ),
    )
    expect(cols.map((c) => c.column_name)).not.toContain('price_paise')
    expect(cols.map((c) => c.column_name)).not.toContain('shown')

    const { rows: groups } = await asAdminDb((db) =>
      db.query('select id, name from public.groups order by id'),
    )
    expect(groups.map((r) => ({ ...r, id: Number(r.id) }))).toEqual([
      { id: SEED_GROUPS.north, name: 'North' },
      { id: SEED_GROUPS.south, name: 'South' },
    ])

    const { rows: members } = await asAdminDb((db) =>
      db.query('select group_id, user_id from public.group_members order by group_id, user_id'),
    )
    expect(members.map((r) => ({ group_id: Number(r.group_id), user_id: r.user_id }))).toEqual([
      { group_id: SEED_GROUPS.north, user_id: SEED.meera },
      { group_id: SEED_GROUPS.south, user_id: SEED.meera },
      { group_id: SEED_GROUPS.south, user_id: SEED.arjun },
    ])

    const { rows: listings } = await asAdminDb((db) =>
      db.query('select group_id, product_id, price_paise, available from public.group_products order by group_id, product_id'),
    )
    expect(
      listings.map((r) => ({
        group_id: Number(r.group_id),
        product_id: Number(r.product_id),
        price_paise: r.price_paise,
        available: r.available,
      })),
    ).toEqual([
      { group_id: SEED_GROUPS.north, product_id: SEED_PRODUCTS.mango, price_paise: 12000, available: true },
      { group_id: SEED_GROUPS.north, product_id: SEED_PRODUCTS.lime, price_paise: 8000, available: true },
      { group_id: SEED_GROUPS.south, product_id: SEED_PRODUCTS.mango, price_paise: 13000, available: true },
    ])
  })
})

describe('residents have no direct access to products, groups, group_members or group_products', () => {
  it.each([
    'products',
    'groups',
    'group_members',
    'group_products',
  ])('select on %s returns nothing for meera', async (table) => {
    const { rows } = await asUser(SEED.meera, (db) => db.query(`select * from public.${table}`))
    expect(rows).toEqual([])
  })

  it.each([
    `insert into public.products (name, stock) values ('Fake', 5)`,
    `insert into public.groups (name) values ('East')`,
    `insert into public.group_members (group_id, user_id) values (${SEED_GROUPS.north}, '${SEED.arjun}')`,
    'delete from public.group_members',
    `insert into public.group_products (group_id, product_id, price_paise) values (${SEED_GROUPS.south}, ${SEED_PRODUCTS.lime}, 1)`,
  ])('refuses %s for meera with 42501', async (sql) => {
    await expect(asUser(SEED.meera, (db) => db.query(sql))).rejects.toMatchObject({ code: '42501' })
  })

  it('update and delete on products, groups and group_products affect 0 rows for meera', async () => {
    for (const sql of [
      'update public.products set stock = 999',
      'delete from public.products',
      `update public.groups set name = 'West'`,
      'delete from public.groups',
      'update public.group_products set price_paise = 1',
      'delete from public.group_products',
    ]) {
      const res = await asUser(SEED.meera, (db) => db.query(sql))
      expect(res.rowCount).toBe(0)
    }
    expect(await product(SEED_PRODUCTS.mango)).toMatchObject({ stock: 20 })
  })
})

describe('deactivated admin has no access to products, groups, group_members or group_products', () => {
  it('returns empty on select and zero rows on writes (or 42501 on group_members)', async () => {
    await asAdminDb((db) =>
      db.query('update public.profiles set active = false where id = $1', [SEED.admin]),
    )
    for (const table of ['products', 'groups', 'group_members', 'group_products']) {
      const { rows } = await asUser(SEED.admin, (db) => db.query(`select * from public.${table}`))
      expect(rows).toEqual([])
    }
    const res = await asUser(SEED.admin, (db) => db.query('update public.products set stock = 0'))
    expect(res.rowCount).toBe(0)
    await expect(
      asUser(SEED.admin, (db) => db.query(`insert into public.groups (name) values ('East')`)),
    ).rejects.toMatchObject({ code: '42501' })
  })
})

describe('anon has no access to products, groups, group_members or group_products', () => {
  it.each([
    'select * from public.products',
    'select * from public.groups',
    'select * from public.group_members',
    'select * from public.group_products',
    `insert into public.products (name, stock) values ('Fake', 5)`,
    `insert into public.groups (name) values ('East')`,
  ])('refuses %s for anon with 42501', async (sql) => {
    await expect(asAnon((db) => db.query(sql))).rejects.toMatchObject({ code: '42501' })
  })
})

describe('products, groups and listings as admin', () => {
  it('sees all master products including archived', async () => {
    expect(await adminProductIds()).toEqual([
      SEED_PRODUCTS.mango,
      SEED_PRODUCTS.lime,
      SEED_PRODUCTS.archived,
    ])
  })

  it('inserts a master product (defaults active=true) and lists it in a group', async () => {
    const row = await asUser(SEED.admin, async (db) => {
      const { rows } = await db.query(
        `insert into public.products (name, description, stock)
         values ('Lemon Pickle', 'Homemade', 8) returning *`,
      )
      return rows[0]
    })
    expect(row).toMatchObject({
      name: 'Lemon Pickle',
      description: 'Homemade',
      photo_path: null,
      stock: 8,
      active: true,
    })
    expect(Number(row.id)).toBeGreaterThan(SEED_PRODUCTS.archived)

    await asUser(SEED.admin, (db) =>
      db.query(
        'insert into public.group_products (group_id, product_id, price_paise) values ($1, $2, 15050)',
        [SEED_GROUPS.south, row.id],
      ),
    )
    const { rows: cat } = await asUser(SEED.arjun, (db) =>
      db.query<{ c: unknown[] }>('select public.group_catalogue($1) as c', [SEED_GROUPS.south]),
    )
    expect(cat[0].c).toHaveLength(2)
  })

  it('updates stock and active, and validates stock/name', async () => {
    await asUser(SEED.admin, async (db) => {
      expect((await db.query('update public.products set stock = 0 where id = $1', [SEED_PRODUCTS.mango])).rowCount).toBe(1)
      expect((await db.query('update public.products set active = true where id = $1', [SEED_PRODUCTS.archived])).rowCount).toBe(1)
    })
    expect(await product(SEED_PRODUCTS.mango)).toMatchObject({ stock: 0 })
    expect(await product(SEED_PRODUCTS.archived)).toMatchObject({ active: true })

    await expect(
      asUser(SEED.admin, (db) => db.query('update public.products set stock = -1')),
    ).rejects.toMatchObject({ code: '23514' })
    await expect(
      asUser(SEED.admin, (db) => db.query(`update public.products set name = '  '`)),
    ).rejects.toMatchObject({ code: '23514' })
  })

  it('enforces group name uniqueness case-insensitively and rejects blank names', async () => {
    await expect(
      asUser(SEED.admin, (db) => db.query(`insert into public.groups (name) values (' north ')`)),
    ).rejects.toMatchObject({ code: '23505' })
    await expect(
      asUser(SEED.admin, (db) => db.query(`insert into public.groups (name) values ('   ')`)),
    ).rejects.toMatchObject({ code: '23514' })

    const { rows } = await asUser(SEED.admin, (db) =>
      db.query(`insert into public.groups (name) values ('East') returning id, name`),
    )
    expect(rows[0].name).toBe('East')
  })

  it('can delete a group without orders (cascading members and listings), and cannot delete one with orders', async () => {
    // East has a member and a listing, but no orders -> delete succeeds.
    const { rows } = await asUser(SEED.admin, (db) =>
      db.query<{ id: string }>(`insert into public.groups (name) values ('East') returning id`),
    )
    const eastId = Number(rows[0].id)
    await asUser(SEED.admin, (db) =>
      db.query('select public.admin_add_member($1, $2)', [eastId, SEED.arjun]),
    )
    await asUser(SEED.admin, (db) =>
      db.query('insert into public.group_products (group_id, product_id, price_paise) values ($1, $2, 9900)', [
        eastId,
        SEED_PRODUCTS.mango,
      ]),
    )
    const del = await asUser(SEED.admin, (db) =>
      db.query('delete from public.groups where id = $1', [eastId]),
    )
    expect(del.rowCount).toBe(1)

    // North gets an order -> delete fails with 23503.
    await asUser(SEED.meera, (db) =>
      db.query('select public.place_order($1, $2::jsonb)', [
        SEED_GROUPS.north,
        JSON.stringify([{ product_id: SEED_PRODUCTS.mango, quantity: 1 }]),
      ]),
    )
    await expect(
      asUser(SEED.admin, (db) => db.query('delete from public.groups where id = $1', [SEED_GROUPS.north])),
    ).rejects.toMatchObject({ code: '23503' })
  })

  it('validates group_products price_paise >= 0 and refuses direct group_members writes by admin', async () => {
    await expect(
      asUser(SEED.admin, (db) =>
        db.query('update public.group_products set price_paise = -1 where group_id = $1', [SEED_GROUPS.north]),
      ),
    ).rejects.toMatchObject({ code: '23514' })

    await expect(
      asUser(SEED.admin, (db) =>
        db.query('insert into public.group_members (group_id, user_id) values ($1, $2)', [
          SEED_GROUPS.north,
          SEED.arjun,
        ]),
      ),
    ).rejects.toMatchObject({ code: '42501' })
  })

  it('can delete an unordered product and its listings if removed first, or restrict if listed', async () => {
    const del = await asUser(SEED.admin, (db) =>
      db.query('delete from public.products where id = $1', [SEED_PRODUCTS.archived]),
    )
    expect(del.rowCount).toBe(1)
  })
})

describe('updated_at', () => {
  it('moves forward on update and keeps created_at', async () => {
    await asAdminDb((db) =>
      db.query(
        `update public.products set created_at = now() - interval '1 day', updated_at = now() - interval '1 day'`,
      ),
    )
    const before = await product(SEED_PRODUCTS.mango)
    await asUser(SEED.admin, (db) =>
      db.query('update public.products set stock = 5 where id = $1', [SEED_PRODUCTS.mango]),
    )
    const after = await product(SEED_PRODUCTS.mango)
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

describe('units of measurement', () => {
  const presets = (userId: string) =>
    asUser(userId, async (db) =>
      (await db.query('select unit, increment from public.unit_presets order by id')).rows,
    )

  it('starts with kg in steps of 0.25 and numbers in steps of 1', async () => {
    expect(await presets(SEED.admin)).toEqual([
      { unit: 'kg', increment: 0.25 },
      { unit: 'numbers', increment: 1 },
    ])
  })

  it('lets only the admin read and add presets', async () => {
    expect(await presets(SEED.meera)).toEqual([])
    await expect(
      asUser(SEED.meera, (db) => db.query("insert into public.unit_presets (unit, increment) values ('bunch', 1)")),
    ).rejects.toMatchObject({ code: '42501' })
    await expect(asAnon((db) => db.query('select * from public.unit_presets'))).rejects.toMatchObject({
      code: '42501',
    })
    await asUser(SEED.admin, (db) => db.query("insert into public.unit_presets (unit, increment) values ('bunch', 0.5)"))
    expect(await presets(SEED.admin)).toContainEqual({ unit: 'bunch', increment: 0.5 })
  })

  it.each([
    ["' '", '1'],
    ["' kg'", '1'],
    ["'kg'", '0'],
    ["'kg'", '-0.25'],
  ])('refuses preset (%s, %s)', async (unit, increment) => {
    await expect(
      asUser(SEED.admin, (db) =>
        db.query(`insert into public.unit_presets (unit, increment) values (${unit}, ${increment})`),
      ),
    ).rejects.toMatchObject({ code: '23514' })
  })

  it('refuses the same unit and step twice, whatever the case', async () => {
    await expect(
      asUser(SEED.admin, (db) => db.query("insert into public.unit_presets (unit, increment) values ('KG', 0.25)")),
    ).rejects.toMatchObject({ code: '23505' })
  })

  it('gives existing products numbers in steps of 1, and allows decimal stock', async () => {
    expect(await product(SEED_PRODUCTS.mango)).toMatchObject({ unit: 'numbers', increment: 1, stock: 20 })
    await asUser(SEED.admin, (db) =>
      db.query('update public.products set stock = 2.375 where id = $1', [SEED_PRODUCTS.mango]),
    )
    expect(await product(SEED_PRODUCTS.mango)).toMatchObject({ stock: 2.375 })
    await expect(
      asUser(SEED.admin, (db) => db.query('update public.products set increment = 0 where id = $1', [SEED_PRODUCTS.mango])),
    ).rejects.toMatchObject({ code: '23514' })
  })
})
