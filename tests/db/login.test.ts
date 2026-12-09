// The login Edge Function (username + password), with deps backed by the test
// database. checkPassword() stands in for GoTrue's password grant.
import { beforeEach, describe, expect, it } from 'vitest'
import { handleLogin, type LoginDeps } from '../../supabase/functions/login/handler'
import { asAdminDb, checkPassword, resetDb, SEED, SEED_PASSWORD } from './helpers'

const signedIn: string[] = []

const deps: LoginDeps = {
  async phoneForUsername(username) {
    return asAdminDb(
      async (db) => (await db.query('select phone from public.profiles where username = $1', [username])).rows[0]?.phone ?? null,
    )
  },
  async signIn(email, password) {
    signedIn.push(email)
    const id = await checkPassword(email, password)
    if (!id) return { error: 'invalid_credentials' }
    return { access_token: `access.${id}`, refresh_token: `refresh.${id}` }
  },
}

const call = async (body: unknown, method = 'POST', d: LoginDeps = deps) => {
  const res = await handleLogin(
    new Request('http://localhost/functions/v1/login', {
      method,
      body: method === 'POST' ? JSON.stringify(body) : undefined,
    }),
    d,
  )
  return { status: res.status, body: res.status === 204 ? null : await res.json(), headers: res.headers }
}

describe('login function', () => {
  beforeEach(async () => {
    await resetDb()
    signedIn.length = 0
  })

  it('answers CORS preflights and refuses other methods', async () => {
    const options = await call(undefined, 'OPTIONS')
    expect(options.status).toBe(204)
    expect(options.headers.get('Access-Control-Allow-Headers')).toContain('authorization')
    expect((await call(undefined, 'GET')).status).toBe(405)
  })

  it('returns only the session for the right password, whatever the case of the username', async () => {
    const res = await call({ username: ' MeeRa ', password: SEED_PASSWORD })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ access_token: `access.${SEED.meera}`, refresh_token: `refresh.${SEED.meera}` })
  })

  it('gives the same answer for a wrong password, an unknown username and a non-username, with no phone in it', async () => {
    for (const body of [
      { username: 'meera', password: 'nope-nope' },
      { username: 'nobody', password: SEED_PASSWORD },
      { username: '9000000002', password: SEED_PASSWORD },
      { username: 'meera', password: 'x'.repeat(73) },
    ]) {
      const res = await call(body)
      expect(res.status).toBe(401)
      expect(res.body).toEqual({ error: 'invalid_credentials' })
    }
    // An unknown name still costs a password check, against an address no account can have.
    expect(signedIn).toContain('0000000000@residents.invalid')
  })

  it.each([null, [], 'x', {}, { username: 'meera' }, { username: 1, password: 'abcdef' }])(
    'refuses the body %j',
    async (body) => {
      expect((await call(body)).status).toBe(400)
    },
  )

  it('passes on a ban and a rate limit, and hides anything else', async () => {
    const failing = (error: string): LoginDeps => ({ ...deps, signIn: async () => ({ error }) })
    expect(await call({ username: 'meera', password: 'abcdef' }, 'POST', failing('user_banned'))).toMatchObject({
      status: 403,
      body: { error: 'user_banned' },
    })
    expect(
      await call({ username: 'meera', password: 'abcdef' }, 'POST', failing('over_request_rate_limit')),
    ).toMatchObject({ status: 429, body: { error: 'over_request_rate_limit' } })
    const broken: LoginDeps = { ...deps, phoneForUsername: async () => { throw new Error('db down') } }
    expect(await call({ username: 'meera', password: 'abcdef' }, 'POST', broken)).toMatchObject({
      status: 500,
      body: { error: 'internal' },
    })
  })
})
