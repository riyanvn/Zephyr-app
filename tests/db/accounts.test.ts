import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { asAdminDb, asAnon, asUser, resetDb, SEED, SEED_GROUPS, SEED_PHONES, SEED_PRODUCTS } from './helpers'
import { closeSessions, race, session, waitUntilBlocked } from './race'

const p0001 = (message: string) => ({ code: 'P0001', message })

/** Calls public.<fn>(...args) as userId (the admin unless given) and returns the single value. */
async function call(fn: string, args: unknown[], userId: string = SEED.admin): Promise<unknown> {
  return asUser(userId, async (db) => {
    const { rows } = await db.query(
      `select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as result`,
      args,
    )
    return rows[0].result
  })
}

const setPhone = (id: string, phone: string | null, by?: string) =>
  call('admin_set_phone', [id, phone], by)
const setActive = (id: string, active: boolean | null, by?: string) =>
  call('admin_set_active', [id, active], by)
const setRole = (id: string, role: string, by?: string) => call('admin_set_role', [id, role], by)

async function profile(id: string) {
  const { rows } = await asAdminDb((db) =>
    db.query('select phone, role, active from public.profiles where id = $1', [id]),
  )
  return rows[0]
}

async function authEmail(id: string): Promise<string> {
  const { rows } = await asAdminDb((db) =>
    db.query<{ email: string }>('select email from auth.users where id = $1', [id]),
  )
  return rows[0].email
}

const activeAdmins = async () => {
  const { rows } = await asAdminDb((db) =>
    db.query(`select id from public.profiles where role = 'admin' and active order by id`),
  )
  return rows.map((r) => r.id)
}

beforeEach(async () => {
  await resetDb()
})

afterEach(async () => {
  await closeSessions()
})

describe('not_admin', () => {
  it('residents cannot call either function', async () => {
    await expect(setPhone(SEED.arjun, '9123456789', SEED.meera)).rejects.toMatchObject(
      p0001('not_admin'),
    )
    await expect(setPhone(SEED.meera, '9123456789', SEED.meera)).rejects.toMatchObject(
      p0001('not_admin'),
    )
    await expect(setActive(SEED.arjun, false, SEED.meera)).rejects.toMatchObject(p0001('not_admin'))
    await expect(setActive(SEED.meera, true, SEED.meera)).rejects.toMatchObject(p0001('not_admin'))
    expect(await profile(SEED.arjun)).toMatchObject({ phone: SEED_PHONES.arjun, active: true })
    expect(await profile(SEED.meera)).toMatchObject({ phone: SEED_PHONES.meera })
  })

  it('an inactive admin cannot call them', async () => {
    await setRole(SEED.arjun, 'admin')
    await setActive(SEED.arjun, false)
    await expect(setPhone(SEED.meera, '9123456789', SEED.arjun)).rejects.toMatchObject(
      p0001('not_admin'),
    )
    await expect(setActive(SEED.arjun, true, SEED.arjun)).rejects.toMatchObject(p0001('not_admin'))
  })

  it('anon has no execute grant', async () => {
    await expect(
      asAnon((db) => db.query('select public.admin_set_phone($1, $2)', [SEED.meera, '9123456789'])),
    ).rejects.toMatchObject({ code: '42501' })
    await expect(
      asAnon((db) => db.query('select public.admin_set_active($1, false)', [SEED.meera])),
    ).rejects.toMatchObject({ code: '42501' })
  })
})

