// The admin-users Edge Function, exercised through handleAdminUsers with deps
// backed by the test database:
//   callerRpc / callerProfile  run as the caller (role authenticated, JWT sub),
//                              like supabase-js with the caller's token;
//   updateAuthUser             does to the shim's auth.users what GoTrue's
//                              auth.admin.updateUserById does.
// Real GoTrue login is checked later against the emulator (Task 6b); here
// checkPassword() stands in for it.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type AdminUsersDeps,
  type AuthUserAttrs,
  handleAdminUsers,
} from '../../supabase/functions/admin-users/handler'
import { asAdminDb, asUser, checkPassword, resetDb, SEED, SEED_PASSWORD, SEED_PRODUCTS } from './helpers'

const URL_ = 'http://localhost/functions/v1/admin-users'
const tokenFor = (userId: string) => `test-jwt.${userId}`

function callerId(jwt: string): string {
  const m = /^test-jwt\.([0-9a-f-]{36})$/.exec(jwt)
  if (!m) throw { status: 401, code: 'PGRST301', message: 'invalid JWT' }
  return m[1]
}

const dbDeps: AdminUsersDeps = {
  async callerRpc(jwt, fn, args) {
    const names = Object.keys(args)
    return asUser(callerId(jwt), async (db) => {
      const { rows } = await db.query(
        `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as result`,
        names.map((n) => args[n]),
      )
      return rows[0].result
    })
  },
  async callerProfile(jwt, userId) {
    return asUser(callerId(jwt), async (db) => {
      const { rows } = await db.query<{ username: string; active: boolean }>(
        'select username, active from public.profiles where id = $1',
        [userId],
      )
      return rows[0] ?? null
    })
  },
  async updateAuthUser(userId, attrs: AuthUserAttrs) {
    await asAdminDb(async (db) => {
      const { rowCount } = await db.query(
        `update auth.users set
           email = coalesce($2, email),
           email_confirmed_at = case when $3::boolean then coalesce(email_confirmed_at, now())
                                     else email_confirmed_at end,
           encrypted_password = case when $4::text is null then encrypted_password
                                     else extensions.crypt($4, extensions.gen_salt('bf')) end,
           banned_until = case when $5::text is null then banned_until
                               when $5 = 'none' then null
                               else now() + $5::interval end,
           updated_at = now()
         where id = $1`,
        [
          userId,
          attrs.email ?? null,
          attrs.email_confirm ?? false,
          attrs.password ?? null,
          // GoTrue durations look like "876000h"; Postgres reads "876000 h".
          attrs.ban_duration?.replace(/^(\d+)h$/, '$1 hours') ?? null,
        ],
      )
      if (rowCount !== 1) throw { status: 404, message: 'User not found' }
    })
  },
}

let authUpdates: { userId: string; attrs: AuthUserAttrs }[] = []
let failAuth: false | true | object = false

const deps: AdminUsersDeps = {
  ...dbDeps,
  async updateAuthUser(userId, attrs) {
    authUpdates.push({ userId, attrs })
    if (failAuth === true) throw new Error('auth is down')
    if (failAuth) throw failAuth
    return dbDeps.updateAuthUser(userId, attrs)
  },
}

function request(
  token: string | null,
  body: unknown,
  init: { method?: string; raw?: boolean } = {},
): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (token) headers.authorization = `Bearer ${token}`
  const method = init.method ?? 'POST'
  return new Request(URL_, {
    method,
    headers,
    body: method === 'POST' ? (init.raw ? (body as string) : JSON.stringify(body)) : undefined,
  })
}

async function post(by: string | null, body: unknown) {
  const res = await handleAdminUsers(request(by && tokenFor(by), body), deps)
  return { status: res.status, body: await res.json(), headers: res.headers }
}

const asAdmin = (body: unknown) => post(SEED.admin, body)

async function profile(id: string) {
  const { rows } = await asAdminDb((db) =>
    db.query('select username, role, active from public.profiles where id = $1', [id]),
  )
  return rows[0]
}

async function authUser(id: string) {
  const { rows } = await asAdminDb((db) =>
    db.query<{ email: string; banned_until: Date | null; email_confirmed_at: Date | null }>(
      'select email, banned_until, email_confirmed_at from auth.users where id = $1',
      [id],
    ),
  )
  return rows[0]
}

