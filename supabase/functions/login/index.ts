// Deno entry point for the login Edge Function. All logic is in handler.ts and
// deps.ts. Not type-checked by the Node build (it uses Deno globals).
import { createClient } from 'npm:@supabase/supabase-js@2'
import { type LoginClient, loginDeps } from './deps.ts'
import { handleLogin } from './handler.ts'

const url = Deno.env.get('SUPABASE_URL')!
const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

const noSession = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }

const make = (key: string) => createClient(url, key, { auth: noSession }) as unknown as LoginClient
const deps = loginDeps(make(serviceKey), () => make(anonKey))

Deno.serve((req) => handleLogin(req, deps))