describe('admin_set_phone', () => {
  it('normalises, stores and returns the new phone', async () => {
    expect(await setPhone(SEED.meera, '+91 91234-56789')).toBe('9123456789')
    expect(await profile(SEED.meera)).toMatchObject({ phone: '9123456789' })
  })

  it('does not touch the auth email (the Edge Function does that next)', async () => {
    await setPhone(SEED.meera, '9123456789')
    expect(await authEmail(SEED.meera)).toBe('9000000002@residents.invalid')
  })

  it.each([['12345'], ['5876543210'], ['+1 9876543210'], [''], [null]])(
    'refuses %j with invalid_phone',
    async (phone) => {
      await expect(setPhone(SEED.meera, phone)).rejects.toMatchObject(p0001('invalid_phone'))
      expect(await profile(SEED.meera)).toMatchObject({ phone: SEED_PHONES.meera })
    },
  )

  it('refuses a taken phone in any format', async () => {
    await expect(setPhone(SEED.meera, '9000000003')).rejects.toMatchObject(p0001('phone_taken'))
    await expect(setPhone(SEED.meera, '+91 90000 00003')).rejects.toMatchObject(p0001('phone_taken'))
    expect(await profile(SEED.meera)).toMatchObject({ phone: SEED_PHONES.meera })
  })

  it('setting the current phone again is allowed', async () => {
    expect(await setPhone(SEED.meera, '0 90000 00002')).toBe('9000000002')
  })

  it('refuses a missing profile', async () => {
    await expect(
      setPhone('b0000000-0000-4000-8000-000000000009', '9123456789'),
    ).rejects.toMatchObject(p0001('profile_not_found'))
  })
})

describe('admin_set_active', () => {
  it('deactivates and reactivates a resident', async () => {
    await setActive(SEED.arjun, false)
    expect(await profile(SEED.arjun)).toMatchObject({ active: false })
    await setActive(SEED.arjun, true)
    expect(await profile(SEED.arjun)).toMatchObject({ active: true })
  })

  it('a deactivated resident with a live session cannot place an order', async () => {
    await setActive(SEED.arjun, false)
    await expect(
      asUser(SEED.arjun, (db) =>
        db.query('select public.place_order($1, $2::jsonb)', [
          SEED_GROUPS.south,
          JSON.stringify([{ product_id: SEED_PRODUCTS.mango, quantity: 1 }]),
        ]),
      ),
    ).rejects.toMatchObject(p0001('account_inactive'))
  })

  it('refuses an admin deactivating themselves with cannot_deactivate_self', async () => {
    // The only admin: refused before the last_admin count.
    await expect(setActive(SEED.admin, false)).rejects.toMatchObject(
      p0001('cannot_deactivate_self'),
    )
    // Also refused while another active admin remains.
    await setRole(SEED.arjun, 'admin')
    await expect(setActive(SEED.admin, false, SEED.admin)).rejects.toMatchObject(
      p0001('cannot_deactivate_self'),
    )
    expect(await activeAdmins()).toEqual([SEED.admin, SEED.arjun].sort())
  })

  it('setting oneself active again is still a no-op', async () => {
    await setActive(SEED.admin, true, SEED.admin)
    expect(await profile(SEED.admin)).toMatchObject({ active: true })
  })

  it('allows deactivating another admin while the caller remains an active admin', async () => {
    await setRole(SEED.arjun, 'admin')
    await setActive(SEED.admin, false, SEED.arjun)
    expect(await activeAdmins()).toEqual([SEED.arjun])
    // last_admin cannot be reached through this function any more: the caller
    // is always another active admin. The check stays in 0005 as a guard.
  })

  it('setting the current state again is a no-op, even for the last admin', async () => {
    await setActive(SEED.admin, true)
    await setActive(SEED.meera, true)
    expect(await profile(SEED.meera)).toMatchObject({ active: true })
  })

  it('refuses a null flag and a missing profile', async () => {
    await expect(setActive(SEED.meera, null)).rejects.toMatchObject(p0001('invalid_flag'))
    await expect(
      setActive('b0000000-0000-4000-8000-000000000009', false),
    ).rejects.toMatchObject(p0001('profile_not_found'))
  })

  it('a deactivated admin can be reactivated by another admin and is an admin again', async () => {
    await setRole(SEED.arjun, 'admin')
    await setActive(SEED.arjun, false)
    await setActive(SEED.arjun, true)
    expect(await activeAdmins()).toEqual([SEED.admin, SEED.arjun].sort())
  })
})

