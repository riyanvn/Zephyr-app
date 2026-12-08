// PostgREST (/rest/v1) for the subset of the Data API the app may use:
//   GET    /rest/v1/<table>?select=*|a,b&<col>=eq.<v>&order=<col>.asc|desc
//   POST   /rest/v1/<table>            insert (object or array), Prefer: return=representation
//   PATCH  /rest/v1/<table>?<col>=eq.<v>
//   DELETE /rest/v1/<table>?<col>=eq.<v>
//   POST   /rest/v1/rpc/<fn>           named JSON arguments
// Queries are built the way PostgREST builds them (json_to_record(set) for
// bodies, RETURNING 1 when nothing is selected, read-only transactions for
// GET and for stable functions), so RLS, grants and errors behave the same.
// Like PostgREST with max_rows set, table reads and set-returning functions
// answer at most ctx.maxRows rows, silently.
// Everything else answers 501.
import type pg from 'pg'
import { caller, type Ctx, ident, isPgError, json, requestJwt, withRole } from './common'
import type { Claims } from './jwt'

type Who = { role: string; claims: Claims }

class RestError extends Error {
  readonly status: number
  readonly code: string
  readonly details: string | null
  readonly hint: string | null
  readonly headers: Record<string, string>
  constructor(
    status: number,
    code: string,
    message: string,
    details: string | null = null,
    hint: string | null = null,
    headers: Record<string, string> = {},
  ) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
    this.hint = hint
    this.headers = headers
  }
}

const unsupported = (what: string) =>
  new RestError(501, 'EMU501', `${what} is not supported by the emulator`, null,
    'Keep data access within the subset in docs/superpowers/plans/2026-12-08-test-environment-addendum.md')

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/

function checkIdent(name: string, what: string): string {
  if (!IDENT.test(name)) throw unsupported(`${what} "${name}"`)
  return name
}

/** PostgREST's status for a database error (PostgREST.Error.mapSQLtoHTTP). */
export function pgStatus(code: string, message: string, authed: boolean): number {
  const p2 = code.slice(0, 2)
  if (p2 === '08') return 503
  if (p2 === '09') return 500
  if (p2 === '0L' || p2 === '0P') return 403
  if (code === '23503' || code === '23505') return 409
  if (code === '25006') return 405
  if (code === '21000') return message.endsWith('requires a WHERE clause') ? 400 : 500
  if (code === '22023') return message.startsWith('role') && message.endsWith('does not exist') ? 401 : 400
  if (p2 === '25') return 500
  if (p2 === '28') return 403
  if (['2D', '38', '39', '3B', '40'].includes(p2)) return 500
  if (code === '53400') return 500
  if (p2 === '53') return 503
  if (p2 === '54' || p2 === '55') return 500
  if (code === '57P01') return 503
  if (p2 === '57' || p2 === '58' || p2 === 'F0' || p2 === 'HV') return 500
  if (code === 'P0001') return 400
  if (p2 === 'P0') return 500
  if (p2 === 'XX') return 500
  if (code === '42883') return 404
  if (code === '42P01') return 404
  if (code === '42P17') return 500
  if (code === '42501') return authed ? 403 : 401
  if (p2 === 'PT') {
    const n = Number(code.slice(2))
    return Number.isInteger(n) && n >= 100 && n <= 599 ? n : 500
  }
  return 400
}

function errorResponse(e: RestError): Response {
  return json(
    e.status,
    { code: e.code, details: e.details, hint: e.hint, message: e.message },
    e.headers,
  )
}

// --- request parsing ---------------------------------------------------------

type Order = { col: string; dir: 'asc' | 'desc'; nulls?: 'first' | 'last' }

type Query = {
  select: string[] | '*'
  filters: { col: string; value: string }[]
  order: Order[]
  columns: string[] | null
}

const RESERVED = new Set(['select', 'order', 'columns'])

function parseSelect(raw: string | null): string[] | '*' {
  if (raw === null || raw === '' || raw === '*') return '*'
  return raw.split(',').map((c) => checkIdent(c, 'select item'))
}

