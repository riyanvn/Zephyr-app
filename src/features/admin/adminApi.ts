import { supabase } from '../../lib/supabase'
import type { AdminOrder, OrderStatus } from '../../lib/grouping'

/** Each function throws the Supabase error, so callers can show friendlyError(e). */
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
