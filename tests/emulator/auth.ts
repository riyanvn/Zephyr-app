// GoTrue (/auth/v1) for the calls the app makes through supabase-js, plus the
// one admin call the admin-users function makes:
//   POST /auth/v1/signup                         (email confirmations off)
//   POST /auth/v1/token?grant_type=password
//   POST /auth/v1/token?grant_type=refresh_token (rotation, 10 s reuse interval)
//   GET  /auth/v1/user
//   POST /auth/v1/logout?scope=global|local|others
//   PUT  /auth/v1/admin/users/<id>               (service_role only)
// Users live in the shim's auth.users and auth.identities and are written as
// the superuser (GoTrue's own role), so the database triggers fire exactly as
// on Supabase. Sessions and refresh tokens are kept in memory.
//
// Errors follow GoTrue's HandleResponseError: with the X-Supabase-Api-Version
// header (supabase-js always sends 2024-01-01) the body is { code, message };
// without it, the legacy { code: <status>, error_code, msg }.
import { randomBytes, randomUUID } from 'node:crypto'
import type pg from 'pg'
import { asService, bearerToken, type Ctx, isPgError, json, type PgError } from './common'
import { type Claims, signJwt, verifyJwt } from './jwt'

const JWT_EXPIRY = 3600
const REUSE_INTERVAL_MS = 10_000
const MIN_PASSWORD = 6
const MAX_PASSWORD = 72
const API_VERSION = '2024-01-01'
const INVALID_LOGIN = 'Invalid login credentials'
// checkmail.ValidateFormat, as GoTrue uses it.
const EMAIL_RE =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/

// --- sessions ----------------------------------------------------------------

// userCreatedAt ties a session to one incarnation of the user row: after
// resetDb() recreates a seed user with the same id, old sessions are gone,
// as they would be with GoTrue's auth.sessions dropped and recreated.
type Session = { id: string; userId: string; userCreatedAt: number; createdAt: number; active: string }
type RefreshToken = { sessionId: string; revokedAt: number | null; next: string | null }

export class SessionStore {
  readonly sessions = new Map<string, Session>()
  readonly tokens = new Map<string, RefreshToken>()
  readonly lastSignIn = new Map<string, string>()

  newRefreshToken(sessionId: string): string {
    const token = randomBytes(9).toString('base64url')
    this.tokens.set(token, { sessionId, revokedAt: null, next: null })
    return token
  }

  create(user: { id: string; created_at: Date }): Session {
    const id = randomUUID()
    const s: Session = {
      id,
      userId: user.id,
      userCreatedAt: user.created_at.getTime(),
      createdAt: Date.now(),
      active: '',
    }
    s.active = this.newRefreshToken(id)
    this.sessions.set(id, s)
    return s
  }

  remove(sessionId: string) {
    this.sessions.delete(sessionId)
    for (const [t, r] of this.tokens) if (r.sessionId === sessionId) this.tokens.delete(t)
  }

  /** models.Logout: every session of the user (optionally all but one). */
  logoutUser(userId: string, except?: string) {
    for (const s of [...this.sessions.values()]) {
      if (s.userId === userId && s.id !== except) this.remove(s.id)
    }
  }
}

// --- errors ------------------------------------------------------------------

class AuthError extends Error {
  readonly status: number
  readonly errorCode: string
  readonly internal?: unknown
  readonly extra?: Record<string, unknown>
  constructor(status: number, errorCode: string, message: string, internal?: unknown, extra?: Record<string, unknown>) {
    super(message)
    this.status = status
    this.errorCode = errorCode
    this.internal = internal
    this.extra = extra
  }
}

const badRequest = (code: string, msg: string) => new AuthError(400, code, msg)
const forbidden = (code: string, msg: string) => new AuthError(403, code, msg)
const internal = (msg: string, cause?: unknown) => new AuthError(500, 'unexpected_failure', msg, cause)

/** Postgres error codes GoTrue's legacy error format exposes (utilities.NewPostgresError). */
const PUBLIC_PG_CODES = new Set(['P0001', '23000', '23001', '23502', '23503', '23505', '23514', '23P01'])

function hasNewApiVersion(req: Request): boolean {
  const v = req.headers.get('x-supabase-api-version')
  return !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && v >= API_VERSION
}

function errorResponse(req: Request, e: AuthError): Response {
  const headers: Record<string, string> = { 'x-sb-error-code': e.errorCode }
  if (hasNewApiVersion(req)) {
    headers['X-Supabase-Api-Version'] = API_VERSION
    return json(e.status, { code: e.errorCode, message: e.message, ...e.extra }, headers)
  }
  const pg = e.internal as PgError | undefined
  if (isPgError(pg) && PUBLIC_PG_CODES.has(pg.code!)) {
    return json(500, { code: pg.code, message: pg.message, hint: pg.hint || undefined, detail: pg.detail || undefined })
  }
  return json(e.status, { code: e.status, error_code: e.errorCode, msg: e.message, ...e.extra }, headers)
}

