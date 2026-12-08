import { beforeEach, describe, expect, it } from 'vitest'
import { asAdminDb, asAnon, asUser, resetDb, SEED, signUpUser } from './helpers'
import { usernameToEmail } from '../../src/lib/auth'

beforeEach(async () => {
  await resetDb()
})

function signUp(username: string, full_name: string, apartment: string) {
  return signUpUser(usernameToEmail(username), 'pass-123', { username, full_name, apartment })
}

async function profile(id: string) {
  return asAdminDb(async (db) => {
    const { rows } = await db.query('select * from public.profiles where id = $1', [id])
    return rows[0]
  })
}

describe('normalize_apartment', () => {
  it('uppercases and strips spaces and hyphens', async () => {
    const { rows } = await asAdminDb((db) =>
      db.query(`select public.normalize_apartment('4 b') as a,
                       public.normalize_apartment('a-102') as b,
                       public.normalize_apartment('4-B') as c`),
    )
    expect(rows[0]).toEqual({ a: '4B', b: 'A102', c: '4B' })
  })
})

describe('sign-up trigger', () => {
  it('stores the username trimmed and lowercase', async () => {
    const id = await signUpUser('neha@residents.invalid', 'pass-123', {
      username: ' Neha ',
      full_name: 'Neha S',
      apartment: '3 c',
    })
    expect(await profile(id)).toMatchObject({
      username: 'neha',
      full_name: 'Neha S',
      apartment: '3C',
      role: 'resident',
      active: true,
    })
  })

  it('rejects an invalid username', async () => {
    await expect(signUp('me', 'Me', '1A')).rejects.toThrow(/username/)
    await expect(signUp('bad name', 'Bad', '1A')).rejects.toThrow(/username/)
    await expect(signUp('a'.repeat(21), 'Long', '1A')).rejects.toThrow(/username/)
  })

  it('rejects a missing username', async () => {
    await expect(
      signUpUser('nobody@residents.invalid', 'pass-123', { full_name: 'No One', apartment: '1A' }),
    ).rejects.toThrow(/username/)
  })

  it('rejects an empty full name', async () => {
    await expect(signUp('neha', '   ', '1A')).rejects.toThrow(/full name/)
  })

  it('rejects an apartment that is empty after normalising', async () => {
    await expect(signUp('neha', 'Neha S', '  - ')).rejects.toThrow(/apartment/)
  })

  it('always creates a resident, even if the metadata asks for admin', async () => {
    const id = await signUpUser(usernameToEmail('sneaky'), 'pass-123', {
      username: 'sneaky',
      full_name: 'Sneaky',
      apartment: '5A',
      role: 'admin',
      active: false,
    })
    expect(await profile(id)).toMatchObject({ role: 'resident', active: true })
  })

  it('rejects a username that differs from a taken one only by case or spaces', async () => {
    // meera is in the seed. The client builds the same email for ' Meera ', so
    // auth.users' unique email refuses it first.
    await expect(signUp(' Meera ', 'Other Meera', '9A')).rejects.toThrow(/users_email_key/)

    // Mid username change the profile moves first and the auth email follows
    // (0005_accounts.sql). In that gap the email is free but the profile
    // check still refuses the username.
    await asUser(SEED.admin, (db) =>
      db.query(`select public.admin_set_username($1, 'meera_s')`, [SEED.meera]),
    )
    await expect(signUp(' Meera_S ', 'Other Meera', '9A')).rejects.toThrow(/username_taken/)

    const { rows } = await asAdminDb((db) =>
      db.query(`select count(*)::int as n from public.profiles where username = 'meera_s'`),
    )
    expect(rows[0].n).toBe(1)
  })

  it('rejects an email that is not the internal email of the username', async () => {
    await expect(
      signUpUser('someone@example.com', 'pass-123', {
        username: 'someone',
        full_name: 'Some One',
        apartment: '1A',
      }),
    ).rejects.toThrow(/email/)
  })

  it('deletes the profile when the auth user is deleted', async () => {
    await asAdminDb((db) => db.query('delete from auth.users where id = $1', [SEED.arjun]))
    expect(await profile(SEED.arjun)).toBeUndefined()
  })
})

