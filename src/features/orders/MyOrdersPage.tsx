import { useCallback, useEffect, useState } from 'react'
import { ErrorNote, Layout } from '../../components/Layout'
import { friendlyError } from '../../lib/errors'
import { formatIST, formatRupees } from '../../lib/format'
import type { OrderStatus } from '../../lib/grouping'
import { STATUS_LABEL, STATUS_STYLE } from '../../lib/statusStyle'
import { supabase } from '../../lib/supabase'
import { ShopNav } from '../shop/ShopNav'

type MyOrder = {
  id: number
  group_name: string
  status: OrderStatus
  total_paise: number
  created_at: string
  can_cancel: boolean
  items: { product_name: string; unit_price_paise: number; quantity: number }[]
}

export default function MyOrdersPage() {
  const [orders, setOrders] = useState<MyOrder[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc('my_orders')
    if (e) {
      setError(friendlyError(e))
      return
    }
    setOrders((data as MyOrder[] | null) ?? [])
  }, [])

  useEffect(() => {
    let cancelled = false
    void supabase.rpc('my_orders').then(({ data, error: e }) => {
      if (cancelled) return
      if (e) setError(friendlyError(e))
      else setOrders((data as MyOrder[] | null) ?? [])
    })
    return () => {
      cancelled = true
    }
  }, [])

  async function cancel(id: number) {
    setBusy(true)
    setError(null)
    const { error: e } = await supabase.rpc('cancel_my_order', { p_order_id: id })
    if (e) setError(friendlyError(e))
    setConfirming(null)
    await load()
    setBusy(false)
  }

  return (
    <Layout>
      <ShopNav />
      <h1 className="mb-4 text-2xl font-bold">Your orders</h1>
      <div className="mb-3">
        <ErrorNote message={error} />
      </div>
      {!orders && !error && <p className="text-stone-600">Loading...</p>}
      {orders?.length === 0 && <p className="text-stone-600">You have not placed any orders yet.</p>}
      <ul className="space-y-3">
        {orders?.map((o) => (
          <li
            key={o.id}
            data-testid="order"
            className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-stone-200"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-stone-900">{o.group_name}</p>
                <p className="text-sm text-stone-600">{formatIST(o.created_at)}</p>
              </div>
              <span className={`rounded-full px-3 py-1 text-xs font-semibold ${STATUS_STYLE[o.status]}`}>
                {STATUS_LABEL[o.status]}
              </span>
            </div>
            <ul className="mt-2 space-y-1 text-sm">
              {o.items.map((it, i) => (
                <li key={i} className="flex justify-between gap-3">
                  <span>
                    {it.quantity} x {it.product_name}
                  </span>
                  <span className="text-stone-600">{formatRupees(it.unit_price_paise * it.quantity)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 flex justify-between font-bold">
              <span>Total</span>
              <span>{formatRupees(o.total_paise)}</span>
            </p>
            {o.can_cancel &&
              (confirming === o.id ? (
                <div className="mt-3 space-y-2">
                  <p className="text-sm font-medium">
                    Cancel this order? If you&apos;ve already paid, we&apos;ll arrange your refund.
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void cancel(o.id)}
                      className="min-h-11 flex-1 rounded-lg bg-red-700 px-3 text-sm font-semibold text-white disabled:opacity-60"
                    >
                      Yes, cancel order
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirming(null)}
                      className="min-h-11 flex-1 rounded-lg border border-stone-300 px-3 text-sm font-semibold"
                    >
                      Keep order
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirming(o.id)}
                  className="mt-3 min-h-11 w-full rounded-lg border border-red-300 px-3 text-sm font-semibold text-red-800 active:bg-red-50 disabled:opacity-50"
                >
                  Cancel order
                </button>
              ))}
            {o.status === 'pending' && !o.can_cancel && (
              <p className="mt-3 text-sm text-stone-700">Contact us to cancel this order</p>
            )}
          </li>
        ))}
      </ul>
    </Layout>
  )
}
