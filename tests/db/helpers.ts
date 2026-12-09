import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

export type Db = pg.PoolClient

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const SHIM = join(ROOT, 'supabase/test-shim/00_supabase_shim.sql')
const MIGRATIONS = join(ROOT, 'supabase/migrations')
const SEED_FILE = join(ROOT, 'supabase/seed.sql')

export const DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://postgres@127.0.0.1:54322/postgres'

/** Fixed ids of the users created by supabase/seed.sql. */
export const SEED = {
  admin: 'a0000000-0000-4000-8000-000000000001',
  meera: 'a0000000-0000-4000-8000-000000000002',
  arjun: 'a0000000-0000-4000-8000-000000000003',
} as const

/** Login phones of the seed users (their login email is <phone>@residents.invalid). */
export const SEED_PHONES = {
  admin: '9000000001',
  meera: '9000000002',
  arjun: '9000000003',
} as const

/** Fixed ids of the groups created by supabase/seed.sql. */
export const SEED_GROUPS = {
  north: 1,
  south: 2,
} as const

/** Fixed ids of the products created by supabase/seed.sql. */
export const SEED_PRODUCTS = {
  /** Mango pickle: active, stock 20; North ₹120, South ₹130. */
  mango: 1,
  /** Lime pickle: active, stock 1; North ₹80, not listed in South. */
  lime: 2,
  /** Archived jam: active false, stock 10; not listed. */
  archived: 3,
} as const

/** Password of every seed user. */
export const SEED_PASSWORD = 'test-pass-1'

// numeric columns come back as numbers, as they do through the Data API's JSON.
pg.types.setTypeParser(1700, Number)

const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 4 })

export async function closeDb(): Promise<void> {
  await pool.end()
}

type Setup = { role?: 'authenticated' | 'anon'; claims?: Record<string, unknown> }

async function inTransaction<T>(setup: Setup, fn: (db: Db) => Promise<T>): Promise<T> {
  const db = await pool.connect()
  try {
    await db.query('begin')
    if (setup.role) await db.query(`set local role ${setup.role}`)
    if (setup.claims) {
      await db.query(`select set_config('request.jwt.claims', $1, true)`, [
        JSON.stringify(setup.claims),
      ])
    }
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

/** Runs fn in one transaction as the `authenticated` role with userId as the JWT subject. Commits on success. */
export function asUser<T>(userId: string, fn: (db: Db) => Promise<T>): Promise<T> {
  return inTransaction({ role: 'authenticated', claims: { sub: userId, role: 'authenticated' } }, fn)
}

/** Runs fn in one transaction as the `anon` role. Commits on success. */
export function asAnon<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  return inTransaction({ role: 'anon', claims: { role: 'anon' } }, fn)
}

/** Runs fn in one transaction as the superuser (bypasses RLS). Commits on success. */
export function asAdminDb<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  return inTransaction({}, fn)
}

const migrationFiles = () =>
  readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith('.sql'))
    .sort()

/** Applies the migrations from `from` onwards, each in its own transaction as `db push` does. */
export async function migrate(from: string): Promise<void> {
  for (const f of migrationFiles().filter((f) => f >= from)) {
    await asAdminDb((db) => db.query(readFileSync(join(MIGRATIONS, f), 'utf8')))
  }
}

/**
 * Drops and recreates schemas public, auth, storage and extensions, then applies
 * the Supabase shim, every migration in filename order, and the seed. With
 * `before` it stops ahead of that migration and skips the seed, to test how a
 * migration treats rows that already exist (apply the rest with migrate()).
 */
export async function resetDb(before?: string): Promise<void> {
  const migrations = migrationFiles().filter((f) => !before || f < before)
  const steps: [string, string][] = [
    [
      'drop schemas',
      'drop schema if exists public, auth, storage, extensions cascade',
    ],
    [SHIM, readFileSync(SHIM, 'utf8')],
    ...migrations.map((f): [string, string] => {
      const path = join(MIGRATIONS, f)
      return [path, readFileSync(path, 'utf8')]
    }),
    ...(before ? [] : [[SEED_FILE, readFileSync(SEED_FILE, 'utf8')] as [string, string]]),
  ]
  await asAdminDb(async (db) => {
    for (const [name, sql] of steps) {
      try {
        await db.query(sql)
      } catch (err) {
        throw new Error(`resetDb: ${name} failed: ${(err as Error).message}`, { cause: err })
      }
    }
  })
}

/**
 * Does in SQL what GoTrue does for supabase.auth.signUp({ email, password,
 * options: { data } }): inserts the auth.users row, which fires the profile
 * trigger. Returns the new user id.
 */
export async function signUpUser(
  email: string,
  password: string,
  data: Record<string, unknown>,
): Promise<string> {
  const withUsername = { username: `u_${Math.random().toString(36).slice(2, 12)}`, ...data }
  return asAdminDb(async (db) => {
    const { rows } = await db.query<{ id: string }>(
      `insert into auth.users (aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
       values ('authenticated', 'authenticated', $1, extensions.crypt($2, extensions.gen_salt('bf')), now(),
               '{"provider":"email","providers":["email"]}', $3)
       returning id`,
      [email, password, JSON.stringify(withUsername)],
    )
    return rows[0].id
  })
}

/** What GoTrue's password check does: the user id for email + password, or null. */
export async function checkPassword(email: string, password: string): Promise<string | null> {
  return asAdminDb(async (db) => {
    const { rows } = await db.query<{ id: string }>(
      `select id from auth.users
       where email = $1 and encrypted_password = extensions.crypt($2, encrypted_password)`,
      [email, password],
    )
    return rows[0]?.id ?? null
  })
}
