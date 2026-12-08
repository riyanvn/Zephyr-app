// Storage (/storage/v1) for the app's two calls:
//   POST /storage/v1/object/<bucket>/<path>         upload (multipart or raw body)
//   GET  /storage/v1/object/public/<bucket>/<path>  public URL of a public bucket
// As Supabase Storage does, an upload first probes the storage.objects write
// as the caller (so storage RLS decides, including the SELECT policies a
// RETURNING needs) in a transaction that is rolled back, then writes the row
// as the superuser. Bytes are kept on disk under ctx.storageDir.
//
// Errors are Storage's: HTTP 400 for every 4xx (Storage only uses the real
// status in the body's statusCode), body { statusCode, code, error, message }.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { asService, caller, type Ctx, isPgError, json, requestJwt, withRole } from './common'

class StorageError extends Error {
  readonly statusCode: number
  readonly code: string
  readonly error: string
  constructor(statusCode: number, code: string, error: string, message: string) {
    super(message)
    this.statusCode = statusCode
    this.code = code
    this.error = error
  }
}

const bucketNotFound = () => new StorageError(404, 'NoSuchBucket', 'Bucket not found', 'Bucket not found')
const objectNotFound = () => new StorageError(404, 'NoSuchKey', 'not_found', 'Object not found')
const unsupported = (what: string) =>
  new StorageError(501, 'NotImplemented', 'not_implemented', `${what} is not supported by the emulator`)

function errorResponse(e: StorageError): Response {
  const status = e.statusCode >= 500 ? e.statusCode : 400
  return json(status, { statusCode: String(e.statusCode), code: e.code, error: e.error, message: e.message })
}

/** Storage's DBError.fromDBError for the codes an upload can hit. */
function fromPgError(err: { code?: string; message: string }): StorageError {
  if (err.code === '42501') {
    const msg = err.message.includes('row-level security')
      ? 'new row violates row-level security policy'
      : err.message
    return new StorageError(403, 'AccessDenied', 'Unauthorized', msg)
  }
  if (err.code === '23505') {
    return new StorageError(409, 'ResourceAlreadyExists', 'Duplicate', 'The resource already exists')
  }
  return new StorageError(500, 'DatabaseError', 'internal', err.message)
}

function splitPath(rest: string): { bucket: string; name: string } {
  // Decode first, then split: an encoded "%2F.." must not hide a ".." segment.
  let decoded: string
  try {
    decoded = decodeURIComponent(rest)
  } catch {
    throw new StorageError(400, 'InvalidKey', 'Invalid Input', `Invalid key: ${rest}`)
  }
  const parts = decoded.split('/')
  const bucket = parts.shift() ?? ''
  const name = parts.join('/')
  if (
    !bucket ||
    !name ||
    [bucket, ...parts].some((p) => p === '' || p === '.' || p === '..' || p.includes('\\') || p.includes('\0'))
  ) {
    throw new StorageError(400, 'InvalidKey', 'Invalid Input', `Invalid key: ${name}`)
  }
  return { bucket, name }
}

/** A path under root for bucket/name, refused if it would resolve outside the bucket's folder. */
function insideBucket(root: string, bucket: string, name: string, suffix = ''): string {
  const dir = resolve(root, bucket)
  const file = resolve(dir, name + suffix)
  if (!file.startsWith(dir + sep)) {
    throw new StorageError(400, 'InvalidKey', 'Invalid Input', `Invalid key: ${name}`)
  }
  return file
}

type Meta = { contentType: string; cacheControl: string; size: number }

const dataPath = (ctx: Ctx, bucket: string, name: string) =>
  insideBucket(join(ctx.storageDir, 'data'), bucket, name)
const metaPath = (ctx: Ctx, bucket: string, name: string) =>
  insideBucket(join(ctx.storageDir, 'meta'), bucket, name, '.json')

async function readUpload(req: Request): Promise<{ bytes: Uint8Array; meta: Meta }> {
  const type = req.headers.get('content-type') ?? ''
  if (type.startsWith('multipart/form-data')) {
    const form = await req.formData()
    let file: File | null = null
    for (const [, v] of form) if (typeof v !== 'string') file = file ?? (v as File)
    if (!file) throw new StorageError(400, 'InvalidRequest', 'Invalid Input', 'No file in the form data')
    const bytes = new Uint8Array(await file.arrayBuffer())
    const cache = form.get('cacheControl')
    return {
      bytes,
      meta: {
        contentType: file.type || 'text/plain;charset=UTF-8',
        cacheControl: `max-age=${typeof cache === 'string' && cache ? cache : '3600'}`,
        size: bytes.length,
      },
    }
  }
  const bytes = new Uint8Array(await req.arrayBuffer())
  return {
    bytes,
    meta: {
      contentType: type || 'application/octet-stream',
      cacheControl: req.headers.get('cache-control') ?? 'max-age=3600',
      size: bytes.length,
    },
  }
}