const placeOrder = (userId: string) =>
  asUser(userId, (db) =>
    db.query('select public.place_order($1::jsonb)', [
      JSON.stringify([{ product_id: SEED_PRODUCTS.pickle, quantity: 1 }]),
    ]),
  )

beforeEach(async () => {
  await resetDb()
  authUpdates = []
  failAuth = false
})

describe('request handling', () => {
  it('answers the CORS preflight', async () => {
    const res = await handleAdminUsers(request(null, null, { method: 'OPTIONS' }), deps)
    expect(res.status).toBe(204)
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(res.headers.get('access-control-allow-headers')).toMatch(/authorization/)
  })

  it('refuses a missing bearer token with 401', async () => {
    const res = await post(null, { action: 'set_active', user_id: SEED.meera, active: false })
    expect(res).toMatchObject({ status: 401, body: { error: 'unauthorized' } })
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(res.headers.get('content-type')).toMatch(/application\/json/)
  })

  it('refuses a token the database rejects with 401', async () => {
    const res = await handleAdminUsers(
      new Request(URL_, {
        method: 'POST',
        headers: { authorization: 'Bearer garbage' },
        body: JSON.stringify({ action: 'set_active', user_id: SEED.meera, active: false }),
      }),
      deps,
    )
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'unauthorized' })
  })

  it('refuses other methods with 405', async () => {
    const res = await handleAdminUsers(request(tokenFor(SEED.admin), null, { method: 'GET' }), deps)
    expect(res.status).toBe(405)
    expect(await res.json()).toEqual({ error: 'method_not_allowed' })
  })

  it('refuses a body that is not JSON, or not an object, with 400 invalid_request', async () => {
    const res = await handleAdminUsers(
      request(tokenFor(SEED.admin), '{not json', { raw: true }),
      deps,
    )
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid_request' })
    expect(await asAdmin([1, 2])).toMatchObject({ status: 400, body: { error: 'invalid_request' } })
  })

  it('refuses an unknown action with 400 invalid_action', async () => {
    expect(await asAdmin({ action: 'delete_user', user_id: SEED.meera })).toMatchObject({
      status: 400,
      body: { error: 'invalid_action' },
    })
  })

  it.each([
    [{ action: 'set_username', user_id: 'not-a-uuid', username: 'x_y_z' }],
    [{ action: 'set_username', user_id: SEED.meera, username: 42 }],
    [{ action: 'set_password', user_id: SEED.meera }],
    [{ action: 'set_active', user_id: SEED.meera, active: 'no' }],
    [{ action: 'set_active', active: false }],
  ])('refuses malformed fields %j with 400 invalid_request', async (body) => {
    expect(await asAdmin(body)).toMatchObject({ status: 400, body: { error: 'invalid_request' } })
    expect(authUpdates).toEqual([])
  })

  it('refuses an unknown user with 404 profile_not_found', async () => {
    const ghost = 'b0000000-0000-4000-8000-000000000009'
    for (const body of [
      { action: 'set_username', user_id: ghost, username: 'ghost' },
      { action: 'set_password', user_id: ghost, password: 'new-pass-2' },
      { action: 'set_active', user_id: ghost, active: false },
    ]) {
      expect(await asAdmin(body)).toMatchObject({
        status: 404,
        body: { error: 'profile_not_found' },
      })
    }
    expect(authUpdates).toEqual([])
  })
})

describe('non-admin caller', () => {
  it.each([
    [{ action: 'set_username', user_id: SEED.arjun, username: 'hacked' }],
    [{ action: 'set_username', user_id: SEED.meera, username: 'meera_admin' }],
    [{ action: 'set_password', user_id: SEED.arjun, password: 'new-pass-2' }],
    [{ action: 'set_password', user_id: SEED.meera, password: 'abc' }],
    [{ action: 'set_active', user_id: SEED.arjun, active: false }],
    [{ action: 'set_active', user_id: SEED.meera, active: true }],
  ])('meera gets 403 not_admin for %j and nothing changes', async (body) => {
    expect(await post(SEED.meera, body)).toMatchObject({ status: 403, body: { error: 'not_admin' } })
    expect(authUpdates).toEqual([])
    expect(await profile(SEED.arjun)).toMatchObject({ username: 'arjun', active: true })
    expect(await profile(SEED.meera)).toMatchObject({ username: 'meera', active: true })
    expect(await checkPassword('arjun@residents.invalid', SEED_PASSWORD)).toBe(SEED.arjun)
  })
})

