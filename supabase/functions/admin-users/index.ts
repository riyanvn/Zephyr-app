// Deno entry point for the admin-users Edge Function. All logic is in
// handler.ts; this file only builds the real deps. Not type-checked by the
// Node build (it uses Deno globals); tests exercise handler.ts directly.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { type AdminUsersDeps, handleAdminUsers } from './handler.ts'

const url = Deno.env.get('SUPABASE_URL')!
const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

const noSession = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }

// Service key: used only for auth.admin.updateUserById.
const service = createClient(url, serviceKey, { auth: noSession })

/** A client that acts as the caller, so RLS and is_admin() see their JWT. */
const asCaller = (jwt: string) =>
  createClient(url, anonKey, {
    auth: noSession,
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  })

const deps: AdminUsersDeps = {
  async callerRpc(jwt, fn, args) {
    const { data, error, status } = await asCaller(jwt).rpc(fn, args)
    if (error) throw { status, code: error.code, message: error.message }
    return data
  },
  async callerProfile(jwt, userId) {
    const { data, error, status } = await asCaller(jwt)
      .from('profiles')
      .select('username, active')
      .eq('id', userId)
    if (error) throw { status, code: error.code, message: error.message }
    return data[0] ?? null
  },
  async updateAuthUser(userId, attrs) {
    const { error } = await service.auth.admin.updateUserById(userId, attrs)
    if (error) throw error
  },
}

Deno.serve((req) => handleAdminUsers(req, deps))