async function upload(ctx: Ctx, req: Request, rest: string): Promise<Response> {
  const who = await caller(ctx, requestJwt(req))
  if (!who.ok) {
    throw new StorageError(400, 'InvalidJWT', 'Unauthorized', who.reason === 'expired' ? 'jwt expired' : 'invalid signature')
  }
  const { bucket, name } = splitPath(rest)
  dataPath(ctx, bucket, name) // refuses a key that would leave the bucket's folder
  const upsert = req.headers.get('x-upsert') === 'true'
  const owner = typeof who.claims.sub === 'string' ? who.claims.sub : null

  const found = await asService(ctx, async (db) => {
    const b = await db.query('select 1 from storage.buckets where id = $1', [bucket])
    if (b.rowCount === 0) throw bucketNotFound()
    const o = await db.query('select 1 from storage.objects where bucket_id = $1 and name = $2', [bucket, name])
    return (o.rowCount ?? 0) > 0
  })
  if (found && !upsert) {
    throw new StorageError(409, 'ResourceAlreadyExists', 'Duplicate', 'The resource already exists')
  }

  // Permission probe as the caller, rolled back.
  try {
    await withRole(ctx, who, { rollback: true, method: 'POST', path: '/object' }, (db) =>
      found
        ? db.query(
            `update storage.objects set owner = $3 where bucket_id = $1 and name = $2 returning bucket_id, name`,
            [bucket, name, owner],
          )
        : db.query(
            `insert into storage.objects (bucket_id, name, owner) values ($1, $2, $3) returning bucket_id, name`,
            [bucket, name, owner],
          ),
    ).then((r) => {
      if (found && r.rowCount === 0) {
        throw new StorageError(403, 'AccessDenied', 'Unauthorized', 'new row violates row-level security policy')
      }
    })
  } catch (err) {
    if (isPgError(err)) throw fromPgError(err)
    throw err
  }

  const { bytes, meta } = await readUpload(req)
  const id = await asService(ctx, async (db) => {
    const { rows } = found
      ? await db.query<{ id: string }>(
          `update storage.objects set owner = $3 where bucket_id = $1 and name = $2 returning id`,
          [bucket, name, owner],
        )
      : await db.query<{ id: string }>(
          `insert into storage.objects (bucket_id, name, owner) values ($1, $2, $3) returning id`,
          [bucket, name, owner],
        )
    const file = dataPath(ctx, bucket, name)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, bytes)
    const metaFile = metaPath(ctx, bucket, name)
    await mkdir(dirname(metaFile), { recursive: true })
    await writeFile(metaFile, JSON.stringify(meta))
    return rows[0].id
  })
  return json(200, { Id: id, Key: `${bucket}/${name}` })
}

async function getPublic(ctx: Ctx, rest: string, head: boolean): Promise<Response> {
  const { bucket, name } = splitPath(rest)
  await asService(ctx, async (db) => {
    const b = await db.query<{ public: boolean }>('select public from storage.buckets where id = $1', [bucket])
    if (!b.rows[0]?.public) throw bucketNotFound()
    const o = await db.query('select 1 from storage.objects where bucket_id = $1 and name = $2', [bucket, name])
    if (o.rowCount === 0) throw objectNotFound()
  })
  let bytes: Buffer
  let meta: Meta
  try {
    bytes = await readFile(dataPath(ctx, bucket, name))
    meta = JSON.parse(await readFile(metaPath(ctx, bucket, name), 'utf8')) as Meta
  } catch {
    // A row without bytes: the database was reset under a running emulator.
    throw objectNotFound()
  }
  return new Response(head ? null : new Uint8Array(bytes), {
    status: 200,
    headers: {
      'Content-Type': meta.contentType,
      'Content-Length': String(bytes.length),
      'Cache-Control': meta.cacheControl,
    },
  })
}

export async function handleStorage(ctx: Ctx, req: Request, path: string): Promise<Response> {
  try {
    const pub = /^object\/public\/(.+)$/.exec(path)
    if (pub && (req.method === 'GET' || req.method === 'HEAD')) {
      return await getPublic(ctx, pub[1], req.method === 'HEAD')
    }
    const obj = /^object\/(.+)$/.exec(path)
    if (obj && req.method === 'POST' && !pub) return await upload(ctx, req, obj[1])
    throw unsupported(`${req.method} /storage/v1/${path}`)
  } catch (err) {
    if (err instanceof StorageError) return errorResponse(err)
    throw err
  }
}

/** Whether a storage path is served without an API key (public object URLs). */
export function isPublicStoragePath(method: string, path: string): boolean {
  return (method === 'GET' || method === 'HEAD') && /^object\/public\//.test(path)
}