function parseQuery(url: URL): Query {
  const q: Query = { select: '*', filters: [], order: [], columns: null }
  for (const key of new Set(url.searchParams.keys())) {
    if (url.searchParams.getAll(key).length > 1) throw unsupported(`repeated query parameter "${key}"`)
  }
  for (const [key, value] of url.searchParams) {
    if (key === 'select') q.select = parseSelect(value)
    else if (key === 'order') {
      q.order = value.split(',').map((term) => {
        const m = /^([A-Za-z_][A-Za-z0-9_]*)(?:\.(asc|desc))?(?:\.(nullsfirst|nullslast))?$/.exec(term)
        if (!m) throw unsupported(`order term "${term}"`)
        return {
          col: m[1],
          dir: (m[2] ?? 'asc') as 'asc' | 'desc',
          nulls: m[3] ? (m[3] === 'nullsfirst' ? 'first' : 'last') : undefined,
        }
      })
    } else if (key === 'columns') {
      q.columns = value.split(',').map((c) => checkIdent(c.replace(/^"(.*)"$/, '$1'), 'column'))
    } else if (key === 'apikey') {
      // The gateway accepts the key as a query parameter; PostgREST never sees it.
    } else {
      if (RESERVED.has(key) || !IDENT.test(key)) throw unsupported(`query parameter "${key}"`)
      if (!value.startsWith('eq.')) throw unsupported(`filter "${key}=${value}" (only eq. is)`)
      q.filters.push({ col: key, value: value.slice(3) })
    }
  }
  return q
}

type Prefer = { representation: boolean }

function parsePrefer(req: Request): Prefer {
  const out: Prefer = { representation: false }
  for (const raw of (req.headers.get('prefer') ?? '').split(',')) {
    const p = raw.trim()
    if (p === '') continue
    if (p === 'return=representation') out.representation = true
    else if (p === 'return=minimal') out.representation = false
    else throw unsupported(`Prefer: ${p}`)
  }
  return out
}

function checkProfile(req: Request) {
  for (const h of ['accept-profile', 'content-profile']) {
    const v = req.headers.get(h)
    if (v !== null && v !== 'public') {
      throw new RestError(406, 'PGRST106', 'Invalid schema: ' + v, null,
        'Only the following schemas are exposed: public, graphql_public')
    }
  }
  const accept = req.headers.get('accept')
  if (accept && !/^(\*\/\*|application\/json)(;.*)?$/.test(accept.split(',')[0].trim())) {
    throw unsupported(`Accept: ${accept}`)
  }
}

// --- schema cache ------------------------------------------------------------

type Column = { name: string; type: string }

async function tableColumns(ctx: Ctx, table: string): Promise<Column[]> {
  const { rows } = await ctx.pool.query<{ name: string; type: string }>(
    `select a.attname as name, format_type(a.atttypid, a.atttypmod) as type
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
      where n.nspname = 'public' and c.relname = $1 and c.relkind in ('r', 'v', 'm', 'f', 'p')
      order by a.attnum`,
    [table],
  )
  if (rows.length === 0) {
    throw new RestError(404, 'PGRST205', `Could not find the table 'public.${table}' in the schema cache`)
  }
  return rows
}

type Routine = {
  args: { name: string; type: string; hasDefault: boolean }[]
  returnsSet: boolean
  returnsVoid: boolean
  returnsScalar: boolean
  readOnly: boolean
}

