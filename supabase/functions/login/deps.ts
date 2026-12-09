// The real deps of the login function, built from two supabase-js clients. The
// Deno entry point and the local emulator both use this, so they take the same
// REST and Auth paths.
import type { LoginDeps } from './handler.ts'

/** The part of supabase-js used here. Callers cast: matching its generic types exactly is too deep for tsc. */
export type LoginClient = {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): PromiseLike<{ data: unknown; error: unknown }>
    }
  }
  auth: {
    signInWithPassword(credentials: { email: string; password: string }): Promise<{
      data: { session: { access_token: string; refresh_token: string } | null }
      error: { code?: string; message: string } | null
    }>
  }
}

/** service: has the service key. visitor: a fresh anon client for one sign-in. */
export function loginDeps(service: LoginClient, visitor: () => LoginClient): LoginDeps {
  return {
    async phoneForUsername(username) {
      const { data, error } = await service.from('profiles').select('phone').eq('username', username)
      if (error) throw error
      return (data as { phone: string }[])[0]?.phone ?? null
    },
    async signIn(email, password) {
      const { data, error } = await visitor().auth.signInWithPassword({ email, password })
      if (error || !data.session) return { error: error?.code ?? 'invalid_credentials' }
      return data.session
    },
  }
}
