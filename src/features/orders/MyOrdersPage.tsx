import { useCallback, useEffect, useState } from 'react'
import { CancelledSection, ShowCancelledBox } from '../../components/Cancelled'
import { ErrorNote, Layout } from '../../components/Layout'
import { friendlyError } from '../../lib/errors'
import { formatIST, formatQuantity, formatRupees, linePaise } from '../../lib/format'
import { splitCancelled, type OrderStatus } from '../../lib/grouping'
import { STATUS_LABEL, STATUS_STYLE } from '../../lib/statusStyle'
import { supabase } from '../../lib/supabase'
import { ShopNav } from '../shop/ShopNav'

type MyOrder = {
  id: number
  group_name: string
  status: OrderStatus
  confirmed_at: string | null
  total_paise: number
  created_at: string
  can_cancel: boolean
  items: { product_name: string; unit: string; unit_price_paise: number; quantity: number }[]
}

export default function MyOrdersPage() {
  const [orders, setOrders] = useState<MyOrder[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [showCancelled, setShowCancelled] = useState(false)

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

  const { live, cancelled } = splitCancelled(orders ?? [])

  const card = (o: MyOrder) => (
    <li
      key={o.id}
      data-testid="order"
      className="rounded-2xl border border-oat-border bg-white p-4 shadow-xs"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-ink">{o.group_name}</p>
          <p className="text-xs text-ink-muted">{formatIST(o.created_at)}</p>
        </div>
        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${STATUS_STYLE[o.status]}`}>
          {STATUS_LABEL[o.status]}
        </span>
      </div>
      {o.status === 'pending' &&
        (o.confirmed_at ? (
          <p className="mt-2 rounded-xl bg-sage px-3 py-2 text-sm font-semibold text-forest">Order confirmed</p>
        ) : (
          <p className="mt-2 text-sm text-ink-muted">Waiting for confirmation</p>
        ))}
      <ul className="mt-3 space-y-1.5 border-t border-oat-border pt-3 text-sm">
        {o.items.map((it, i) => (
          <li key={i} className="flex justify-between gap-3">
            <span className="text-ink">
              {formatQuantity(it.quantity, it.unit)} x {it.product_name}
            </span>
            <span className="tabular-nums text-ink-muted">
              {formatRupees(linePaise(it.quantity, it.unit_price_paise))}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-3 flex justify-between border-t border-oat-border pt-2.5 font-bold text-ink">
        <span>Total</span>
        <span className="tabular-nums text-forest">{formatRupees(o.total_paise)}</span>
      </p>
      {o.can_cancel &&
        (confirming === o.id ? (
          <div className="mt-3 space-y-2.5 rounded-xl bg-linen p-3">
            <p className="text-sm font-medium text-ink">
              Cancel this order? If you&apos;ve already paid, we&apos;ll arrange your refund.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void cancel(o.id)}
                className="min-h-11 flex-1 rounded-xl bg-red-700 px-3 text-sm font-semibold text-white disabled:opacity-60"
              >
                Yes, cancel order
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirming(null)}
                className="min-h-11 flex-1 rounded-xl border border-oat-border bg-white px-3 text-sm font-semibold text-ink active:bg-oat"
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
            className="mt-3 min-h-11 w-full rounded-xl border border-red-300 px-3 text-sm font-semibold text-red-800 active:bg-red-50 disabled:opacity-50"
          >
            Cancel order
          </button>
        ))}
      {o.status === 'pending' && !o.can_cancel && (
        <p className="mt-3 text-sm text-ink-muted">Contact us to cancel this order</p>
      )}
    </li>
  )

  return (
    <Layout>
      <ShopNav />
      <h1 className="font-display mb-4 text-3xl font-semibold tracking-tight text-ink">Your orders</h1>
      <div className="mb-3">
        <ErrorNote message={error} />
      </div>
      {!orders && !error && <p className="text-ink-muted">Loading...</p>}
      {orders?.length === 0 && (
        <p className="rounded-2xl border border-oat-border bg-white p-5 text-ink-muted shadow-xs">
          You have not placed any orders yet.
        </p>
      )}
      {cancelled.length > 0 && <ShowCancelledBox checked={showCancelled} onChange={setShowCancelled} />}
      <ul className="space-y-3.5">{live.map(card)}</ul>
      {showCancelled && cancelled.length > 0 && (
        <CancelledSection>
          <ul className="space-y-3.5">{cancelled.map(card)}</ul>
        </CancelledSection>
      )}
    </Layout>
  )
}