async function findRoutine(ctx: Ctx, fn: string, keys: string[]): Promise<Routine> {
  const { rows } = await ctx.pool.query<{
    argnames: string[] | null
    argmodes: string[] | null
    argtypes: string[]
    nargdefaults: number
    retset: boolean
    rettype: string
    typtype: string
    volatile: string
  }>(
    `select p.proargnames as argnames, p.proargmodes::text[] as argmodes,
            array(select format_type(t, null) from unnest(coalesce(p.proallargtypes, p.proargtypes::oid[])) as t) as argtypes,
            p.pronargdefaults as nargdefaults, p.proretset as retset,
            format_type(p.prorettype, null) as rettype, t.typtype::text as typtype,
            p.provolatile::text as volatile
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       join pg_type t on t.oid = p.prorettype
      where n.nspname = 'public' and p.proname = $1 and p.prokind = 'f'`,
    [fn],
  )
  for (const r of rows) {
    const inputs: { name: string; type: string }[] = []
    let unnamed = false
    r.argtypes.forEach((type, i) => {
      const mode = r.argmodes?.[i] ?? 'i'
      if (mode === 'i' || mode === 'b' || mode === 'v') {
        const name = r.argnames?.[i] ?? ''
        if (!name) unnamed = true
        inputs.push({ name, type })
      }
    })
    if (unnamed) continue
    const args = inputs.map((a, i) => ({ ...a, hasDefault: i >= inputs.length - r.nargdefaults }))
    const names = new Set(args.map((a) => a.name))
    if (!keys.every((k) => names.has(k))) continue
    if (!args.every((a) => a.hasDefault || keys.includes(a.name))) continue
    const composite = r.typtype === 'c' || r.rettype === 'record'
    return {
      args: args.filter((a) => keys.includes(a.name)),
      returnsSet: r.retset,
      returnsVoid: r.rettype === 'void',
      returnsScalar: !composite,
      readOnly: r.volatile === 's' || r.volatile === 'i',
    }
  }
  const sig = [...keys].sort().join(', ')
  throw new RestError(
    404,
    'PGRST202',
    `Could not find the function public.${fn}${keys.length ? `(${sig})` : ' without parameters'} in the schema cache`,
    `Searched for the function public.${fn} with ${keys.length ? `parameters ${sig}` : 'no parameters'} or with a single unnamed json/jsonb parameter, but no matches were found in the schema cache.`,
  )
}

// --- SQL building ------------------------------------------------------------

const T = (table: string) => `${ident('public')}.${ident(table)}`

function selectList(table: string, select: string[] | '*'): string {
  return select === '*' ? `${T(table)}.*` : select.map((c) => `${T(table)}.${ident(c)}`).join(', ')
}

function whereClause(table: string, q: Query, params: unknown[]): string {
  if (q.filters.length === 0) return ''
  return (
    ' where ' +
    q.filters
      .map((f) => {
        params.push(f.value)
        return `${T(table)}.${ident(f.col)} = $${params.length}`
      })
      .join(' and ')
  )
}

function orderClause(table: string, q: Query): string {
  if (q.order.length === 0) return ''
  return (
    ' order by ' +
    q.order
      .map((o) => `${T(table)}.${ident(o.col)} ${o.dir}${o.nulls ? ` nulls ${o.nulls}` : ''}`)
      .join(', ')
  )
}

/** Wraps a statement the way PostgREST does and returns the JSON body text and row count. */
async function runWrapped(
  db: pg.PoolClient,
  source: string,
  params: unknown[],
): Promise<{ body: string; count: number }> {
  const { rows } = await db.query<{ body: string; count: string }>(
    `with pgrst_source as (${source})
     select coalesce(json_agg(_postgrest_t), '[]')::text as body, count(_postgrest_t) as count
       from (select * from pgrst_source) _postgrest_t`,
    params,
  )
  return { body: rows[0].body, count: Number(rows[0].count) }
}

/** The FROM part that turns the JSON body into typed rows (PostgREST's fromJsonBodyF). */
function fromJsonBody(cols: Column[], isArray: boolean, param: string): string {
  const typed = cols.map((c) => `${ident(c.name)} ${c.type}`).join(', ')
  const names = cols.map((c) => ident(c.name)).join(', ')
  const fn = isArray ? 'json_to_recordset' : 'json_to_record'
  return (
    `from (select ${param}::json as json_data) pgrst_payload, ` +
    `lateral (select ${names} from ${fn}(pgrst_payload.json_data) as _(${typed})) pgrst_body`
  )
}

function bodyColumns(table: string, all: Column[], keys: string[]): Column[] {
  return keys.map((k) => {
    const c = all.find((x) => x.name === k)
    if (!c) {
      throw new RestError(400, 'PGRST204', `Could not find the '${k}' column of '${table}' in the schema cache`)
    }
    return c
  })
}

function contentRange(count: number): string {
  return count === 0 ? '*/*' : `0-${count - 1}/*`
}

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8' }

// --- handlers ----------------------------------------------------------------