describe('username_available', () => {
  it('is case- and space-insensitive and callable by anon', async () => {
    const rows = await asAnon(async (db) => {
      const { rows } = await db.query(
        `select public.username_available('MEERA') as meera,
                public.username_available(' meera ') as spaced,
                public.username_available('newbie') as newbie,
                public.username_available('no') as invalid`,
      )
      return rows[0]
    })
    expect(rows).toEqual({ meera: false, spaced: false, newbie: true, invalid: false })
  })
})

describe('is_admin', () => {
  const isAdmin = (id: string) =>
    asUser(id, async (db) => (await db.query('select public.is_admin() as v')).rows[0].v)

  it('is true only for an active admin', async () => {
    expect(await isAdmin(SEED.admin)).toBe(true)
    expect(await isAdmin(SEED.meera)).toBe(false)
    await asAdminDb((db) =>
      db.query('update public.profiles set active = false where id = $1', [SEED.admin]),
    )
    expect(await isAdmin(SEED.admin)).toBe(false)
  })

  it('is false for anon', async () => {
    const v = await asAnon(async (db) => (await db.query('select public.is_admin() as v')).rows[0].v)
    expect(v).toBe(false)
  })
})

describe('profiles RLS', () => {
  const count = (id: string) =>
    asUser(id, async (db) => (await db.query('select count(*)::int as n from public.profiles')).rows[0].n)

  it('shows a resident only their own row', async () => {
    expect(await count(SEED.meera)).toBe(1)
    const rows = await asUser(SEED.meera, async (db) => (await db.query('select id from public.profiles')).rows)
    expect(rows).toEqual([{ id: SEED.meera }])
  })

  it('shows the admin every row', async () => {
    expect(await count(SEED.admin)).toBe(3)
  })

  it('shows anon nothing', async () => {
    await expect(asAnon((db) => db.query('select * from public.profiles'))).rejects.toMatchObject({
      code: '42501',
    })
  })

  it('does not let a resident change their role or apartment', async () => {
    for (const sql of [
      `update public.profiles set role = 'admin'`,
      `update public.profiles set apartment = '9Z'`,
    ]) {
      // UPDATE is revoked from authenticated, so this is a permission error
      // rather than a silent 0-row update. Either way nothing may change.
      await expect(asUser(SEED.meera, (db) => db.query(sql))).rejects.toMatchObject({
        code: '42501',
      })
    }
    expect(await profile(SEED.meera)).toMatchObject({ role: 'resident', apartment: '4B' })
  })

  it('does not let a resident insert or delete profiles', async () => {
    await expect(
      asUser(SEED.meera, (db) =>
        db.query(
          `insert into public.profiles (id, username, full_name, apartment)
           values ($1, 'ghost', 'Ghost', '1A')`,
          [SEED.meera],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' })
    await expect(
      asUser(SEED.meera, (db) => db.query('delete from public.profiles')),
    ).rejects.toMatchObject({ code: '42501' })
    expect(await profile(SEED.meera)).toBeDefined()
  })
})

describe('seed', () => {
  it('creates admin, meera and arjun with the expected profiles', async () => {
    const { rows } = await asAdminDb((db) =>
      db.query(`select id, username, apartment, role from public.profiles order by username`),
    )
    expect(rows).toEqual([
      { id: SEED.admin, username: 'admin', apartment: expect.any(String), role: 'admin' },
      { id: SEED.arjun, username: 'arjun', apartment: '2A', role: 'resident' },
      { id: SEED.meera, username: 'meera', apartment: '4B', role: 'resident' },
    ])
  })
})
