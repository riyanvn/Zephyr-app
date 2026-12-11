import type { Role } from '../../lib/auth'
import { friendlyError, friendlyErrorAsync } from '../../lib/errors'
import type { AdminOrder, OrderStatus } from '../../lib/grouping'
import { supabase } from '../../lib/supabase'

export type AdminProduct = {
  id: number
  name: string
  description: string | null
  photo_path: string | null
  stock: number
  unit: string
  increment: number
  active: boolean
}

export type UnitPreset = { id: number; unit: string; increment: number }

export type AdminGroup = {
  id: number
  name: string
  created_at: string
}

export type GroupMemberRow = {
  group_id: number
  user_id: string
  added_at: string
}

export type GroupProductRow = {
  group_id: number
  product_id: number
  price_paise: number
  available: boolean
}

export type AdminCustomer = {
  id: string
  username: string
  full_name: string
  phone: string
  address: string | null
  role: Role
  active: boolean
  created_at: string
  groups: { id: number; name: string }[]
  needs_group: boolean
}

/** An error whose message is already fit to show to the admin. */
export class FriendlyError extends Error {}

export const shownError = (e: unknown): string => (e instanceof FriendlyError ? e.message : friendlyError(e))

// Orders

export async function fetchAdminOrders(from: string | null, to: string | null): Promise<AdminOrder[]> {
  const args: { p_from?: string; p_to?: string } = {}
  if (from) args.p_from = from
  if (to) args.p_to = to
  const { data, error } = await supabase.rpc('admin_orders', args)
  if (error) throw error
  return (data as AdminOrder[] | null) ?? []
}

// `at` dates the change; leave it out for "now" (JSON drops undefined arguments).
async function orderRpc(fn: string, args: Record<string, unknown>): Promise<void> {
  const { error } = await supabase.rpc(fn, args)
  if (error) throw error
}

/** Places an order that is the customer's own; returns its number. */
export async function placeOrderFor(
  customerId: string,
  groupId: number,
  items: { product_id: number; quantity: number }[],
): Promise<number> {
  const { data, error } = await supabase.rpc('admin_place_order', {
    p_customer_id: customerId,
    p_group_id: groupId,
    p_items: items,
  })
  if (error) throw error
  return Number(data)
}
export const confirmOrder = (orderId: number) => orderRpc('admin_confirm_order', { p_order_id: orderId })
/** Removes the order for good; the database keeps a private copy. */
export const deleteOrder = (orderId: number) => orderRpc('admin_delete_order', { p_order_id: orderId })
export const setOrderStatus = (orderId: number, status: OrderStatus, at?: string) =>
  orderRpc('admin_set_status', { p_order_id: orderId, p_status: status, p_at: at })
export const setOrderPaid = (orderId: number, paid: boolean, at?: string) =>
  orderRpc('admin_set_paid', { p_order_id: orderId, p_paid: paid, p_at: at })
export const setOrderRefunded = (orderId: number, refunded: boolean, at?: string) =>
  orderRpc('admin_set_refunded', { p_order_id: orderId, p_refunded: refunded, p_at: at })
export const setItemQuantity = (itemId: number, quantity: number) =>
  orderRpc('admin_set_order_item_quantity', { p_order_item_id: itemId, p_quantity: quantity })
export const setOrderCreatedAt = (orderId: number, createdAt: string) =>
  orderRpc('admin_set_order_created_at', { p_order_id: orderId, p_created_at: createdAt })
/** Corrects the date of something that already happened to the order. */
export const setOrderDate = (orderId: number, kind: 'fulfilled' | 'cancelled' | 'paid' | 'refunded', at: string) =>
  orderRpc('admin_set_order_date', { p_order_id: orderId, p_kind: kind, p_at: at })

// Master products

export type ProductInput = {
  name: string
  description: string | null
  /** Left out on an edit that did not change it, so orders placed meanwhile keep their units. */
  stock?: number
  unit: string
  increment: number
  active: boolean
  photo_path: string | null
}

