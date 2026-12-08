// admin-users: account changes that need the Supabase service key.
//
// POST /functions/v1/admin-users with the caller's JWT as the bearer token and
// a JSON body that is one of:
//   { action: "set_username", user_id, username }  -> 200 { username }
//   { action: "set_password", user_id, password }  -> 200 { ok: true }
//   { action: "set_active",   user_id, active }    -> 200 { active }
//
// The admin check and the profile changes run as the caller (callerRpc), so
// they go through is_admin() and the admin_set_* functions exactly as a call
// from the app would. Only the Auth change (login email, password, ban) uses
// the service key (updateAuthUser). If that Auth change fails after the
// profile has changed, the profile change is undone and the answer is 500.
//
// Deactivating bans the login for 100 years. Sessions already open keep a
// valid JWT until it expires, but every resident write checks profiles.active
// (account_inactive). There is no per-user "sign out everywhere" in the admin
// API, so none is attempted.
//
// Web-standard Request/Response only: this file is imported by the Deno
// wrapper (index.ts) and by the Vitest tests in Node.

export type AuthUserAttrs = {
  email?: string
  email_confirm?: boolean
  password?: string
  ban_duration?: string
}

export type AdminUsersDeps = {
  /**
   * Calls public.<fn>(args) as the caller identified by jwt and returns its
   * value. Throws { code, message } for a database error (P0001 with the
   * app's message for the app's own errors) and { status: 401 } if the token
   * is refused.
   */
  callerRpc(jwt: string, fn: string, args: Record<string, unknown>): Promise<unknown>
  /** The profile as the caller can see it under RLS, or null. */
  callerProfile(jwt: string, userId: string): Promise<{ username: string; active: boolean } | null>
  /** auth.admin.updateUserById with the service key. Throws on failure. */
  updateAuthUser(userId: string, attrs: AuthUserAttrs): Promise<void>
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const USERNAME_DOMAIN = '@residents.invalid'
const MIN_PASSWORD = 6
/** bcrypt ignores everything past 72 bytes; GoTrue refuses longer passwords. */
const MAX_PASSWORD_BYTES = 72
const BAN_FOREVER = '876000h'
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** P0001 messages from the database, and the status each one gets. */
const APP_ERRORS: Record<string, number> = {
  not_admin: 403,
  profile_not_found: 404,
  invalid_username: 400,
  username_taken: 409,
  last_admin: 409,
  cannot_deactivate_self: 409,
}

class HttpError extends Error {
  readonly status: number
  constructor(status: number, code: string) {
    super(code)
    this.status = status
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  })
}

type DepError = { status?: unknown; code?: unknown; message?: unknown }

/** Turns an error thrown by a dep into the answer, if it is one we expect. */
function known(err: unknown): HttpError | null {
  if (err instanceof HttpError) return err
  if (typeof err !== 'object' || err === null) return null
  const e = err as DepError
  if (e.status === 401) return new HttpError(401, 'unauthorized')
  if (e.code === 'P0001' && typeof e.message === 'string' && e.message in APP_ERRORS) {
    return new HttpError(APP_ERRORS[e.message], e.message)
  }
  return null
}

function bearer(req: Request): string | null {
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.get('Authorization') ?? '')
  return m ? m[1] : null
}

type Body = Record<string, unknown>

function field<T>(body: Body, name: string, ok: (v: unknown) => v is T): T {
  const v = body[name]
  if (!ok(v)) throw new HttpError(400, 'invalid_request')
  return v
}
const isString = (v: unknown): v is string => typeof v === 'string'
const isBoolean = (v: unknown): v is boolean => typeof v === 'boolean'
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v)

/**
 * The Auth change, with any failure turned into a plain internal error: a 401
 * or 4xx from the service-key call says nothing about the caller.
 */
async function updateAuth(deps: AdminUsersDeps, userId: string, attrs: AuthUserAttrs) {
  try {
    await deps.updateAuthUser(userId, attrs)
  } catch (err) {
    throw new Error('admin-users: Auth update failed', { cause: err })
  }
}

/** Runs an Auth change; if it fails, undoes the profile change and rethrows. */
async function withUndo(
  change: () => Promise<void>,
  undo: () => Promise<unknown>,
  /** What an admin needs to repair it by hand if the undo fails too. */
  repair: string,
): Promise<void> {
  try {
    await change()
  } catch (err) {
    try {
      await undo()
    } catch (undoErr) {
      console.error(`admin-users: undo failed; profile and Auth now disagree. ${repair}`, undoErr)
    }
    throw err
  }
}

async function dispatch(jwt: string, body: Body, deps: AdminUsersDeps): Promise<Response> {
  const action = body.action
  if (action !== 'set_username' && action !== 'set_password' && action !== 'set_active') {
    throw new HttpError(400, 'invalid_action')
  }
  const userId = field(body, 'user_id', isUuid)
  const username = action === 'set_username' ? field(body, 'username', isString) : ''
  const password = action === 'set_password' ? field(body, 'password', isString) : ''
  const active = action === 'set_active' ? field(body, 'active', isBoolean) : false

  // Admin first, so a non-admin learns nothing about the target or the input.
  if ((await deps.callerRpc(jwt, 'is_admin', {})) !== true) {
    throw new HttpError(403, 'not_admin')
  }
  const before = await deps.callerProfile(jwt, userId)
  if (!before) throw new HttpError(404, 'profile_not_found')

  switch (action) {
    case 'set_username': {
      const stored = (await deps.callerRpc(jwt, 'admin_set_username', {
        p_user_id: userId,
        p_username: username,
      })) as string
      // Profile first: the auth.users trigger only accepts the email of the
      // username the profile already has.
      await withUndo(
        () => updateAuth(deps, userId, { email: stored + USERNAME_DOMAIN, email_confirm: true }),
        () =>
          deps.callerRpc(jwt, 'admin_set_username', {
            p_user_id: userId,
            p_username: before.username,
          }),
        `set_username user_id=${userId}: profile username is now "${stored}", ` +
          `Auth email is still "${before.username}${USERNAME_DOMAIN}". ` +
          `Set the username back to "${before.username}", or retry the change.`,
      )
      return json(200, { username: stored })
    }
    case 'set_password': {
      if (password.length < MIN_PASSWORD) throw new HttpError(400, 'password_too_short')
      if (new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES) {
        throw new HttpError(400, 'password_too_long')
      }
      await updateAuth(deps, userId, { password })
      return json(200, { ok: true })
    }
    case 'set_active': {
      await deps.callerRpc(jwt, 'admin_set_active', { p_user_id: userId, p_active: active })
      await withUndo(
        () => updateAuth(deps, userId, { ban_duration: active ? 'none' : BAN_FOREVER }),
        () =>
          deps.callerRpc(jwt, 'admin_set_active', { p_user_id: userId, p_active: before.active }),
        `set_active user_id=${userId}: profile active is now ${active}, ` +
          `Auth ban was not changed (active was ${before.active}).`,
      )
      return json(200, { active })
    }
  }
}

export async function handleAdminUsers(req: Request, deps: AdminUsersDeps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS })
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' })

  const jwt = bearer(req)
  if (!jwt) return json(401, { error: 'unauthorized' })

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return json(400, { error: 'invalid_request' })
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return json(400, { error: 'invalid_request' })
  }

  try {
    return await dispatch(jwt, body as Body, deps)
  } catch (err) {
    const answer = known(err)
    if (answer) return json(answer.status, { error: answer.message })
    console.error('admin-users: internal error', err)
    return json(500, { error: 'internal' })
  }
}
