// Edge Functions (/functions/v1/<name>): admin-users and login. The deps are
// built exactly as each function's index.ts builds them on
// Supabase: supabase-js clients pointed back at this emulator, one with the
// caller's JWT for RPC and profile reads, one with the service key for
// auth.admin.updateUserById. So the function exercises the same REST and Auth
// paths here as in production.
import { createClient } from '@supabase/supabase-js'
import { type AdminUsersDeps, handleAdminUsers } from '../../supabase/functions/admin-users/handler'
import { type LoginClient, loginDeps } from '../../supabase/functions/login/deps'
import { handleLogin } from '../../supabase/functions/login/handler'
import { bearerToken, type Ctx, json, withCors } from './common'
import { verifyJwt } from './jwt'

const noSession = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }

function adminUsersDeps(ctx: Ctx): AdminUsersDeps {
  const service = createClient(ctx.url, ctx.serviceKey, { auth: noSession })
  const asCaller = (jwt: string) =>
    createClient(ctx.url, ctx.anonKey, {
      auth: noSession,
      global: { headers: { Authorization: `Bearer ${jwt}` } },
    })
  return {
    async callerRpc(jwt, fn, args) {
      const { data, error, status } = await asCaller(jwt).rpc(fn, args)
      if (error) throw { status, code: error.code, message: error.message }
      return data
    },
    async callerProfile(jwt, userId) {
      const { data, error, status } = await asCaller(jwt)
        .from('profiles')
        .select('phone, active')
        .eq('id', userId)
      if (error) throw { status, code: error.code, message: error.message }
      return (data[0] as { phone: string; active: boolean } | undefined) ?? null
    },
    async updateAuthUser(userId, attrs) {
      const { error } = await service.auth.admin.updateUserById(userId, attrs)
      if (error) throw error
    },
  }
}

export async function handleFunctions(ctx: Ctx, req: Request, name: string): Promise<Response> {
  // login runs without verify_jwt: the caller is not signed in yet.
  if (name === 'login') {
    const make = (key: string) => createClient(ctx.url, key, { auth: noSession }) as unknown as LoginClient
    return handleLogin(req, loginDeps(make(ctx.serviceKey), () => make(ctx.anonKey)))
  }
  if (name !== 'admin-users') {
    return withCors(json(404, { code: 'NOT_FOUND', message: 'Requested function was not found' }))
  }
  // verify_jwt (the default): the gateway checks the JWT before the function
  // runs. Preflights go through, so the function answers them itself; the
  // gateway's own refusals carry the gateway's CORS headers.
  if (req.method !== 'OPTIONS') {
    const jwt = bearerToken(req)
    if (!jwt) return withCors(json(401, { code: 401, message: 'Missing authorization header' }))
    if (!(await verifyJwt(jwt, ctx.jwtSecret)).ok) {
      return withCors(json(401, { code: 401, message: 'Invalid JWT' }))
    }
  }
  return handleAdminUsers(req, adminUsersDeps(ctx))
}