export async function fetchUnitPresets(): Promise<UnitPreset[]> {
  const { data, error } = await supabase.from('unit_presets').select('*').order('id')
  if (error) throw error
  return (data as UnitPreset[] | null) ?? []
}

export async function addUnitPreset(unit: string, increment: number): Promise<void> {
  const { error } = await supabase.from('unit_presets').insert({ unit, increment })
  // Already there is as good as added.
  if (error && error.code !== '23505') throw error
}

export async function fetchAllProducts(): Promise<AdminProduct[]> {
  const { data, error } = await supabase.from('products').select('*').order('name')
  if (error) throw error
  return (data as AdminProduct[] | null) ?? []
}

export async function saveProduct(id: number | null, input: ProductInput): Promise<AdminProduct> {
  const { data, error } =
    id === null
      ? await supabase.from('products').insert(input).select()
      : await supabase.from('products').update(input).eq('id', id).select()
  if (error) throw error
  const row = (data as AdminProduct[] | null)?.[0]
  if (!row) throw new Error('Product not saved')
  return row
}

async function patchProduct(id: number, patch: { stock: number } | { active: boolean }): Promise<void> {
  const { data, error } = await supabase.from('products').update(patch).eq('id', id).select()
  if (error) throw error
  if (!(data as unknown[] | null)?.length) throw new Error('Product not saved')
}

export const setStock = (id: number, stock: number) => patchProduct(id, { stock })
export const setProductActive = (id: number, active: boolean) => patchProduct(id, { active })

const PRODUCT_HAS_ORDERS = 'This product has orders. Archive it instead.'

export async function deleteProduct(id: number): Promise<void> {
  const { data: ordered, error: checkErr } = await supabase
    .from('order_items')
    .select('id')
    .eq('product_id', id)
  if (checkErr) throw checkErr
  if ((ordered as unknown[] | null)?.length) throw new FriendlyError(PRODUCT_HAS_ORDERS)

  const { error: listErr } = await supabase.from('group_products').delete().eq('product_id', id)
  if (listErr) throw listErr

  const { error } = await supabase.from('products').delete().eq('id', id)
  if (!error) return
  if (error.code === '23503') throw new FriendlyError(PRODUCT_HAS_ORDERS)
  throw error
}

async function resizeToJpeg(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new FriendlyError('Could not process that image')
  })
  // Shown at most 112px wide: 600px is sharp on any screen at a fraction of the size.
  const scale = Math.min(1, 600 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new FriendlyError('This browser cannot resize images')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8))
  if (!blob) throw new FriendlyError('Could not process that image')
  return blob
}

export async function uploadPhoto(file: File): Promise<string> {
  const blob = await resizeToJpeg(file)
  const path = `${crypto.randomUUID()}.jpg`
  const { error } = await supabase.storage.from('product-photos').upload(path, blob, { contentType: 'image/jpeg' })
  if (error) throw error
  return path
}

// Groups and listings

const DUPLICATE_GROUP = 'A group with this name already exists'
const GROUP_HAS_ORDERS = 'This group has orders. Rename it instead.'

export async function fetchGroups(): Promise<AdminGroup[]> {
  const { data, error } = await supabase.from('groups').select('*').order('name')
  if (error) throw error
  return (data as AdminGroup[] | null) ?? []
}

export async function fetchGroupMembers(): Promise<GroupMemberRow[]> {
  const { data, error } = await supabase.from('group_members').select('*')
  if (error) throw error
  return (data as GroupMemberRow[] | null) ?? []
}

export async function fetchGroupProducts(): Promise<GroupProductRow[]> {
  const { data, error } = await supabase.from('group_products').select('*')
  if (error) throw error
  return (data as GroupProductRow[] | null) ?? []
}