describe('admin_set_active under concurrency', () => {
  it('a deactivation waits for a demotion in flight, then refuses: one admin remains', async () => {
    await setRole(SEED.arjun, 'admin')

    // Arjun demotes the admin and has not committed yet.
    const arjun = await session(SEED.arjun)
    await arjun.client.query(`select public.admin_set_role($1, 'resident')`, [SEED.admin])

    // Meanwhile the admin deactivates Arjun. It must wait for Arjun's locks.
    const admin = await session(SEED.admin)
    const call = admin.client.query('select public.admin_set_active($1, false)', [SEED.arjun])
    call.catch(() => {})
    await waitUntilBlocked([admin.pid])

    await arjun.client.query('commit')
    const [result] = await Promise.allSettled([call])
    // The admin lost admin rights while it waited.
    expect(result).toMatchObject({ status: 'rejected', reason: p0001('not_admin') })
    await admin.client.query('rollback')

    expect(await activeAdmins()).toEqual([SEED.arjun])
  })

  it('deactivate vs demote raced from both sides: one wins and one admin remains', async () => {
    await setRole(SEED.arjun, 'admin')

    const sessions = [await session(SEED.admin), await session(SEED.arjun)]
    const { first, second, secondBlocked, results } = await race(sessions, [
      ['select public.admin_set_active($1, false)', [SEED.arjun]],
      [`select public.admin_set_role($1, 'resident')`, [SEED.admin]],
    ])
    expect(secondBlocked).toBe(true)
    expect(results[first].status).toBe('fulfilled')
    expect(results[second]).toMatchObject({ status: 'rejected', reason: p0001('not_admin') })
    await sessions[second].client.query('rollback')

    expect(await activeAdmins()).toEqual([[SEED.admin, SEED.arjun][first]])
  })

  it('two admins deactivating each other at once: one wins and one admin remains', async () => {
    await setRole(SEED.arjun, 'admin')

    const sessions = [await session(SEED.admin), await session(SEED.arjun)]
    const { first, second, secondBlocked, results } = await race(sessions, [
      ['select public.admin_set_active($1, false)', [SEED.arjun]],
      ['select public.admin_set_active($1, false)', [SEED.admin]],
    ])
    expect(secondBlocked).toBe(true)
    expect(results[first].status).toBe('fulfilled')
    expect(results[second]).toMatchObject({ status: 'rejected', reason: p0001('not_admin') })
    await sessions[second].client.query('rollback')

    expect(await activeAdmins()).toEqual([[SEED.admin, SEED.arjun][first]])
  })
})

describe('auth email must match the phone', () => {
  const changeOwnEmail = (userId: string, email: string) =>
    // What GoTrue does for auth.updateUser({ email }) with confirmation off.
    asAdminDb((db) => db.query('update auth.users set email = $2 where id = $1', [userId, email]))

  it('refuses a resident moving their email away from their phone', async () => {
    await expect(changeOwnEmail(SEED.meera, '9123456789@residents.invalid')).rejects.toMatchObject({
      code: 'P0001',
      message: 'email_must_match_phone',
    })
    await expect(changeOwnEmail(SEED.meera, 'meera@example.com')).rejects.toMatchObject({
      message: 'email_must_match_phone',
    })
    expect(await authEmail(SEED.meera)).toBe('9000000002@residents.invalid')
  })

  it('allows the email that matches the (new) phone', async () => {
    await setPhone(SEED.meera, '9123456789')
    await changeOwnEmail(SEED.meera, '9123456789@residents.invalid')
    expect(await authEmail(SEED.meera)).toBe('9123456789@residents.invalid')
  })

  it('does not block updates that leave the email unchanged', async () => {
    await asAdminDb((db) =>
      db.query('update auth.users set email = email, banned_until = now() where id = $1', [
        SEED.meera,
      ]),
    )
    expect(await authEmail(SEED.meera)).toBe('9000000002@residents.invalid')
  })
})
