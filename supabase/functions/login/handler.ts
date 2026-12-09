// login: sign in with a username and password.
//
// POST /functions/v1/login  { username, password }
//   200 { access_token, refresh_token }
//   401 { error: "invalid_credentials" }
//
// The Auth login email is built from the phone number, so the lookup happens
// here, with the service key, and only a session ever leaves: a caller without
// the password learns neither the phone number nor whether the name exists.
// The password itself is checked by Supabase Auth.
//
// Web-standard Request/Response only: imported by the Deno wrapper (index.ts),
// the Vitest tests and the local emulator.

export type SignInResult = { access_token: string; refresh_token: string } | { error: string }

export type LoginDeps = {
  /** Phone of the account with this username, or null. Needs the service key. */
  phoneForUsername(username: string): Promise<string | null>
  /** Supabase Auth password grant. Returns the session, or Auth's error code. */
  signIn(email: string, password: string): Promise<SignInResult>
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const LOGIN_DOMAIN = '@residents.invalid'
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{1,29}$/
/** bcrypt ignores everything past 72 bytes; Auth refuses longer passwords. */
const MAX_PASSWORD_BYTES = 72
/** No account has this phone (numbers start 6-9). */
const NO_SUCH_PHONE = '0000000000'

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  })

const refused = () => json(401, { error: 'invalid_credentials' })

export async function handleLogin(req: Request, deps: LoginDeps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS })
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' })

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return json(400, { error: 'invalid_request' })
  }
  const { username, password } = (body ?? {}) as { username?: unknown; password?: unknown }
  if (typeof username !== 'string' || typeof password !== 'string') {
    return json(400, { error: 'invalid_request' })
  }

  const name = username.trim().toLowerCase()
  if (!USERNAME_RE.test(name) || !/[a-z]/.test(name)) return refused()
  if (new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES) return refused()

  try {
    const phone = await deps.phoneForUsername(name)
    // Check a password even for an unknown name, so both take the same path.
    const result = await deps.signIn((phone ?? NO_SUCH_PHONE) + LOGIN_DOMAIN, password)
    if ('error' in result) {
      if (result.error === 'user_banned') return json(403, { error: result.error })
      if (result.error === 'over_request_rate_limit') return json(429, { error: result.error })
      return refused()
    }
    return json(200, { access_token: result.access_token, refresh_token: result.refresh_token })
  } catch (err) {
    console.error('login: internal error', err)
    return json(500, { error: 'internal' })
  }
}