describe('set_username', () => {
  it('changes the username and the login email; the old login stops working', async () => {
    expect(
      await asAdmin({ action: 'set_username', user_id: SEED.meera, username: 'Meera_S' }),
    ).toMatchObject({ status: 200, body: { username: 'meera_s' } })

    expect(await profile(SEED.meera)).toMatchObject({ username: 'meera_s' })
    const user = await authUser(SEED.meera)
    expect(user.email).toBe('meera_s@residents.invalid')
    expect(user.email_confirmed_at).not.toBeNull()
    expect(authUpdates).toEqual([
      {
        userId: SEED.meera,
        attrs: { email: 'meera_s@residents.invalid', email_confirm: true },
      },
    ])
    expect(await checkPassword('meera_s@residents.invalid', SEED_PASSWORD)).toBe(SEED.meera)
    expect(await checkPassword('meera@residents.invalid', SEED_PASSWORD)).toBeNull()
  })

  it('refuses a username taken in any case with 409 username_taken', async () => {
    await asAdmin({ action: 'set_username', user_id: SEED.meera, username: 'Meera_S' })
    authUpdates = []
    expect(
      await asAdmin({ action: 'set_username', user_id: SEED.arjun, username: 'MEERA_S' }),
    ).toMatchObject({ status: 409, body: { error: 'username_taken' } })
    expect(await profile(SEED.arjun)).toMatchObject({ username: 'arjun' })
    expect((await authUser(SEED.arjun)).email).toBe('arjun@residents.invalid')
    expect(authUpdates).toEqual([])
  })

  it('refuses an invalid username with 400 invalid_username', async () => {
    expect(
      await asAdmin({ action: 'set_username', user_id: SEED.meera, username: 'me' }),
    ).toMatchObject({ status: 400, body: { error: 'invalid_username' } })
    expect(authUpdates).toEqual([])
  })

  it('puts the old username back when the auth update fails, and answers 500', async () => {
    failAuth = true
    expect(
      await asAdmin({ action: 'set_username', user_id: SEED.meera, username: 'meera_s' }),
    ).toMatchObject({ status: 500, body: { error: 'internal' } })
    expect(await profile(SEED.meera)).toMatchObject({ username: 'meera' })
    expect((await authUser(SEED.meera)).email).toBe('meera@residents.invalid')
    expect(await checkPassword('meera@residents.invalid', SEED_PASSWORD)).toBe(SEED.meera)
  })
  it('logs the user id and both usernames when the undo fails too', async () => {
    failAuth = true
    const failingUndo: AdminUsersDeps = {
      ...deps,
      async callerRpc(jwt, fn, args) {
        // The undo is the admin_set_username call made after the Auth update.
        if (fn === 'admin_set_username' && authUpdates.length > 0) throw new Error('db is down')
        return deps.callerRpc(jwt, fn, args)
      },
    }
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const res = await handleAdminUsers(
        request(tokenFor(SEED.admin), {
          action: 'set_username',
          user_id: SEED.meera,
          username: 'Meera_S',
        }),
        failingUndo,
      )
      expect(res.status).toBe(500)
      const undoLog = log.mock.calls.map((c) => c.map(String).join(' ')).find((l) => /undo failed/.test(l))
      expect(undoLog).toBeDefined()
      expect(undoLog).toContain(SEED.meera)
      expect(undoLog).toContain('meera_s')
      expect(undoLog).toMatch(/\bmeera\b/)
    } finally {
      log.mockRestore()
    }
    // The profile is left on the new name with the old email: what the log is for.
    expect(await profile(SEED.meera)).toMatchObject({ username: 'meera_s' })
    expect((await authUser(SEED.meera)).email).toBe('meera@residents.invalid')
  })
})