export async function createGroup(name: string): Promise<AdminGroup> {
  const trimmed = name.trim()
  if (!trimmed) throw new FriendlyError('Enter a group name')
  const { data, error } = await supabase.from('groups').insert({ name: trimmed }).select()
  if (error) {
    if (error.code === '23505') throw new FriendlyError(DUPLICATE_GROUP)
    throw error
  }
  return (data as AdminGroup[])[0]
}

export async function renameGroup(id: number, name: string): Promise<AdminGroup> {
  const trimmed = name.trim()
  if (!trimmed) throw new FriendlyError('Enter a group name')
  const { data, error } = await supabase.from('groups').update({ name: trimmed }).eq('id', id).select()
  if (error) {
    if (error.code === '23505') throw new FriendlyError(DUPLICATE_GROUP)
    throw error
  }
  const row = (data as AdminGroup[] | null)?.[0]
  if (!row) throw new Error('Group not saved')
  return row
}

export async function deleteGroup(id: number): Promise<void> {
  const { error } = await supabase.from('groups').delete().eq('id', id)
  if (!error) return
  if (error.code === '23503') throw new FriendlyError(GROUP_HAS_ORDERS)
  throw error
}

export async function addGroupMember(groupId: number, userId: string): Promise<void> {
  const { error } = await supabase.rpc('admin_add_member', { p_group_id: groupId, p_user_id: userId })
  if (error) throw error
}

export async function removeGroupMember(groupId: number, userId: string): Promise<void> {
  const { error } = await supabase.rpc('admin_remove_member', { p_group_id: groupId, p_user_id: userId })
  if (error) throw error
}

export async function addGroupProduct(
  groupId: number,
  productId: number,
  pricePaise: number,
  available = true,
): Promise<void> {
  const { error } = await supabase
    .from('group_products')
    .insert({ group_id: groupId, product_id: productId, price_paise: pricePaise, available })
  if (error) throw error
}

export async function updateGroupProduct(
  groupId: number,
  productId: number,
  patch: { price_paise?: number; available?: boolean },
): Promise<void> {
  const { error } = await supabase
    .from('group_products')
    .update(patch)
    .eq('group_id', groupId)
    .eq('product_id', productId)
  if (error) throw error
}

export async function removeGroupProduct(groupId: number, productId: number): Promise<void> {
  const { error } = await supabase
    .from('group_products')
    .delete()
    .eq('group_id', groupId)
    .eq('product_id', productId)
  if (error) throw error
}

// Customers

export async function fetchAdminCustomers(): Promise<AdminCustomer[]> {
  const { data, error } = await supabase.rpc('admin_customers')
  if (error) throw error
  return (data as AdminCustomer[] | null) ?? []
}

export async function dismissSignup(userId: string): Promise<void> {
  const { error } = await supabase.rpc('admin_dismiss_signup', { p_user_id: userId })
  if (error) throw error
}

export async function setUsername(userId: string, username: string): Promise<void> {
  const { error } = await supabase.rpc('admin_set_username', { p_user_id: userId, p_username: username })
  if (error) throw error
}

export async function updateProfile(userId: string, fullName: string, address: string): Promise<void> {
  const { error } = await supabase.rpc('admin_update_profile', {
    p_user_id: userId,
    p_full_name: fullName,
    p_address: address,
  })
  if (error) throw error
}

export async function setRole(userId: string, role: Role): Promise<void> {
  const { error } = await supabase.rpc('admin_set_role', { p_user_id: userId, p_role: role })
  if (error) throw error
}

async function adminUsers(body: Record<string, unknown>): Promise<void> {
  const { error } = await supabase.functions.invoke('admin-users', { body })
  if (error) throw new FriendlyError(await friendlyErrorAsync(error))
}

export const setPhone = (userId: string, phone: string) =>
  adminUsers({ action: 'set_phone', user_id: userId, phone })
export const setPassword = (userId: string, password: string) =>
  adminUsers({ action: 'set_password', user_id: userId, password })
export const setActive = (userId: string, active: boolean) =>
  adminUsers({ action: 'set_active', user_id: userId, active })
