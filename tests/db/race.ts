// Helpers for tests that run two transactions against each other.
import pg from 'pg'
import { asAdminDb, DATABASE_URL } from './helpers'

/** A connection with an open transaction, acting as `authenticated` for userId (or as superuser). */
export type Session = { client: pg.Client; pid: number }

let open: pg.Client[] = []

export async function session(userId: string | null): Promise<Session> {
  const client = new pg.Client({ connectionString: DATABASE_URL })
  open.push(client)
  await client.connect()
  const { rows } = await client.query<{ pid: number }>('select pg_backend_pid() as pid')
  await client.query('begin')
  if (userId) {
    await client.query('set local role authenticated')
    await client.query(`select set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub: userId, role: 'authenticated' }),
    ])
  }
  return { client, pid: rows[0].pid }
}

/** Resolves once every listed backend is blocked waiting for a lock. */
export async function waitUntilBlocked(pids: number[]): Promise<void> {
  const deadline = Date.now() + 3000
  for (;;) {
    const { rows } = await asAdminDb((db) =>
      db.query<{ n: number }>(
        `select count(*)::int as n from pg_stat_activity
         where pid = any($1) and wait_event_type = 'Lock'`,
        [pids],
      ),
    )
    if (rows[0].n === pids.length) return
    if (Date.now() > deadline) throw new Error(`backends ${pids} never blocked on a lock`)
    await new Promise((r) => setTimeout(r, 20))
  }
}

/**
 * Starts both queries at once, each in its own open transaction. Waits until
 * one has finished and the other is blocked on a row lock (or also finished),
 * then commits the first. Returns both settled results.
 */
export async function race(sessions: Session[], sqls: [string, unknown[]][]) {
  const done = [false, false]
  const calls = sessions.map(({ client }, i) =>
    client.query(sqls[i][0], sqls[i][1]).finally(() => {
      done[i] = true
    }),
  )
  calls.forEach((c) => c.catch(() => {}))
  const deadline = Date.now() + 3000
  while (!done.some(Boolean)) {
    if (Date.now() > deadline) throw new Error('neither call finished')
    await new Promise((r) => setTimeout(r, 10))
  }
  const first = done.indexOf(true)
  const second = 1 - first
  const secondBlocked = !done[second]
  if (secondBlocked) await waitUntilBlocked([sessions[second].pid])
  await sessions[first].client.query('commit')
  const results = await Promise.allSettled(calls)
  return { first, second, secondBlocked, results }
}

/** Ends every connection opened by session(). Call in afterEach. */
export async function closeSessions(): Promise<void> {
  await Promise.all(open.map((c) => c.end().catch(() => {})))
  open = []
}
