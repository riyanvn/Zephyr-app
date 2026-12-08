// HS256 JWTs signed with the project's JWT secret, as Supabase's legacy
// (shared-secret) keys and GoTrue access tokens are.
import { errors, jwtVerify, SignJWT, type JWTPayload } from 'jose'

export type Claims = JWTPayload & {
  role?: string
  sub?: string
  session_id?: string
  [key: string]: unknown
}

export type VerifyResult =
  | { ok: true; claims: Claims }
  | { ok: false; reason: 'expired' | 'invalid'; message: string }

const key = (secret: string) => new TextEncoder().encode(secret)

export async function signJwt(claims: Claims, secret: string): Promise<string> {
  return new SignJWT(claims).setProtectedHeader({ alg: 'HS256', typ: 'JWT' }).sign(key(secret))
}

export async function verifyJwt(token: string, secret: string): Promise<VerifyResult> {
  try {
    const { payload } = await jwtVerify(token, key(secret), { algorithms: ['HS256'] })
    return { ok: true, claims: payload as Claims }
  } catch (err) {
    if (err instanceof errors.JWTExpired) {
      return { ok: false, reason: 'expired', message: 'token is expired' }
    }
    return { ok: false, reason: 'invalid', message: (err as Error).message }
  }
}

/** The API keys Supabase hands out: long-lived JWTs that carry only a role. */
export function apiKeyClaims(role: 'anon' | 'service_role'): Claims {
  // Same shape and expiry as the Supabase CLI's local demo keys.
  return { iss: 'supabase-demo', role, exp: 1983812996 }
}
