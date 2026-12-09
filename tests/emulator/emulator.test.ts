// The local Supabase emulator, driven by the real @supabase/supabase-js client
// exactly as the app will drive real Supabase. Every assertion here is about
// what real Supabase answers (status, error code, shape), so the browser tests
// built on the emulator do not pass against something more permissive.
import { readFileSync } from 'node:fs'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { phoneToEmail } from '../../src/lib/auth'
import { asAdminDb, DATABASE_URL, resetDb, SEED, SEED_GROUPS, SEED_PASSWORD, SEED_PHONES, SEED_PRODUCTS } from '../db/helpers'
import { DEFAULT_MAX_ROWS, startEmulator } from './server'

const JWT_SECRET = 'emulator-test-secret-at-least-32-characters-long'

let emu: Awaited<ReturnType<typeof startEmulator>>

type SeedName = keyof typeof SEED_PHONES
/** The login email of a seed user, as the app builds it from their phone. */
const emailOf = (name: SeedName) => phoneToEmail(SEED_PHONES[name])

function client(): SupabaseClient {
  return createClient(emu.url, emu.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
}

/** A client signed in as the given seed user. */
async function signedIn(name: SeedName, password = SEED_PASSWORD): Promise<SupabaseClient> {
  const c = client()
  const { error } = await c.auth.signInWithPassword({ email: emailOf(name), password })
  if (error) throw error
  return c
}

beforeAll(async () => {
  emu = await startEmulator({ port: 0, databaseUrl: DATABASE_URL, jwtSecret: JWT_SECRET })
})

afterAll(async () => {
  await emu?.stop()
})

beforeEach(async () => {
  await resetDb()
})

describe('auth', () => {
  it('signs up by phone with metadata, returns a session, and the profile is readable as the new user', async () => {
    const zara = client()
    const { data, error } = await zara.auth.signUp({
      email: phoneToEmail('98765 43210'),
      password: 'pass-123',
      options: { data: { username: 'zara', phone: '98765 43210', full_name: 'Zara K', address: ' 7C, Lake View ' } },
    })
    expect(error).toBeNull()
    expect(data.session).not.toBeNull()
    expect(data.session!.token_type).toBe('bearer')
    expect(data.user!.email).toBe('9876543210@residents.invalid')
    expect(data.user!.user_metadata).toMatchObject({ phone: '98765 43210', full_name: 'Zara K' })

    const profiles = await zara.from('profiles').select('*')
    expect(profiles.error).toBeNull()
    expect(profiles.data).toHaveLength(1)
    expect(profiles.data![0]).toMatchObject({
      phone: '9876543210',
      full_name: 'Zara K',
      address: '7C, Lake View',
      role: 'resident',
    })

    // Log in with the phone typed another way.
    const again = await client().auth.signInWithPassword({
      email: phoneToEmail('+91 98765-43210'),
      password: 'pass-123',
    })
    expect(again.error).toBeNull()
    expect(again.data.user!.id).toBe(data.user!.id)
  })

  it('refuses a second sign-up of the same phone in another format with 422 user_already_exists', async () => {
    await client().auth.signUp({
      email: phoneToEmail('9876543210'),
      password: 'pass-123',
      options: { data: { username: 'zara', phone: '9876543210', full_name: 'Zara K' } },
    })
    const { data, error } = await client().auth.signUp({
      email: phoneToEmail('09876543210'),
      password: 'pass-456',
      options: { data: { username: 'zara.two', phone: '09876543210', full_name: 'Zara Two' } },
    })
    expect(data.session).toBeNull()
    expect(error).toMatchObject({ status: 422, code: 'user_already_exists' })
  })

  it('hides a trigger failure behind 500 "Database error saving new user", like GoTrue', async () => {
    // A new email but a taken phone: the profile trigger raises phone_taken.
    const { data, error } = await client().auth.signUp({
      email: phoneToEmail('9123456789'),
      password: 'pass-123',
      options: { data: { username: 'not.meera', phone: SEED_PHONES.meera, full_name: 'Not Meera' } },
    })
    expect(data.session).toBeNull()
    expect(error).toMatchObject({ status: 500, message: 'Database error saving new user' })
    expect(error!.message).not.toMatch(/phone_taken|email/)
  })

  it('refuses a password under 6 characters with 422 weak_password', async () => {
    const { error } = await client().auth.signUp({
      email: phoneToEmail('9876543210'),
      password: 'abc',
      options: { data: { username: 'zara', phone: '9876543210', full_name: 'Zara K' } },
    })
    expect(error).toMatchObject({ status: 422, code: 'weak_password' })
  })

  it('refuses a wrong password with 400 invalid_credentials, accepts the right one, and signs out', async () => {
    const c = client()
    const wrong = await c.auth.signInWithPassword({
      email: emailOf('meera'),
      password: 'nope-nope',
    })
    expect(wrong.data.session).toBeNull()
    expect(wrong.error).toMatchObject({ status: 400, code: 'invalid_credentials' })

    const right = await c.auth.signInWithPassword({
      email: emailOf('meera'),
      password: SEED_PASSWORD,
    })
    expect(right.error).toBeNull()
    expect(right.data.user!.id).toBe(SEED.meera)
    const token = right.data.session!.access_token

    const user = await c.auth.getUser()
    expect(user.error).toBeNull()
    expect(user.data.user!.id).toBe(SEED.meera)

    expect((await c.auth.signOut()).error).toBeNull()
    expect((await c.auth.getSession()).data.session).toBeNull()
    // The session is gone on the server: the old access token no longer finds it.
    const after = await client().auth.getUser(token)
    expect(after.data.user).toBeNull()
    expect(after.error).not.toBeNull()
  })

  it('refreshes a session, and refuses an unknown refresh token', async () => {
    const c = await signedIn('meera')
    const before = (await c.auth.getSession()).data.session!
    const { data, error } = await c.auth.refreshSession()
    expect(error).toBeNull()
    expect(data.session!.refresh_token).not.toBe(before.refresh_token)
    expect(data.user!.id).toBe(SEED.meera)

    const bad = await client().auth.refreshSession({ refresh_token: 'not-a-token' })
    expect(bad.error).toMatchObject({ status: 400, code: 'refresh_token_not_found' })
  })

  it('sessions do not survive a database reset', async () => {
    const c = await signedIn('meera')
    const { access_token, refresh_token } = (await c.auth.getSession()).data.session!
    await resetDb()
    expect((await client().auth.getUser(access_token)).error).not.toBeNull()
    const refreshed = await client().auth.refreshSession({ refresh_token })
    expect(refreshed.error).toMatchObject({ status: 400, code: 'refresh_token_not_found' })
  })

  it('answers in the legacy error format when no API version is sent, like GoTrue', async () => {
    const res = await fetch(`${emu.url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: emu.anonKey, 'content-type': 'application/json' },
      body: JSON.stringify({ email: emailOf('meera'), password: 'wrong-one' }),
    })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({
      code: 400,
      error_code: 'invalid_credentials',
      msg: 'Invalid login credentials',
    })
  })
})

describe('as meera (resident)', () => {
  it('reaches groups and products only through my_groups and group_catalogue, never tables directly', async () => {
    const meera = await signedIn('meera')
    for (const table of ['products', 'groups', 'group_members', 'group_products']) {
      const direct = await meera.from(table).select('*')
      expect(direct.error).toBeNull()
      expect(direct.data).toEqual([])
    }

    const groups = await meera.rpc('my_groups')
    expect(groups.error).toBeNull()
    expect(groups.data).toEqual([
      { id: SEED_GROUPS.north, name: 'North' },
      { id: SEED_GROUPS.south, name: 'South' },
    ])

    const cat = await meera.rpc('group_catalogue', { p_group_id: SEED_GROUPS.north })
    expect(cat.error).toBeNull()
    expect((cat.data as { name: string }[]).map((p) => p.name)).toEqual(['Lime pickle', 'Mango pickle'])
  })

  it('places an order through rpc, sees it in my_orders with group_name, and cannot read order_admin', async () => {
    const meera = await signedIn('meera')
    const placed = await meera.rpc('place_order', {
      p_group_id: SEED_GROUPS.north,
      p_items: [{ product_id: SEED_PRODUCTS.mango, quantity: 2 }],
    })
    expect(placed.error).toBeNull()
    expect(typeof placed.data).toBe('number')

    const mine = await meera.rpc('my_orders')
    expect(mine.error).toBeNull()
    expect(mine.data).toHaveLength(1)
    expect(mine.data[0]).toMatchObject({
      id: placed.data,
      group_name: 'North',
      status: 'pending',
      total_paise: 24000,
      can_cancel: true,
    })
    expect(mine.data[0].items).toEqual([
      { product_name: 'Mango pickle', unit: 'numbers', unit_price_paise: 12000, quantity: 2 },
    ])

    const admin = await meera.from('order_admin').select('*')
    expect(admin.error).toBeNull()
    expect(admin.data).toEqual([])
  })

  it('a void rpc answers 204 with null data', async () => {
    const meera = await signedIn('meera')
    const placed = await meera.rpc('place_order', {
      p_group_id: SEED_GROUPS.north,
      p_items: [{ product_id: SEED_PRODUCTS.mango, quantity: 1 }],
    })
    const cancelled = await meera.rpc('cancel_my_order', { p_order_id: placed.data })
    expect(cancelled).toMatchObject({ error: null, data: null, status: 204 })
  })

  it('surfaces a raised app error as error.message with code P0001 and status 400', async () => {
    const meera = await signedIn('meera')
    const { data, error, status } = await meera.rpc('place_order', {
      p_group_id: SEED_GROUPS.north,
      p_items: [{ product_id: SEED_PRODUCTS.lime, quantity: 5 }],
    })
    expect(data).toBeNull()
    expect(status).toBe(400)
    expect(error).toMatchObject({ code: 'P0001' })
    expect(error!.message.startsWith('insufficient_stock:')).toBe(true)
    expect(error!.message).toBe(`insufficient_stock:${SEED_PRODUCTS.lime}:1`)
  })

  it('an update blocked by RLS changes nothing and returns no rows; insert is 403 code 42501', async () => {
    const meera = await signedIn('meera')
    const upd = await meera.from('products').update({ stock: 999 }).eq('id', SEED_PRODUCTS.mango).select()
    expect(upd.error).toBeNull()
    expect(upd.data).toEqual([])

    const { error, status } = await meera
      .from('products')
      .insert({ name: 'Fake', stock: 1, active: true })
    expect(status).toBe(403)
    expect(error).toMatchObject({ code: '42501' })
  })

  it('cannot upload a product photo: Storage answers 400 with statusCode 403', async () => {
    const meera = await signedIn('meera')
    const { data, error } = await meera.storage
      .from('product-photos')
      .upload('1/hack.png', new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }))
    expect(data).toBeNull()
    expect(error).toMatchObject({ status: 400, statusCode: '403' })
    expect(error!.message).toBe('new row violates row-level security policy')
  })

  it('cannot use admin-users: 403 not_admin', async () => {
    const meera = await signedIn('meera')
    const { data, error } = await meera.functions.invoke('admin-users', {
      body: { action: 'set_password', user_id: SEED.arjun, password: 'hacked-1' },
    })
    expect(data).toBeNull()
    expect(error).not.toBeNull()
    const res = (error as { context: Response }).context
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'not_admin' })
  })
})

describe('as admin', () => {
  it('selects a column list with eq and order on products, and updates stock', async () => {
    const admin = await signedIn('admin')
    const sel = await admin
      .from('products')
      .select('id, name')
      .eq('id', SEED_PRODUCTS.mango)
    expect(sel.error).toBeNull()
    expect(sel.data).toEqual([{ id: SEED_PRODUCTS.mango, name: 'Mango pickle' }])

    const upd = await admin
      .from('products')
      .update({ stock: 9 })
      .eq('id', SEED_PRODUCTS.archived)
    expect(upd).toMatchObject({ error: null, status: 204 })

    const { data } = await admin.from('products').select('stock').eq('id', SEED_PRODUCTS.archived)
    expect(data).toEqual([{ stock: 9 }])
  })

  it('inserts with .select() and gets the row back with 201; deletes it', async () => {
    const admin = await signedIn('admin')
    const ins = await admin
      .from('products')
      .insert({ name: 'Jackfruit Jam', stock: 3, active: false })
      .select()
    expect(ins.error).toBeNull()
    expect(ins.status).toBe(201)
    expect(ins.data).toHaveLength(1)
    expect(ins.data![0]).toMatchObject({ name: 'Jackfruit Jam', stock: 3, active: false })

    const del = await admin.from('products').delete().eq('id', ins.data![0].id)
    expect(del).toMatchObject({ error: null, status: 204 })
    const gone = await admin.from('products').select('id').eq('id', ins.data![0].id)
    expect(gone.data).toEqual([])
  })

  it('calls admin_customers and manages group_products directly', async () => {
    const admin = await signedIn('admin')
    const customers = await admin.rpc('admin_customers')
    expect(customers.error).toBeNull()
    expect(customers.data).toHaveLength(3)

    const ins = await admin
      .from('group_products')
      .insert({ group_id: SEED_GROUPS.south, product_id: SEED_PRODUCTS.lime, price_paise: 8500 })
      .select()
    expect(ins.error).toBeNull()
    expect(ins.data).toEqual([
      { group_id: SEED_GROUPS.south, product_id: SEED_PRODUCTS.lime, price_paise: 8500, available: true },
    ])
  })

  it("sets a resident's password through admin-users; the new password logs in", async () => {
    const admin = await signedIn('admin')
    const { data, error } = await admin.functions.invoke('admin-users', {
      body: { action: 'set_password', user_id: SEED.arjun, password: 'new-pass-2' },
    })
    expect(error).toBeNull()
    expect(data).toEqual({ ok: true })

    const old = await client().auth.signInWithPassword({
      email: emailOf('arjun'),
      password: SEED_PASSWORD,
    })
    expect(old.error).toMatchObject({ status: 400, code: 'invalid_credentials' })
    const fresh = await client().auth.signInWithPassword({
      email: emailOf('arjun'),
      password: 'new-pass-2',
    })
    expect(fresh.error).toBeNull()
    expect(fresh.data.user!.id).toBe(SEED.arjun)
  })

  it('deactivating a resident bans their login with 400 user_banned', async () => {
    const admin = await signedIn('admin')
    const { error } = await admin.functions.invoke('admin-users', {
      body: { action: 'set_active', user_id: SEED.arjun, active: false },
    })
    expect(error).toBeNull()
    const login = await client().auth.signInWithPassword({
      email: emailOf('arjun'),
      password: SEED_PASSWORD,
    })
    expect(login.error).toMatchObject({ status: 400, code: 'user_banned' })
  })

  it('auth.admin.updateUserById bans for 876000h (about 100 years) and lifts it with none', async () => {
    const service = createClient(emu.url, emu.serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const ban = await service.auth.admin.updateUserById(SEED.arjun, { ban_duration: '876000h' })
    expect(ban.error).toBeNull()
    const until = new Date(ban.data.user!.banned_until!).getTime()
    const expected = Date.now() + 876000 * 3600 * 1000
    expect(Math.abs(until - expected)).toBeLessThan(60_000)
    const login = await client().auth.signInWithPassword({
      email: emailOf('arjun'),
      password: SEED_PASSWORD,
    })
    expect(login.error).toMatchObject({ status: 400, code: 'user_banned' })

    const lift = await service.auth.admin.updateUserById(SEED.arjun, { ban_duration: 'none' })
    expect(lift.error).toBeNull()
    expect(lift.data.user!.banned_until).toBeUndefined()
    expect((await signedIn('arjun')).auth).toBeDefined()
  })

  it("changes a customer's phone through admin-users; the new phone logs in", async () => {
    const admin = await signedIn('admin')
    const { data, error } = await admin.functions.invoke('admin-users', {
      body: { action: 'set_phone', user_id: SEED.meera, phone: '+91 91234 56789' },
    })
    expect(error).toBeNull()
    expect(data).toEqual({ phone: '9123456789' })
    const login = await client().auth.signInWithPassword({
      email: phoneToEmail('9123456789'),
      password: SEED_PASSWORD,
    })
    expect(login.error).toBeNull()
    const old = await client().auth.signInWithPassword({ email: emailOf('meera'), password: SEED_PASSWORD })
    expect(old.error).toMatchObject({ status: 400, code: 'invalid_credentials' })
  })

  it('uploads a product photo and its public URL serves the bytes', async () => {
    const admin = await signedIn('admin')
    const bytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4])
    const up = await admin.storage
      .from('product-photos')
      .upload('1/photo.png', new Blob([bytes], { type: 'image/png' }))
    expect(up.error).toBeNull()
    expect(up.data).toMatchObject({ path: '1/photo.png', fullPath: 'product-photos/1/photo.png' })

    const { publicUrl } = admin.storage.from('product-photos').getPublicUrl('1/photo.png').data
    const res = await fetch(publicUrl)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes)

    // Without upsert a second upload to the same path is a duplicate.
    const again = await admin.storage
      .from('product-photos')
      .upload('1/photo.png', new Blob([bytes], { type: 'image/png' }))
    expect(again.error).toMatchObject({ status: 400, statusCode: '409' })
  })

  it('refuses an upload key with encoded ../ segments with 400', async () => {
    const admin = await signedIn('admin')
    const token = (await admin.auth.getSession()).data.session!.access_token
    const res = await fetch(`${emu.url}/storage/v1/object/product-photos/x%2F..%2F..%2Fpwn`, {
      method: 'POST',
      headers: { apikey: emu.anonKey, authorization: `Bearer ${token}`, 'content-type': 'image/png' },
      body: new Uint8Array([1, 2, 3]),
    })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ statusCode: '400', code: 'InvalidKey' })
    const pub = await fetch(`${emu.url}/storage/v1/object/public/product-photos/x%2F..%2F..%2Fpwn`)
    expect(pub.status).toBe(400)
  })

  it('a missing public object is a 400 with statusCode 404', async () => {
    const res = await fetch(`${emu.url}/storage/v1/object/public/product-photos/nope.png`)
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ statusCode: '404', error: 'not_found' })
  })
})

describe('as anon', () => {
  it('phone_available accepts any format', async () => {
    const anon = client()
    expect(await anon.rpc('phone_available', { p_phone: '+91 90000-00002' })).toMatchObject({
      data: false,
      error: null,
    })
    expect((await anon.rpc('phone_available', { p_phone: '98765 43210' })).data).toBe(true)
    expect((await anon.rpc('phone_available', { p_phone: '12345' })).data).toBe(false)
  })

  it('a table anon has no grant on is 401 with code 42501', async () => {
    const { error, status } = await client().from('profiles').select('*')
    expect(status).toBe(401)
    expect(error).toMatchObject({ code: '42501' })
  })

  it('an rpc anon may not execute is 401 with code 42501', async () => {
    const { error, status } = await client().rpc('place_order', {
      p_group_id: SEED_GROUPS.north,
      p_items: [{ product_id: SEED_PRODUCTS.mango, quantity: 1 }],
    })
    expect(status).toBe(401)
    expect(error).toMatchObject({ code: '42501' })
  })
})

describe('gateway and unsupported syntax', () => {
  it('answers CORS preflights from another origin', async () => {
    const res = await fetch(`${emu.url}/rest/v1/products?select=*`, {
      method: 'OPTIONS',
      headers: {
        origin: 'http://localhost:5173',
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'apikey,authorization,x-client-info',
      },
    })
    expect(res.ok).toBe(true)
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(res.headers.get('access-control-allow-headers')).toMatch(/apikey/)
  })

  it('the functions gateway refusals carry CORS headers', async () => {
    const res = await fetch(`${emu.url}/functions/v1/admin-users`, {
      method: 'POST',
      headers: { origin: 'http://localhost:5173', 'content-type': 'application/json' },
      body: '{}',
    })
    expect(res.status).toBe(401)
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    const bad = await fetch(`${emu.url}/functions/v1/admin-users`, {
      method: 'POST',
      headers: { authorization: 'Bearer abc.def.ghi', 'content-type': 'application/json' },
      body: '{}',
    })
    expect(bad.status).toBe(401)
    expect(bad.headers.get('access-control-allow-origin')).toBe('*')
    const missing = await fetch(`${emu.url}/functions/v1/nope`, { method: 'POST' })
    expect(missing.status).toBe(404)
    expect(missing.headers.get('access-control-allow-origin')).toBe('*')
  })

  it('refuses a request without an apikey with 401', async () => {
    const res = await fetch(`${emu.url}/rest/v1/products?select=*`)
    expect(res.status).toBe(401)
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
  })

  it('refuses a forged token with 401 PGRST301', async () => {
    const c = createClient(emu.url, emu.anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: 'Bearer abc.def.ghi' } },
    })
    const { error, status } = await c.from('products').select('*')
    expect(status).toBe(401)
    expect(error).toMatchObject({ code: 'PGRST301' })
  })

  it('answers 501 for query syntax outside the supported subset', async () => {
    const anon = client()
    const gt = await anon.from('products').select('*').gt('stock', 1)
    expect(gt.status).toBe(501)
    expect(gt.error!.message).toMatch(/not supported by the emulator/)
    const embed = await anon.from('products').select('*, order_items(*)')
    expect(embed.status).toBe(501)
  })

  it('answers 404 PGRST205 for an unknown table and PGRST202 for an unknown function', async () => {
    const anon = client()
    const t = await anon.from('nope').select('*')
    expect(t).toMatchObject({ status: 404, error: { code: 'PGRST205' } })
    const f = await anon.rpc('nope', { a: 1 })
    expect(f).toMatchObject({ status: 404, error: { code: 'PGRST202' } })
  })
})

describe('login by username', () => {
  it('answers a session that setSession accepts, without a JWT from the caller', async () => {
    const visitor = client()
    const { data, error } = await visitor.functions.invoke('login', {
      body: { username: ' Meera ', password: SEED_PASSWORD },
    })
    expect(error).toBeNull()
    const set = await visitor.auth.setSession(data)
    expect(set.error).toBeNull()
    expect(set.data.user!.id).toBe(SEED.meera)
  })

  it('answers 401 invalid_credentials for a wrong password and for an unknown username', async () => {
    for (const body of [
      { username: 'meera', password: 'nope-123' },
      { username: 'nobody', password: SEED_PASSWORD },
    ]) {
      const { data, error } = await client().functions.invoke('login', { body })
      expect(data).toBeNull()
      const res = (error as { context: Response }).context
      expect(res.status).toBe(401)
      expect(await res.json()).toEqual({ error: 'invalid_credentials' })
    }
  })
})

describe('max_rows', () => {
  // Hosted PostgREST cuts every table read and every set-returning rpc to
  // max_rows rows, without an error. A function returning one jsonb value is
  // a single row, so it is never cut.
  let capped: Awaited<ReturnType<typeof startEmulator>>

  beforeAll(async () => {
    capped = await startEmulator({ port: 0, databaseUrl: DATABASE_URL, jwtSecret: JWT_SECRET, maxRows: 2 })
  })

  afterAll(async () => {
    await capped?.stop()
  })

  async function onCapped(name: SeedName): Promise<SupabaseClient> {
    const c = createClient(capped.url, capped.anonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    })
    const { error } = await c.auth.signInWithPassword({ email: emailOf(name), password: SEED_PASSWORD })
    if (error) throw error
    return c
  }

  it('cuts a table select to max_rows, but not jsonb rpcs (my_orders, admin_orders)', async () => {
    const admin = await onCapped('admin')
    const products = await admin.from('products').select('id').order('id')
    expect(products.error).toBeNull()
    expect(products.data).toEqual([{ id: 1 }, { id: 2 }])

    const meera = await onCapped('meera')
    for (let i = 0; i < 3; i++) {
      const placed = await meera.rpc('place_order', {
        p_group_id: SEED_GROUPS.north,
        p_items: [{ product_id: SEED_PRODUCTS.mango, quantity: 1 }],
      })
      expect(placed.error).toBeNull()
    }
    const mine = await meera.rpc('my_orders')
    expect(mine.error).toBeNull()
    expect(mine.data).toHaveLength(3)

    const all = await admin.rpc('admin_orders')
    expect(all.error).toBeNull()
    expect(all.data).toHaveLength(3)
  })

  it('defaults to the max_rows in supabase/config.jsonc', async () => {
    const config = readFileSync(new URL('../../supabase/config.jsonc', import.meta.url), 'utf8')
    expect(Number(/"max_rows":\s*(\d+)/.exec(config)?.[1])).toBe(DEFAULT_MAX_ROWS)
    expect(DEFAULT_MAX_ROWS).toBe(1000)

    await asAdminDb((db) =>
      db.query(
        `insert into public.products (name, stock, active)
         select 'Bulk ' || g, 1, true from generate_series(1, 1001) g`,
      ),
    )
    const admin = await signedIn('admin')
    const { data, error } = await admin.from('products').select('id')
    expect(error).toBeNull()
    expect(data).toHaveLength(DEFAULT_MAX_ROWS)
  })
})
