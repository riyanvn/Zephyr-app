import { beforeEach, describe, expect, it } from 'vitest'
import { asAdminDb, asAnon, asUser, resetDb, SEED, SEED_PHONES, signUpUser } from './helpers'
import { phoneToEmail } from '../../src/lib/auth'
import { PHONE_CASES } from '../phone-cases'

beforeEach(async () => {
  await resetDb()
})

// supabase.auth.signUp({ email: phoneToEmail(phone), password, options: { data } })
function signUp(phone: string, full_name: string, extra: Record<string, unknown> = {}) {
  return signUpUser(phoneToEmail(phone), 'pass-123', { phone, full_name, ...extra })
}

async function profile(id: string) {
  return asAdminDb(async (db) => {
    const { rows } = await db.query('select * from public.profiles where id = $1', [id])
    return rows[0]
  })
}

describe('normalize_phone (same table as normalizePhone in tests/unit/helpers.test.ts)', () => {
  it.each(PHONE_CASES)('normalize_phone(%j) is %j', async (input, expected) => {
    const { rows } = await asAnon((db) => db.query('select public.normalize_phone($1) as v', [input]))
    expect(rows[0].v).toBe(expected)
  })

  it('is null for null', async () => {
    const { rows } = await asAdminDb((db) => db.query('select public.normalize_phone(null) as v'))
    expect(rows[0].v).toBeNull()
  })
})

describe('sign-up trigger', () => {
  it('stores the phone as 10 digits, the name trimmed, and no address', async () => {
    const id = await signUpUser('9876543210@residents.invalid', 'pass-123', {
      phone: '+91 98765-43210',
      full_name: ' Neha S ',
    })
    expect(await profile(id)).toMatchObject({
      phone: '9876543210',
      full_name: 'Neha S',
      address: null,
      role: 'resident',
      active: true,
      signup_dismissed: false,
    })
  })

  it('stores the address trimmed; a blank address is null', async () => {
    const a = await signUp('9876543210', 'Neha S', { address: '  12 Lake Road  ' })
    expect(await profile(a)).toMatchObject({ address: '12 Lake Road' })
    const b = await signUp('9876543211', 'Ravi K', { address: '   ' })
    expect(await profile(b)).toMatchObject({ address: null })
  })

  it('has no username or apartment column', async () => {
    const row = await profile(SEED.meera)
    expect(row).not.toHaveProperty('username')
    expect(row).not.toHaveProperty('apartment')
  })

  it.each([['12345'], ['5876543210'], ['']])('rejects the phone %j with invalid_phone', async (phone) => {
    await expect(
      signUpUser(`${phone}@residents.invalid`, 'pass-123', { phone, full_name: 'Bad' }),
    ).rejects.toThrow(/invalid_phone/)
  })

  it('rejects a missing phone', async () => {
    await expect(
      signUpUser('9876543210@residents.invalid', 'pass-123', { full_name: 'No Phone' }),
    ).rejects.toThrow(/invalid_phone/)
  })

  it('rejects a blank full name', async () => {
    await expect(signUp('9876543210', '   ')).rejects.toThrow(/full name/)
  })

  it('always creates a resident, even if the metadata asks for admin', async () => {
    const id = await signUp('9876543210', 'Sneaky', { role: 'admin', active: false })
    expect(await profile(id)).toMatchObject({ role: 'resident', active: true })
  })

  it('refuses a phone already taken, typed in another format', async () => {
    // The client builds the same email for '+91 90000 00002', so auth.users'
    // unique email refuses it first.
    await expect(signUp('+91 90000 00002', 'Other Meera')).rejects.toThrow(/users_email_key/)

    // Mid phone change the profile moves first and the auth email follows
    // (0005_accounts.sql). In that gap the email is free but the profile
    // check still refuses the phone.
    await asUser(SEED.admin, (db) =>
      db.query(`select public.admin_set_phone($1, '9123456789')`, [SEED.meera]),
    )
    await expect(signUp('0 91234 56789', 'Other Meera')).rejects.toThrow(/phone_taken/)

    const { rows } = await asAdminDb((db) =>
      db.query(`select count(*)::int as n from public.profiles where phone = '9123456789'`),
    )
    expect(rows[0].n).toBe(1)
  })

  it('rejects an email that is not the internal email of the phone', async () => {
    await expect(
      signUpUser('someone@example.com', 'pass-123', { phone: '9876543210', full_name: 'Some One' }),
    ).rejects.toThrow(/email/)
    await expect(
      signUpUser('9876543211@residents.invalid', 'pass-123', {
        phone: '9876543210',
        full_name: 'Some One',
      }),
    ).rejects.toThrow(/email/)
  })

  it('deletes the profile when the auth user is deleted', async () => {
    await asAdminDb((db) => db.query('delete from auth.users where id = $1', [SEED.arjun]))
    expect(await profile(SEED.arjun)).toBeUndefined()
  })
})

describe('phone_available', () => {
  it('accepts any format, is false for invalid input, and is callable by anon', async () => {
    const rows = await asAnon(async (db) => {
      const { rows } = await db.query(
        `select public.phone_available('9000000002') as meera,
                public.phone_available('+91 90000-00002') as spaced,
                public.phone_available('9876543210') as free,
                public.phone_available('12345') as invalid,
                public.phone_available(null) as missing`,
      )
      return rows[0]
    })
    expect(rows).toEqual({ meera: false, spaced: false, free: true, invalid: false, missing: false })
  })

  it('is callable by a signed-in user', async () => {
    const { rows } = await asUser(SEED.meera, (db) =>
      db.query(`select public.phone_available('9876543210') as v`),
    )
    expect(rows[0].v).toBe(true)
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

  it('does not let a resident change their role, phone or address', async () => {
    for (const sql of [
      `update public.profiles set role = 'admin'`,
      `update public.profiles set phone = '9123456789'`,
      `update public.profiles set address = 'Elsewhere'`,
    ]) {
      // UPDATE is revoked from authenticated, so this is a permission error
      // rather than a silent 0-row update. Either way nothing may change.
      await expect(asUser(SEED.meera, (db) => db.query(sql))).rejects.toMatchObject({
        code: '42501',
      })
    }
    expect(await profile(SEED.meera)).toMatchObject({ role: 'resident', phone: SEED_PHONES.meera })
  })

  it('does not let a resident insert or delete profiles', async () => {
    await expect(
      asUser(SEED.meera, (db) =>
        db.query(
          `insert into public.profiles (id, full_name, phone)
           values ($1, 'Ghost', '9123456789')`,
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
  it('creates admin, meera and arjun with the expected phones and roles', async () => {
    const { rows } = await asAdminDb((db) =>
      db.query(`select id, full_name, phone, role from public.profiles order by phone`),
    )
    expect(rows).toEqual([
      { id: SEED.admin, full_name: 'Admin', phone: '9000000001', role: 'admin' },
      { id: SEED.meera, full_name: 'Meera Nair', phone: '9000000002', role: 'resident' },
      { id: SEED.arjun, full_name: 'Arjun Rao', phone: '9000000003', role: 'resident' },
    ])
    expect(SEED_PHONES).toEqual({ admin: '9000000001', meera: '9000000002', arjun: '9000000003' })
  })
})
