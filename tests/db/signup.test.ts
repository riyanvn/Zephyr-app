// Stands in for tests/integration/signup.test.ts, which needs a real GoTrue.
// Each test does in SQL what GoTrue does for the client call named in it.
import { beforeEach, describe, expect, it } from 'vitest'
import { asUser, checkPassword, resetDb, SEED, SEED_PASSWORD, SEED_PHONES, signUpUser } from './helpers'
import { phoneToEmail } from '../../src/lib/auth'

beforeEach(async () => {
  await resetDb()
})

// supabase.auth.signUp({ email: phoneToEmail(phone), password, options: { data } })
const signUp = (phone: string, password: string, full_name: string, address?: string) =>
  signUpUser(phoneToEmail(phone), password, { phone, full_name, address })

describe('sign-up contract', () => {
  it('signs up zara with "98765 43210" and logs her in with the phone typed differently', async () => {
    const id = await signUp('98765 43210', 'pass-123', 'Zara K', '7C, Lake View')

    // signInWithPassword({ email: phoneToEmail('+91 98765-43210'), password })
    expect(await checkPassword(phoneToEmail('+91 98765-43210'), 'pass-123')).toBe(id)
    expect(await checkPassword(phoneToEmail('9876543210'), 'wrong-pass')).toBeNull()

    // from('profiles').select('*') as zara
    const rows = await asUser(id, async (db) => (await db.query('select * from public.profiles')).rows)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      id,
      phone: '9876543210',
      full_name: 'Zara K',
      address: '7C, Lake View',
      role: 'resident',
    })
  })

  it('refuses a second sign-up with the same phone in another format', async () => {
    await signUp('98765 43210', 'pass-123', 'Zara K')
    await expect(signUp('09876543210', 'pass-456', 'Zara Two')).rejects.toThrow(
      /users_email_key|phone_taken|duplicate/,
    )
  })

  it('lets the seed users log in by phone with the seed password', async () => {
    for (const [name, id] of Object.entries(SEED)) {
      const phone = SEED_PHONES[name as keyof typeof SEED_PHONES]
      expect(await checkPassword(phoneToEmail(phone), SEED_PASSWORD)).toBe(id)
    }
  })
})