async function readBody(req: Request): Promise<unknown> {
  const text = await req.text()
  if (text.trim() === '') return undefined
  try {
    return JSON.parse(text)
  } catch {
    throw new RestError(400, 'PGRST102', 'Empty or invalid json')
  }
}

async function handleTable(ctx: Ctx, req: Request, who: Who, table: string): Promise<Response> {
  checkIdent(table, 'table')
  const url = new URL(req.url)
  const q = parseQuery(url)
  const prefer = parsePrefer(req)
  const cols = await tableColumns(ctx, table)
  const path = url.pathname.replace(/^\/rest\/v1/, '')

  switch (req.method) {
    case 'GET': {
      if (q.columns) throw unsupported('columns on GET')
      const params: unknown[] = []
      const sql =
        `select ${selectList(table, q.select)} from ${T(table)}` +
        whereClause(table, q, params) +
        orderClause(table, q) +
        ` limit ${ctx.maxRows}`
      const { body, count } = await withRole(ctx, who, { readOnly: true, method: 'GET', path }, (db) =>
        runWrapped(db, sql, params),
      )
      return new Response(body, {
        status: 200,
        headers: { ...JSON_HEADERS, 'Content-Range': contentRange(count) },
      })
    }
    case 'POST': {
      if (q.filters.length || q.order.length) throw unsupported('filters or order on insert')
      const payload = await readBody(req)
      const isArray = Array.isArray(payload)
      const rowsIn = isArray ? (payload as unknown[]) : [payload]
      if (rowsIn.length === 0 || !rowsIn.every((r) => typeof r === 'object' && r !== null && !Array.isArray(r))) {
        throw unsupported('an insert body that is not a non-empty object or array of objects')
      }
      let keys = q.columns ?? Object.keys(rowsIn[0] as object)
      if (!q.columns && isArray) {
        const first = JSON.stringify([...keys].sort())
        if (!rowsIn.every((r) => JSON.stringify(Object.keys(r as object).sort()) === first)) {
          throw new RestError(400, 'PGRST102', 'All object keys must match')
        }
      }
      if (keys.length === 0) throw unsupported('an insert with no columns')
      keys = [...new Set(keys)]
      const iCols = bodyColumns(table, cols, keys)
      const names = iCols.map((c) => ident(c.name))
      const returning = prefer.representation ? selectList(table, q.select) : '1'
      const sql =
        `insert into ${T(table)} (${names.join(', ')}) ` +
        `select ${names.map((n) => `pgrst_body.${n}`).join(', ')} ` +
        fromJsonBody(iCols, isArray, '$1') +
        ` returning ${returning}`
      const { body, count } = await withRole(ctx, who, { method: 'POST', path }, (db) =>
        runWrapped(db, sql, [JSON.stringify(payload)]),
      )
      if (!prefer.representation) {
        return new Response(null, { status: 201, headers: { 'Content-Range': `*/*` } })
      }
      return new Response(body, {
        status: 201,
        headers: { ...JSON_HEADERS, 'Content-Range': contentRange(count) },
      })
    }
    case 'PATCH':
    case 'DELETE': {
      if (q.order.length || q.columns) throw unsupported(`order or columns on ${req.method}`)
      const verb = req.method === 'PATCH' ? 'UPDATE' : 'DELETE'
      if (q.filters.length === 0) {
        // Supabase loads pg-safeupdate for the Data API.
        throw new RestError(400, '21000', `${verb} requires a WHERE clause`)
      }
      const params: unknown[] = []
      const returning = prefer.representation ? selectList(table, q.select) : '1'
      let sql: string
      if (req.method === 'PATCH') {
        const payload = await readBody(req)
        if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
          throw unsupported('an update body that is not one object')
        }
        const keys = Object.keys(payload)
        if (keys.length === 0) throw unsupported('an update with no columns')
        const uCols = bodyColumns(table, cols, keys)
        params.push(JSON.stringify(payload))
        sql =
          `update ${T(table)} set ` +
          uCols.map((c) => `${ident(c.name)} = pgrst_body.${ident(c.name)}`).join(', ') +
          ' ' +
          fromJsonBody(uCols, false, '$1') +
          whereClause(table, q, params) +
          ` returning ${returning}`
      } else {
        sql = `delete from ${T(table)}` + whereClause(table, q, params) + ` returning ${returning}`
      }
      const { body, count } = await withRole(ctx, who, { method: req.method, path }, (db) =>
        runWrapped(db, sql, params),
      )
      if (!prefer.representation) {
        return new Response(null, { status: 204, headers: { 'Content-Range': `*/*` } })
      }
      return new Response(body, {
        status: 200,
        headers: { ...JSON_HEADERS, 'Content-Range': contentRange(count) },
      })
    }
    default:
      throw unsupported(`${req.method} on a table`)
  }
}