// --- users -------------------------------------------------------------------

type UserRow = {
  id: string
  aud: string | null
  role: string | null
  email: string | null
  encrypted_password: string | null
  email_confirmed_at: Date | null
  raw_app_meta_data: Record<string, unknown> | null
  raw_user_meta_data: Record<string, unknown> | null
  banned_until: Date | null
  created_at: Date
  updated_at: Date
}

const USER_COLUMNS = `id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data,
  raw_user_meta_data, banned_until, created_at, updated_at`

async function findUserById(db: pg.PoolClient, id: string): Promise<UserRow | null> {
  const { rows } = await db.query<UserRow>(`select ${USER_COLUMNS} from auth.users where id = $1`, [id])
  return rows[0] ?? null
}

async function findUserByEmail(db: pg.PoolClient, email: string): Promise<UserRow | null> {
  const { rows } = await db.query<UserRow>(
    `select ${USER_COLUMNS} from auth.users where lower(email) = lower($1) and aud = 'authenticated'`,
    [email],
  )
  return rows[0] ?? null
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : undefined)

async function userJson(ctx: Ctx, db: pg.PoolClient, u: UserRow) {
  const { rows: ids } = await db.query<{
    id: string
    provider_id: string
    user_id: string
    identity_data: Record<string, unknown>
    provider: string
    last_sign_in_at: Date | null
    created_at: Date
    updated_at: Date
  }>(`select * from auth.identities where user_id = $1 order by created_at`, [u.id])
  const confirmed = iso(u.email_confirmed_at)
  return {
    id: u.id,
    aud: u.aud ?? 'authenticated',
    role: u.role ?? 'authenticated',
    email: u.email ?? '',
    email_confirmed_at: confirmed,
    phone: '',
    confirmed_at: confirmed,
    last_sign_in_at: ctx.sessions.lastSignIn.get(u.id),
    app_metadata: u.raw_app_meta_data ?? {},
    user_metadata: u.raw_user_meta_data ?? {},
    identities: ids.map((i) => ({
      identity_id: i.id,
      id: i.provider_id,
      user_id: i.user_id,
      identity_data: i.identity_data,
      provider: i.provider,
      last_sign_in_at: iso(i.last_sign_in_at),
      created_at: iso(i.created_at),
      updated_at: iso(i.updated_at),
      email: typeof i.identity_data?.email === 'string' ? i.identity_data.email : undefined,
    })),
    created_at: iso(u.created_at),
    updated_at: iso(u.updated_at),
    banned_until: iso(u.banned_until),
    is_anonymous: false,
  }
}

const isBanned = (u: UserRow) => !!u.banned_until && u.banned_until.getTime() > Date.now()

// --- tokens ------------------------------------------------------------------

async function accessToken(ctx: Ctx, u: UserRow, session: Session): Promise<{ token: string; exp: number }> {
  const now = Math.floor(Date.now() / 1000)
  const exp = now + JWT_EXPIRY
  const claims: Claims = {
    iss: `${ctx.url}/auth/v1`,
    sub: u.id,
    aud: u.aud ?? 'authenticated',
    exp,
    iat: now,
    email: u.email ?? '',
    phone: '',
    app_metadata: u.raw_app_meta_data ?? {},
    user_metadata: u.raw_user_meta_data ?? {},
    role: u.role || 'authenticated',
    aal: 'aal1',
    amr: [{ method: 'password', timestamp: Math.floor(session.createdAt / 1000) }],
    session_id: session.id,
    is_anonymous: false,
  }
  return { token: await signJwt(claims, ctx.jwtSecret), exp }
}

async function sessionJson(ctx: Ctx, db: pg.PoolClient, u: UserRow, session: Session, refresh: string) {
  const { token, exp } = await accessToken(ctx, u, session)
  return {
    access_token: token,
    token_type: 'bearer',
    expires_in: exp - Math.floor(Date.now() / 1000),
    expires_at: exp,
    refresh_token: refresh,
    user: await userJson(ctx, db, u),
  }
}

// --- request helpers ---------------------------------------------------------

async function body(req: Request): Promise<Record<string, unknown>> {
  try {
    const b = await req.json()
    if (typeof b === 'object' && b !== null && !Array.isArray(b)) return b as Record<string, unknown>
  } catch {
    // fall through
  }
  throw badRequest('bad_json', 'Could not parse request body as JSON')
}

