import { beforeEach, describe, expect, it } from 'vitest'
import { asAdminDb, asAnon, asUser, migrate, resetDb, SEED, signUpUser } from './helpers'

const signUp = (phone: string, username: unknown, full_name = 'Zara K') =>
  signUpUser(`${phone}@residents.invalid`, 'pass-123', { phone, full_name, username })

const usernameOf = async (id: string) =>
  (await asAdminDb((db) => db.query('select username from public.profiles where id = $1', [id]))).rows[0].username

const available = (username: string | null) =>
  asAnon(async (db) => (await db.query('select public.username_available($1) as ok', [username])).rows[0].ok)

const setUsername = (caller: string, userId: string, username: string) =>
  asUser(caller, async (db) =>
    (await db.query('select public.admin_set_username($1, $2) as u', [userId, username])).rows[0].u,
  )

const p0001 = (message: string) => ({ code: 'P0001', message })

describe('usernames', () => {
  beforeEach(async () => {
    await resetDb()
  })

  it('gives the seed users usernames', async () => {
    expect(await Promise.all([SEED.admin, SEED.meera, SEED.arjun].map(usernameOf))).toEqual([
      'admin',
      'meera',
      'arjun',
    ])
  })

  it('stores the username from sign-up trimmed and lowercased', async () => {
    const id = await signUp('9876543210', '  Zara.K-7_ ')
    expect(await usernameOf(id)).toBe('zara.k-7_')
  })

  it.each([undefined, '', 'a', 'has space', '_zara', 'zara@x', '9876543210', '98765-43210', 'x'.repeat(31)])(
    'refuses sign-up with username %j',
    async (username) => {
      await expect(signUp('9876543210', username === undefined ? null : username)).rejects.toThrow(/invalid_username/)
    },
  )

  it('refuses a taken username in any case, and says which field clashed', async () => {
    await expect(signUp('9876543210', 'MEERA')).rejects.toThrow(/username_taken/)
    await expect(signUp('9876543210', 'zara')).resolves.toBeTruthy()
  })

  it('username_available answers anyone', async () => {
    expect(await available('zara')).toBe(true)
    expect(await available(' Meera ')).toBe(false)
    expect(await available('9876543210')).toBe(false)
    expect(await available(null)).toBe(false)
  })

  it('does not offer a way to look up the phone or email behind a username', async () => {
    const { rows } = await asAdminDb((db) =>
      db.query("select proname from pg_proc where pronamespace = 'public'::regnamespace and proname like 'resolve%'"),
    )
    expect(rows).toEqual([])
  })

  it('lets only an admin change a username', async () => {
    await expect(setUsername(SEED.meera, SEED.meera, 'meera2')).rejects.toMatchObject(p0001('not_admin'))
    expect(await setUsername(SEED.admin, SEED.meera, ' Meera2 ')).toBe('meera2')
    expect(await usernameOf(SEED.meera)).toBe('meera2')
    await expect(setUsername(SEED.admin, SEED.meera, 'ARJUN')).rejects.toMatchObject(p0001('username_taken'))
    await expect(setUsername(SEED.admin, SEED.meera, 'no')).resolves.toBe('no')
    await expect(setUsername(SEED.admin, SEED.meera, '12345')).rejects.toMatchObject(p0001('invalid_username'))
    await expect(
      setUsername(SEED.admin, '00000000-0000-4000-8000-00000000dead', 'ghost'),
    ).rejects.toMatchObject(p0001('profile_not_found'))
  })
})

// The live database already has profiles: 0008 must name them all without failing.
describe('0008 on existing profiles', () => {
  it('derives a username from the name, and falls back when it clashes or cannot be one', async () => {
    await resetDb('0008')
    const people = [
      ['9000000011', 'Riyan'],
      ['9000000012', 'Riyan'],
      ['9000000013', 'Meera Nair'],
      ['9000000014', '123'],
      ['9000000015', 'z'],
    ]
    const ids: string[] = []
    for (const [phone, full_name] of people) {
      ids.push(await signUpUser(`${phone}@residents.invalid`, 'pass-123', { phone, full_name }))
    }
    await migrate('0008')
    const names = await Promise.all(ids.map(usernameOf))
    expect(names[0]).toBe('riyan')
    expect(names[2]).toBe('meeranair')
    for (const i of [1, 3, 4]) expect(names[i]).toMatch(/^user_[0-9a-f]{8}$/)
    expect(new Set(names).size).toBe(names.length)
  })
})
