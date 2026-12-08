// Shared by the emulator's services: the context every handler gets, the
// gateway's view of the caller, and small response helpers.
import type pg from 'pg'
import { type Claims, verifyJwt } from './jwt'
import type { SessionStore } from './auth'

export type Ctx = {
  pool: pg.Pool
  url: string
  jwtSecret: string
  anonKey: string
  serviceKey: string
  storageDir: string
  sessions: SessionStore
  /** PostgREST's max_rows: the most rows a table read or set-returning rpc answers with. */
  maxRows: number
}

// What Supabase's gateway (Kong's cors plugin) sends.
export const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS,TRACE,CONNECT',
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Expose-Headers':
    'Content-Range, Content-Length, Content-Type, Location, X-Supabase-Api-Version, x-sb-error-code',
  'Access-Control-Max-Age': '3600',
}

export function withCors(res: Response): Response {
  for (const [k, v] of Object.entries(CORS)) if (!res.headers.has(k)) res.headers.set(k, v)
  return res
}

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  })
}

export function bearerToken(req: Request): string | null {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.get('authorization') ?? '')
  return m ? m[1] : null
}

export function apiKey(req: Request): string | null {
  return req.headers.get('apikey') ?? new URL(req.url).searchParams.get('apikey')
}

/**
 * The JWT a Data API request runs as: the bearer token if there is one,
 * else the apikey (Supabase's gateway does the same).
 */
export function requestJwt(req: Request): string | null {
  return bearerToken(req) ?? apiKey(req)
}

export type Caller =
  | { ok: true; jwt: string; claims: Claims; role: 'anon' | 'authenticated' | 'service_role' }
  | { ok: false; reason: 'missing' | 'expired' | 'invalid'; message: string }

const ROLES = new Set(['anon', 'authenticated', 'service_role'])

export async function caller(ctx: Ctx, jwt: string | null): Promise<Caller> {
  if (!jwt) return { ok: false, reason: 'missing', message: 'missing token' }
  const v = await verifyJwt(jwt, ctx.jwtSecret)
  if (!v.ok) return v
  const role = v.claims.role
  if (typeof role !== 'string' || !ROLES.has(role)) {
    return { ok: false, reason: 'invalid', message: `role "${String(role)}" does not exist` }
  }
  return { ok: true, jwt, claims: v.claims, role: role as 'anon' | 'authenticated' | 'service_role' }
}

/** Quotes a Postgres identifier. */
export function ident(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

export type PgError = Error & {
  code?: string
  detail?: string
  hint?: string
}

export function isPgError(err: unknown): err is PgError {
  return (
    err instanceof Error &&
    typeof (err as PgError).code === 'string' &&
    /^[0-9A-Z]{5}$/.test((err as PgError).code!)
  )
}

/**
 * Runs fn in one transaction as PostgREST does for a request: `set local role`
 * to the JWT's role, request.jwt.claims set to the whole JWT payload, and the
 * Supabase search_path. Commits on success, rolls back on error or when
 * `rollback` is set.
 */
export async function withRole<T>(
  ctx: Ctx,
  who: { role: string; claims: Claims },
  opts: { readOnly?: boolean; method?: string; path?: string; rollback?: boolean },
  fn: (db: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const db = await ctx.pool.connect()
  try {
    await db.query(opts.readOnly ? 'begin isolation level read committed read only' : 'begin')
    await db.query(`set local role ${ident(who.role)}`)
    await db.query(
      `select set_config('request.jwt.claims', $1, true),
              set_config('request.method', $2, true),
              set_config('request.path', $3, true),
              set_config('search_path', 'public, extensions', true),
              set_config('timezone', 'UTC', true)`,
      [JSON.stringify(who.claims), opts.method ?? 'POST', opts.path ?? '/'],
    )
    const result = await fn(db)
    await db.query(opts.rollback ? 'rollback' : 'commit')
    return result
  } catch (err) {
    await db.query('rollback').catch(() => {})
    throw err
  } finally {
    db.release()
  }
}

/** Runs fn in one transaction as the superuser (GoTrue's and Storage's own access). */
export async function asService<T>(ctx: Ctx, fn: (db: pg.PoolClient) => Promise<T>): Promise<T> {
  const db = await ctx.pool.connect()
  try {
    await db.query('begin')
    await db.query(`select set_config('timezone', 'UTC', true)`)
    const result = await fn(db)
    await db.query('commit')
    return result
  } catch (err) {
    await db.query('rollback').catch(() => {})
    throw err
  } finally {
    db.release()
  }
}