function checkPassword(password: unknown, required: string): string {
  if (typeof password !== 'string' || password === '') throw badRequest('validation_failed', required)
  if (password.length > MAX_PASSWORD) {
    throw badRequest('validation_failed', `Password cannot be longer than ${MAX_PASSWORD} characters`)
  }
  if ([...password].length < MIN_PASSWORD) {
    throw new AuthError(422, 'weak_password', `Password should be at least ${MIN_PASSWORD} characters.`,
      undefined, { weak_password: { reasons: ['length'] } })
  }
  return password
}

function checkEmail(email: unknown): string {
  if (typeof email !== 'string' || email === '') throw badRequest('validation_failed', 'An email address is required')
  if (email.length > 255) throw badRequest('validation_failed', 'An email address is too long')
  if (!EMAIL_RE.test(email)) {
    throw badRequest('validation_failed', 'Unable to validate email address: invalid format')
  }
  return email.toLowerCase()
}

type Authed = { claims: Claims; user: UserRow; session: Session | null }

/** GoTrue's requireAuthentication + loading the user and session from the JWT. */
async function requireUser(ctx: Ctx, req: Request, db: pg.PoolClient): Promise<Authed> {
  const jwt = bearerToken(req)
  if (!jwt) throw new AuthError(401, 'no_authorization', 'This endpoint requires a valid Bearer token')
  const v = await verifyJwt(jwt, ctx.jwtSecret)
  if (!v.ok) {
    const why = v.reason === 'expired' ? 'token has invalid claims: token is expired' : v.message
    throw forbidden('bad_jwt', `invalid JWT: unable to parse or verify signature, ${why}`)
  }
  const sub = v.claims.sub
  if (!sub) throw forbidden('bad_jwt', 'invalid claim: missing sub claim')
  if (!/^[0-9a-f-]{36}$/i.test(sub)) throw badRequest('bad_jwt', 'invalid claim: sub claim must be a UUID')
  const user = await findUserById(db, sub)
  if (!user) throw forbidden('user_not_found', 'User from sub claim in JWT does not exist')
  let session: Session | null = null
  const sid = v.claims.session_id
  if (sid) {
    session = ctx.sessions.sessions.get(sid) ?? null
    if (!session || session.userId !== user.id || session.userCreatedAt !== user.created_at.getTime()) {
      throw forbidden('session_not_found', 'Session from session_id claim in JWT does not exist')
    }
  }
  return { claims: v.claims, user, session }
}

/** time.ParseDuration for the forms GoTrue's ban_duration takes ("876000h", "1h30m", "90s"). */
function parseGoDuration(s: string): number | null {
  if (!/^(\d+(\.\d+)?(ns|us|µs|ms|s|m|h))+$/.test(s)) return null
  const unit: Record<string, number> = { ns: 1e-6, us: 1e-3, µs: 1e-3, ms: 1, s: 1e3, m: 6e4, h: 3.6e6 }
  let ms = 0
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)(ns|us|µs|ms|s|m|h)/g)) ms += Number(m[1]) * unit[m[2]]
  return ms
}

// --- endpoints ---------------------------------------------------------------

async function signup(ctx: Ctx, req: Request): Promise<Response> {
  const b = await body(req)
  if (b.phone !== undefined && b.phone !== '') throw new AuthError(501, 'not_implemented', 'Phone sign-ups are not supported by the emulator')
  const password = checkPassword(b.password, 'Signup requires a valid password')
  const email = checkEmail(b.email)
  const data = (typeof b.data === 'object' && b.data !== null ? b.data : {}) as Record<string, unknown>

  const existing = await asService(ctx, (db) => findUserByEmail(db, email))
  if (existing) throw new AuthError(422, 'user_already_exists', 'User already registered')

  return asService(ctx, async (db) => {
    let id: string
    try {
      await db.query('savepoint create_user')
      const { rows } = await db.query<{ id: string }>(
        `insert into auth.users (instance_id, aud, role, email, encrypted_password,
            confirmation_token, recovery_token, email_change_token_new, email_change,
            raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
         values ('00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $1,
                 extensions.crypt($2, extensions.gen_salt('bf', 10)), '', '', '', '',
                 '{"provider":"email","providers":["email"]}', $3, now(), now())
         returning id`,
        [email, password, JSON.stringify(data)],
      )
      id = rows[0].id
    } catch (err) {
      // GoTrue hides the database's message: the client only learns this.
      throw internal('Database error saving new user', err)
    }
    const identityData: Record<string, unknown> = {
      sub: id,
      email,
      email_verified: false,
      phone_verified: false,
    }
    for (const [k, v] of Object.entries(data)) if (!(k in identityData)) identityData[k] = v
    // Email confirmations are off: the user is confirmed at once, and GoTrue
    // copies the identity claims into the user's metadata.
    await db.query(
      `insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at)
       values ($1::text, $1::uuid, $2, 'email', now())`,
      [id, JSON.stringify({ ...identityData, email_verified: true })],
    )
    await db.query(
      `update auth.users
          set email_confirmed_at = now(),
              raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || $2::jsonb,
              updated_at = now()
        where id = $1`,
      [id, JSON.stringify({ sub: id, email, email_verified: true, phone_verified: false })],
    )
    const user = (await findUserById(db, id))!
    const session = ctx.sessions.create(user)
    ctx.sessions.lastSignIn.set(id, new Date().toISOString())
    return json(200, await sessionJson(ctx, db, user, session, session.active))
  })
}