async function handleRpc(ctx: Ctx, req: Request, who: Who, fn: string): Promise<Response> {
  checkIdent(fn, 'function')
  if (req.method !== 'POST') throw unsupported(`${req.method} on rpc (only POST is)`)
  const url = new URL(req.url)
  for (const key of url.searchParams.keys()) {
    if (key !== 'apikey') throw unsupported(`query parameter "${key}" on rpc`)
  }
  parsePrefer(req)
  const payload = (await readBody(req)) ?? {}
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw unsupported('rpc arguments that are not one JSON object')
  }
  const keys = Object.keys(payload)
  const routine = await findRoutine(ctx, fn, keys)
  const call = `${T(fn)}(${routine.args.map((a) => `${ident(a.name)} := pgrst_body.${ident(a.name)}`).join(', ')})`
  const from = routine.args.length
    ? fromJsonBody(routine.args, false, '$1') + ', lateral '
    : 'from '
  const params = routine.args.length ? [JSON.stringify(payload)] : []
  const limit = routine.returnsSet ? ` limit ${ctx.maxRows}` : ''
  const source = routine.returnsScalar
    ? `select pgrst_call.pgrst_scalar ${from}(select ${call} pgrst_scalar) pgrst_call${limit}`
    : `select pgrst_call.* ${from}${call} pgrst_call${limit}`
  const agg = routine.returnsScalar
    ? routine.returnsSet
      ? `coalesce(json_agg(_postgrest_t.pgrst_scalar), '[]')`
      : `coalesce(json_agg(_postgrest_t.pgrst_scalar)->0, 'null')`
    : routine.returnsSet
      ? `coalesce(json_agg(_postgrest_t), '[]')`
      : `coalesce(json_agg(_postgrest_t)->0, 'null')`
  const body = await withRole(
    ctx,
    who,
    { readOnly: routine.readOnly, method: 'POST', path: `/rpc/${fn}` },
    async (db) => {
      const { rows } = await db.query<{ body: string }>(
        `with pgrst_source as (${source}) select ${agg}::text as body from (select * from pgrst_source) _postgrest_t`,
        params,
      )
      return rows[0].body
    },
  )
  if (routine.returnsVoid) return new Response(null, { status: 204 })
  return new Response(body, { status: 200, headers: JSON_HEADERS })
}

export async function handleRest(ctx: Ctx, req: Request, path: string): Promise<Response> {
  let authed = false
  try {
    const who = await caller(ctx, requestJwt(req))
    if (!who.ok) {
      const expired = who.reason === 'expired'
      const message = expired ? 'JWT expired' : 'JWT cryptographic operation failed'
      throw new RestError(401, expired ? 'PGRST303' : 'PGRST301', message, null, null, {
        'WWW-Authenticate': `Bearer error="invalid_token", error_description="${message}"`,
      })
    }
    authed = who.role !== 'anon'
    checkProfile(req)
    const m = /^rpc\/([^/]+)$/.exec(path)
    if (m) return await handleRpc(ctx, req, who, decodeURIComponent(m[1]))
    if (path === '' || path.includes('/')) throw unsupported(`path /rest/v1/${path}`)
    return await handleTable(ctx, req, who, decodeURIComponent(path))
  } catch (err) {
    if (err instanceof RestError) return errorResponse(err)
    if (isPgError(err)) {
      return errorResponse(
        new RestError(
          pgStatus(err.code!, err.message, authed),
          err.code!,
          err.message,
          err.detail ?? null,
          err.hint ?? null,
        ),
      )
    }
    throw err
  }
}
