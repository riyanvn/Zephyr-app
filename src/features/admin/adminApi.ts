import type { Profile, Role } from '../../lib/auth'
import { friendlyError, friendlyErrorAsync } from '../../lib/errors'
import type { AdminOrder, OrderStatus } from '../../lib/grouping'
import { supabase } from '../../lib/supabase'
import type { Product } from '../shop/products'

// Each function throws the Supabase error, so callers can show friendlyError(e).

/**
 * Every order in the range, newest first. admin_orders returns one jsonb array rather than rows,
 * because the Data API cuts row sets at max_rows (1000) without telling us.
 */
export async function fetchAdminOrders(from: string | null, to: string | null): Promise<AdminOrder[]> {
  const args: { p_from?: string; p_to?: string } = {}
  if (from) args.p_from = from
  if (to) args.p_to = to
  const { data, error } = await supabase.rpc('admin_orders', args)
  if (error) throw error
  return (data as AdminOrder[] | null) ?? []
}

export async function setOrderStatus(orderId: number, status: OrderStatus): Promise<void> {
  const { error } = await supabase.rpc('admin_set_status', { p_order_id: orderId, p_status: status })
  if (error) throw error
}

export async function setOrderPaid(orderId: number, paid: boolean): Promise<void> {
  const { error } = await supabase.rpc('admin_set_paid', { p_order_id: orderId, p_paid: paid })
  if (error) throw error
}

export async function setOrderRefunded(orderId: number, refunded: boolean): Promise<void> {
  const { error } = await supabase.rpc('admin_set_refunded', { p_order_id: orderId, p_refunded: refunded })
  if (error) throw error
}

// Products

export type ProductInput = {
  name: string
  price_paise: number
  description: string | null
  /** Left out on an edit that did not change it, so orders placed meanwhile keep their units. */
  stock?: number
  shown: boolean
  photo_path: string | null
}

export async function fetchAllProducts(): Promise<Product[]> {
  const { data, error } = await supabase.from('products').select('*').order('name')
  if (error) throw error
  return (data as Product[] | null) ?? []
}

/** Insert when `id` is null, update otherwise. Returns the saved row. */
export async function saveProduct(id: number | null, input: ProductInput): Promise<Product> {
  const { data, error } =
    id === null
      ? await supabase.from('products').insert(input).select()
      : await supabase.from('products').update(input).eq('id', id).select()
  if (error) throw error
  const row = (data as Product[] | null)?.[0]
  if (!row) throw new Error('Product not saved')
  return row
}

async function patchProduct(id: number, patch: { stock: number } | { shown: boolean }): Promise<void> {
  const { data, error } = await supabase.from('products').update(patch).eq('id', id).select()
  if (error) throw error
  if (!(data as unknown[] | null)?.length) throw new Error('Product not saved')
}

export const setStock = (id: number, stock: number) => patchProduct(id, { stock })
export const setShown = (id: number, shown: boolean) => patchProduct(id, { shown })

/** An error whose message is already fit to show to the admin. */
export class FriendlyError extends Error {}

/** Message to show for anything the api functions throw. */
export const shownError = (e: unknown): string => (e instanceof FriendlyError ? e.message : friendlyError(e))

const HAS_ORDERS = 'This product has orders. Hide it instead.'

export async function deleteProduct(id: number): Promise<void> {
  const { error } = await supabase.from('products').delete().eq('id', id)
  if (!error) return
  // Postgres foreign key violation (PostgREST answers 409).
  if (error.code === '23503') throw new FriendlyError(HAS_ORDERS)
  throw error
}

/** Shrinks the image to at most 1200 px wide (never enlarges), as JPEG. */
async function resizeToJpeg(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new FriendlyError('Could not process that image')
  })
  const scale = Math.min(1, 1200 / bitmap.width)
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new FriendlyError('This browser cannot resize images')
  ctx.fillStyle = '#fff' // JPEG has no transparency
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
  if (!blob) throw new FriendlyError('Could not process that image')
  return blob
}

/** Resizes, uploads under a unique name, and returns the storage path for photo_path. */
export async function uploadPhoto(file: File): Promise<string> {
  const blob = await resizeToJpeg(file)
  const path = `${crypto.randomUUID()}.jpg`
  const { error } = await supabase.storage.from('product-photos').upload(path, blob, { contentType: 'image/jpeg' })
  if (error) throw error
  return path
}

// Residents

export async function fetchResidents(): Promise<Profile[]> {
  const { data, error } = await supabase.from('profiles').select('*').order('full_name')
  if (error) throw error
  return (data as Profile[] | null) ?? []
}

export async function fetchResident(id: string): Promise<Profile | null> {
  const { data, error } = await supabase.from('profiles').select('*').eq('id', id)
  if (error) throw error
  return (data as Profile[] | null)?.[0] ?? null
}

export async function updateProfile(userId: string, fullName: string, apartment: string): Promise<void> {
  const { error } = await supabase.rpc('admin_update_profile', {
    p_user_id: userId,
    p_full_name: fullName,
    p_apartment: apartment,
  })
  if (error) throw error
}

export async function setRole(userId: string, role: Role): Promise<void> {
  const { error } = await supabase.rpc('admin_set_role', { p_user_id: userId, p_role: role })
  if (error) throw error
}

/** Throws a FriendlyError; the Edge Function's error body is read with friendlyErrorAsync. */
async function adminUsers(body: Record<string, unknown>): Promise<void> {
  const { error } = await supabase.functions.invoke('admin-users', { body })
  if (error) throw new FriendlyError(await friendlyErrorAsync(error))
}

export const setUsername = (userId: string, username: string) =>
  adminUsers({ action: 'set_username', user_id: userId, username })
export const setPassword = (userId: string, password: string) =>
  adminUsers({ action: 'set_password', user_id: userId, password })
export const setActive = (userId: string, active: boolean) =>
  adminUsers({ action: 'set_active', user_id: userId, active })