async function passwordGrant(ctx: Ctx, req: Request): Promise<Response> {
  const b = await body(req)
  if (b.phone) throw new AuthError(501, 'not_implemented', 'Phone logins are not supported by the emulator')
  if (typeof b.email !== 'string' || b.email === '') throw badRequest('validation_failed', 'missing email or phone')
  const password = typeof b.password === 'string' ? b.password : ''
  return asService(ctx, async (db) => {
    const user = await findUserByEmail(db, b.email as string)
    if (!user || !user.encrypted_password) throw badRequest('invalid_credentials', INVALID_LOGIN)
    if (isBanned(user)) throw badRequest('user_banned', 'User is banned')
    const { rows } = await db.query<{ ok: boolean }>(
      `select encrypted_password = extensions.crypt($2, encrypted_password) as ok
         from auth.users where id = $1`,
      [user.id, password],
    )
    if (!rows[0]?.ok) throw badRequest('invalid_credentials', INVALID_LOGIN)
    if (!user.email_confirmed_at) throw badRequest('email_not_confirmed', 'Email not confirmed')
    const session = ctx.sessions.create(user)
    ctx.sessions.lastSignIn.set(user.id, new Date().toISOString())
    return json(200, await sessionJson(ctx, db, user, session, session.active))
  })
}

async function refreshGrant(ctx: Ctx, req: Request): Promise<Response> {
  const b = await body(req)
  const token = b.refresh_token
  if (typeof token !== 'string' || token === '') {
    return json(400, { error: 'invalid_request', error_description: 'refresh_token required' })
  }
  return asService(ctx, async (db) => {
    const rt = ctx.sessions.tokens.get(token)
    const session = rt && ctx.sessions.sessions.get(rt.sessionId)
    const user = session && (await findUserById(db, session.userId))
    if (!rt || !session || !user || user.created_at.getTime() !== session.userCreatedAt) {
      throw badRequest('refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found')
    }
    if (isBanned(user)) throw badRequest('user_banned', 'Invalid Refresh Token: User Banned')
    let issued: string
    if (rt.revokedAt !== null) {
      // A token already swapped may be reused for a short while (several tabs
      // refreshing at once); GoTrue then answers with the session's active token.
      if (Date.now() - rt.revokedAt <= REUSE_INTERVAL_MS && rt.next !== null) {
        issued = session.active
      } else {
        ctx.sessions.remove(session.id)
        throw badRequest('refresh_token_already_used', 'Invalid Refresh Token: Already Used')
      }
    } else {
      issued = ctx.sessions.newRefreshToken(session.id)
      rt.revokedAt = Date.now()
      rt.next = issued
      session.active = issued
    }
    return json(200, await sessionJson(ctx, db, user, session, issued))
  })
}

async function getUser(ctx: Ctx, req: Request): Promise<Response> {
  return asService(ctx, async (db) => {
    const { user } = await requireUser(ctx, req, db)
    return json(200, await userJson(ctx, db, user))
  })
}

async function logout(ctx: Ctx, req: Request): Promise<Response> {
  const scope = new URL(req.url).searchParams.get('scope') ?? 'global'
  if (!['global', 'local', 'others'].includes(scope)) {
    throw badRequest('validation_failed', `Unsupported logout scope "${scope}"`)
  }
  await asService(ctx, async (db) => {
    const { user, session } = await requireUser(ctx, req, db)
    if (session && scope === 'local') ctx.sessions.remove(session.id)
    else if (session && scope === 'others') ctx.sessions.logoutUser(user.id, session.id)
    else ctx.sessions.logoutUser(user.id)
  })
  return new Response(null, { status: 204 })
}

const ADMIN_ATTRS = new Set(['email', 'email_confirm', 'password', 'ban_duration'])

