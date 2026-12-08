// A local stand-in for the Supabase API gateway and the services behind it,
// for browser tests: Auth (/auth/v1), the Data API (/rest/v1), Storage
// (/storage/v1) and Edge Functions (/functions/v1), all backed by the local
// Postgres with the real migrations and RLS. It serves only what the app may
// use (see docs/superpowers/plans/2026-12-08-test-environment-addendum.md);
// anything else answers 501. Fidelity notes: .superpowers/sdd/order-app/task-6b-report.md.
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import pg from 'pg'
import { handleAuth, SessionStore } from './auth'
import { apiKey, type Ctx, json } from './common'
import { handleFunctions } from './functions'
import { apiKeyClaims, signJwt } from './jwt'
import { handleRest } from './rest'
import { handleStorage, isPublicStoragePath } from './storage'

export type EmulatorOptions = { port: number; databaseUrl: string; jwtSecret: string }

export type Emulator = {
  url: string
  anonKey: string
  serviceKey: string
  stop(): Promise<void>
}

// What Supabase's gateway (Kong's cors plugin) sends.
const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS,TRACE,CONNECT',
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Expose-Headers':
    'Content-Range, Content-Length, Content-Type, Location, X-Supabase-Api-Version, x-sb-error-code',
  'Access-Control-Max-Age': '3600',
}

function withCors(res: Response): Response {
  for (const [k, v] of Object.entries(CORS)) if (!res.headers.has(k)) res.headers.set(k, v)
  return res
}

function preflight(req: Request): Response {
  const headers = { ...CORS }
  const asked = req.headers.get('access-control-request-headers')
  headers['Access-Control-Allow-Headers'] =
    asked ?? 'authorization, x-client-info, apikey, content-type, prefer, accept-profile, content-profile, x-upsert, x-supabase-api-version'
  return new Response(null, { status: 200, headers })
}

async function route(ctx: Ctx, req: Request): Promise<Response> {
  const url = new URL(req.url)
  const m = /^\/(auth|rest|storage|functions)\/v1(?:\/(.*))?$/.exec(url.pathname)
  if (!m) return withCors(json(404, { message: 'no Route matched with those values' }))
  const [, service, path = ''] = m

  // Edge Functions answer their own preflights and CORS headers.
  if (service === 'functions') return handleFunctions(ctx, req, path)
  if (req.method === 'OPTIONS') return preflight(req)

  if (!(service === 'storage' && isPublicStoragePath(req.method, path))) {
    const key = apiKey(req)
    if (!key) {
      return withCors(
        json(401, { message: 'No API key found in request', hint: 'No `apikey` request header or url param was found.' }),
      )
    }
    if (key !== ctx.anonKey && key !== ctx.serviceKey) {
      return withCors(
        json(401, { message: 'Invalid API key', hint: 'Double check your Supabase `anon` or `service_role` API key.' }),
      )
    }
  }

  const handler = { auth: handleAuth, rest: handleRest, storage: handleStorage }[service as 'auth' | 'rest' | 'storage']
  return withCors(await handler(ctx, req, path))
}

function toRequest(req: IncomingMessage, base: string): Request {
  const headers = new Headers()
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined) continue
    for (const one of Array.isArray(v) ? v : [v]) headers.append(k, one)
  }
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD'
  return new Request(new URL(req.url ?? '/', base), {
    method: req.method,
    headers,
    body: hasBody ? (Readable.toWeb(req) as ReadableStream) : undefined,
    // Node needs this for a streamed request body.
    duplex: 'half',
  })
}

async function send(res: ServerResponse, response: Response) {
  const headers: Record<string, string> = {}
  response.headers.forEach((v, k) => (headers[k] = v))
  const body = response.body ? Buffer.from(await response.arrayBuffer()) : null
  res.writeHead(response.status, headers)
  res.end(body)
}

export async function startEmulator(opts: EmulatorOptions): Promise<Emulator> {
  const pool = new pg.Pool({ connectionString: opts.databaseUrl, max: 10 })
  const storageDir = await mkdtemp(join(tmpdir(), 'supabase-emulator-'))
  const anonKey = await signJwt(apiKeyClaims('anon'), opts.jwtSecret)
  const serviceKey = await signJwt(apiKeyClaims('service_role'), opts.jwtSecret)
  const ctx: Ctx = {
    pool,
    url: '',
    jwtSecret: opts.jwtSecret,
    anonKey,
    serviceKey,
    storageDir,
    sessions: new SessionStore(),
  }

  const server = createServer((req, res) => {
    const request = toRequest(req, ctx.url)
    route(ctx, request)
      .catch((err) => {
        console.error('emulator: unhandled error', err)
        return withCors(json(500, { message: 'emulator internal error', details: String(err) }))
      })
      .then((response) => send(res, response))
      .catch((err) => {
        console.error('emulator: could not send response', err)
        res.destroy()
      })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(opts.port, '127.0.0.1', () => resolve())
  })
  ctx.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  return {
    url: ctx.url,
    anonKey,
    serviceKey,
    async stop() {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await pool.end()
      await rm(storageDir, { recursive: true, force: true })
    },
  }
}
