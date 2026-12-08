// Stands in for tests/integration/signup.test.ts, which needs a real GoTrue.
// Each test does in SQL what GoTrue does for the client call named in it.
import { beforeEach, describe, expect, it } from 'vitest'
import { asUser, checkPassword, resetDb, SEED, SEED_PASSWORD, signUpUser } from './helpers'
import { usernameToEmail } from '../../src/lib/auth'

beforeEach(async () => {
  await resetDb()
})

// supabase.auth.signUp({ email: usernameToEmail(u), password, options: { data } })
const signUp = (username: string, password: string, full_name: string, apartment: string) =>
  signUpUser(usernameToEmail(username), password, { username, full_name, apartment })

describe('sign-up contract', () => {
  it('signs up zara with apartment "7 c" and stores 7C', async () => {
    const id = await signUp('zara', 'pass-123', 'Zara K', '7 c')

    // signInWithPassword({ email: usernameToEmail('ZARA'), password })
    expect(await checkPassword(usernameToEmail('ZARA'), 'pass-123')).toBe(id)
    expect(await checkPassword(usernameToEmail('zara'), 'wrong-pass')).toBeNull()

    // from('profiles').select('*') as zara
    const rows = await asUser(id, async (db) => (await db.query('select * from public.profiles')).rows)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id, username: 'zara', full_name: 'Zara K', apartment: '7C', role: 'resident' })
  })

  it('refuses a second sign-up as "Zara"', async () => {
    await signUp('zara', 'pass-123', 'Zara K', '7 c')
    await expect(signUp('Zara', 'pass-456', 'Zara Two', '8A')).rejects.toThrow(
      /users_email_key|username_taken|duplicate/,
    )
  })

  it('lets the seed users log in with the seed password', async () => {
    for (const [username, id] of Object.entries(SEED)) {
      expect(await checkPassword(usernameToEmail(username), SEED_PASSWORD)).toBe(id)
    }
  })
})