async function adminUpdateUser(ctx: Ctx, req: Request, id: string): Promise<Response> {
  const jwt = bearerToken(req)
  if (!jwt) throw new AuthError(401, 'no_authorization', 'This endpoint requires a valid Bearer token')
  const v = await verifyJwt(jwt, ctx.jwtSecret)
  if (!v.ok) throw forbidden('bad_jwt', `invalid JWT: unable to parse or verify signature, ${v.message}`)
  if (v.claims.role !== 'service_role' && v.claims.role !== 'supabase_admin') {
    throw forbidden('not_admin', 'User not allowed')
  }
  const b = await body(req)
  for (const k of Object.keys(b)) {
    if (!ADMIN_ATTRS.has(k)) throw new AuthError(501, 'not_implemented', `Updating "${k}" is not supported by the emulator`)
  }
  const email = b.email !== undefined ? checkEmail(b.email) : null
  const password = b.password !== undefined ? checkPassword(b.password, 'Password is required') : null
  let banUntil: 'none' | number | null = null
  if (b.ban_duration !== undefined) {
    if (b.ban_duration === 'none') banUntil = 'none'
    else {
      const ms = typeof b.ban_duration === 'string' ? parseGoDuration(b.ban_duration) : null
      if (ms === null) {
        throw badRequest('validation_failed', `invalid format for ban duration: time: invalid duration "${String(b.ban_duration)}"`)
      }
      banUntil = ms
    }
  }
  return asService(ctx, async (db) => {
    if (!/^[0-9a-f-]{36}$/i.test(id) || !(await findUserById(db, id))) {
      throw new AuthError(404, 'user_not_found', 'User not found')
    }
    if (email) {
      const other = await findUserByEmail(db, email)
      if (other && other.id !== id) {
        throw new AuthError(422, 'email_exists', 'A user with this email address has already been registered')
      }
    }
    try {
      await db.query('savepoint update_user')
      await db.query(
        `update auth.users set
           email = coalesce($2, email),
           email_confirmed_at = case when $3::boolean then coalesce(email_confirmed_at, now()) else email_confirmed_at end,
           encrypted_password = case when $4::text is null then encrypted_password
                                     else extensions.crypt($4, extensions.gen_salt('bf', 10)) end,
           banned_until = case when $5::text is null then banned_until
                               when $5::text = 'none' then null
                               else now() + make_interval(secs => $5::bigint) end,
           updated_at = now()
         where id = $1`,
        [id, email, b.email_confirm === true, password, banUntil === null ? null : banUntil === 'none' ? 'none' : Math.round(banUntil / 1000).toFixed(0)],
      )
      if (email) {
        await db.query(
          `update auth.identities
              set identity_data = identity_data || jsonb_build_object('email', $2::text), updated_at = now()
            where user_id = $1 and provider = 'email'`,
          [id, email],
        )
      }
    } catch (err) {
      throw internal('Database error updating user', err)
    }
    // A password change signs the user out everywhere (models.User.UpdatePassword).
    if (password) ctx.sessions.logoutUser(id)
    return json(200, await userJson(ctx, db, (await findUserById(db, id))!))
  })
}

export async function handleAuth(ctx: Ctx, req: Request, path: string): Promise<Response> {
  try {
    const url = new URL(req.url)
    let res: Response
    if (req.method === 'POST' && path === 'signup') res = await signup(ctx, req)
    else if (req.method === 'POST' && path === 'token') {
      const grant = url.searchParams.get('grant_type')
      if (grant === 'password') res = await passwordGrant(ctx, req)
      else if (grant === 'refresh_token') res = await refreshGrant(ctx, req)
      else throw new AuthError(501, 'not_implemented', `grant_type ${grant} is not supported by the emulator`)
    } else if (req.method === 'GET' && path === 'user') res = await getUser(ctx, req)
    else if (req.method === 'POST' && path === 'logout') res = await logout(ctx, req)
    else if (req.method === 'PUT' && /^admin\/users\/[^/]+$/.test(path)) {
      res = await adminUpdateUser(ctx, req, decodeURIComponent(path.slice('admin/users/'.length)))
    } else {
      throw new AuthError(501, 'not_implemented', `${req.method} /auth/v1/${path} is not supported by the emulator`)
    }
    if (hasNewApiVersion(req)) res.headers.set('X-Supabase-Api-Version', API_VERSION)
    return res
  } catch (err) {
    if (err instanceof AuthError) {
      if (err.status >= 500 && err.internal) console.error('emulator auth:', err.message, err.internal)
      return errorResponse(req, err)
    }
    throw err
  }
}