describe('set_password', () => {
  it('sets the new password; only the new one works', async () => {
    expect(
      await asAdmin({ action: 'set_password', user_id: SEED.arjun, password: 'new-pass-2' }),
    ).toMatchObject({ status: 200, body: { ok: true } })
    expect(await checkPassword('arjun@residents.invalid', 'new-pass-2')).toBe(SEED.arjun)
    expect(await checkPassword('arjun@residents.invalid', SEED_PASSWORD)).toBeNull()
  })

  it('refuses a password under 6 characters with 400 password_too_short', async () => {
    expect(
      await asAdmin({ action: 'set_password', user_id: SEED.arjun, password: 'abc' }),
    ).toMatchObject({ status: 400, body: { error: 'password_too_short' } })
    expect(authUpdates).toEqual([])
    expect(await checkPassword('arjun@residents.invalid', SEED_PASSWORD)).toBe(SEED.arjun)
  })

  it('refuses a password over 72 bytes (the bcrypt limit) with 400 password_too_long', async () => {
    expect(
      await asAdmin({ action: 'set_password', user_id: SEED.arjun, password: 'x'.repeat(73) }),
    ).toMatchObject({ status: 400, body: { error: 'password_too_long' } })
    expect(authUpdates).toEqual([])
  })

  it('answers 500 when the auth update fails', async () => {
    failAuth = true
    expect(
      await asAdmin({ action: 'set_password', user_id: SEED.arjun, password: 'new-pass-2' }),
    ).toMatchObject({ status: 500, body: { error: 'internal' } })
    expect(await checkPassword('arjun@residents.invalid', SEED_PASSWORD)).toBe(SEED.arjun)
  })

  it('a 401 from the service-key Auth call is a 500, not the caller being unauthorized', async () => {
    failAuth = { status: 401, message: 'Invalid API key' }
    expect(
      await asAdmin({ action: 'set_password', user_id: SEED.arjun, password: 'new-pass-2' }),
    ).toMatchObject({ status: 500, body: { error: 'internal' } })
  })
})

describe('set_active', () => {
  it('deactivating bans the login and blocks orders from a live session; reactivating undoes both', async () => {
    expect(
      await asAdmin({ action: 'set_active', user_id: SEED.arjun, active: false }),
    ).toMatchObject({ status: 200, body: { active: false } })

    expect(await profile(SEED.arjun)).toMatchObject({ active: false })
    const banned = (await authUser(SEED.arjun)).banned_until
    expect(banned).not.toBeNull()
    expect(banned!.getTime()).toBeGreaterThan(Date.now() + 50 * 365 * 24 * 3600 * 1000)
    expect(authUpdates).toEqual([{ userId: SEED.arjun, attrs: { ban_duration: '876000h' } }])
    // A session taken before deactivation still carries a valid JWT.
    await expect(placeOrder(SEED.arjun)).rejects.toMatchObject({
      code: 'P0001',
      message: 'account_inactive',
    })

    expect(
      await asAdmin({ action: 'set_active', user_id: SEED.arjun, active: true }),
    ).toMatchObject({ status: 200, body: { active: true } })
    expect(await profile(SEED.arjun)).toMatchObject({ active: true })
    expect((await authUser(SEED.arjun)).banned_until).toBeNull()
    expect(authUpdates[1]).toEqual({ userId: SEED.arjun, attrs: { ban_duration: 'none' } })
    await placeOrder(SEED.arjun)
  })

  it('refuses an admin deactivating themselves with 409 cannot_deactivate_self', async () => {
    expect(
      await asAdmin({ action: 'set_active', user_id: SEED.admin, active: false }),
    ).toMatchObject({ status: 409, body: { error: 'cannot_deactivate_self' } })
    expect(await profile(SEED.admin)).toMatchObject({ active: true })
    expect((await authUser(SEED.admin)).banned_until).toBeNull()
    expect(authUpdates).toEqual([])
  })

  it('puts the profile back when the ban fails, and answers 500', async () => {
    failAuth = true
    expect(
      await asAdmin({ action: 'set_active', user_id: SEED.arjun, active: false }),
    ).toMatchObject({ status: 500, body: { error: 'internal' } })
    expect(await profile(SEED.arjun)).toMatchObject({ active: true })
    expect((await authUser(SEED.arjun)).banned_until).toBeNull()
  })

  it('puts the profile back when the unban fails, and answers 500', async () => {
    await asAdmin({ action: 'set_active', user_id: SEED.arjun, active: false })
    failAuth = true
    expect(
      await asAdmin({ action: 'set_active', user_id: SEED.arjun, active: true }),
    ).toMatchObject({ status: 500, body: { error: 'internal' } })
    expect(await profile(SEED.arjun)).toMatchObject({ active: false })
  })
})
