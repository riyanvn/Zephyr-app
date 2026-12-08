import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ErrorNote, Layout } from '../../components/Layout'
import { friendlyError } from '../../lib/errors'
import { formatRupees } from '../../lib/format'
import { supabase } from '../../lib/supabase'
import { useCart } from './useCart'
import {
  fetchGroupCatalogue,
  fetchMyGroups,
  type CatalogueProduct,
  type CustomerGroup,
} from './products'
import { ShopNav } from './ShopNav'

const stepper =
  'flex size-11 items-center justify-center rounded-xl text-lg font-semibold text-ink active:bg-white disabled:opacity-40'

/**
 * Keeps what the user is typing as text, so the field can be cleared. The cart changes on
 * blur or Enter; an empty or zero entry changes nothing (removal is the Remove button).
 */
function QuantityInput({
  label,
  value,
  max,
  onCommit,
}: {
  label: string
  value: number
  max: number
  onCommit: (n: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    const n = Number.parseInt(draft ?? '', 10)
    if (Number.isInteger(n) && n >= 1) onCommit(Math.min(n, max))
    setDraft(null)
  }
  return (
    <input
      aria-label={label}
      inputMode="numeric"
      value={draft ?? String(value)}
      onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
      }}
      className="min-h-11 w-14 rounded-lg border border-oat-border bg-white text-center text-base tabular-nums text-ink"
    />
  )
}

export default function CartPage() {
  const cart = useCart()
  const navigate = useNavigate()
  const [groups, setGroups] = useState<CustomerGroup[] | null>(null)
  const [products, setProducts] = useState<CatalogueProduct[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetchMyGroups().then(
      (rows) => {
        if (!cancelled) setGroups(rows)
      },
      (e: unknown) => {
        if (!cancelled) setError(friendlyError(e))
      },
    )
    return () => {
      cancelled = true
    }
  }, [])

  const activeGroup =
    groups && groups.length > 0
      ? groups.find((g) => g.id === cart.groupId) ?? groups[0]
      : null
  const activeGroupId = activeGroup?.id ?? null

  useEffect(() => {
    if (groups !== null && cart.groupId !== activeGroupId) {
      cart.selectGroup(activeGroupId)
    }
  }, [groups, activeGroupId, cart])

  const loadCatalogue = (groupId: number) =>
    fetchGroupCatalogue(groupId).then(setProducts, (e: unknown) => setError(friendlyError(e)))

  useEffect(() => {
    if (activeGroupId === null) return
    let cancelled = false
    fetchGroupCatalogue(activeGroupId).then(
      (rows) => {
        if (!cancelled) setProducts(rows)
      },
      (e: unknown) => {
        if (!cancelled) setError(friendlyError(e))
      },
    )
    return () => {
      cancelled = true
    }
  }, [activeGroupId])

  const rows = cart.lines.map((line) => ({
    line,
    product: products?.find((p) => p.product_id === line.productId),
  }))
  const total = rows.reduce((sum, r) => sum + (r.product ? r.product.price_paise * r.line.quantity : 0), 0)
  const hasMissing = rows.some((r) => !r.product || r.product.stock < 1)

  async function placeOrder() {
    if (activeGroupId === null) return
    setError(null)
    setBusy(true)
    const items = cart.lines.map((l) => ({ product_id: l.productId, quantity: l.quantity }))
    const { error: e } = await supabase.rpc('place_order', { p_group_id: activeGroupId, p_items: items })
    if (e) {
      setError(friendlyError(e))
      setBusy(false)
      void loadCatalogue(activeGroupId)
      return
    }
    cart.clear()
    void navigate('/orders')
  }

  return (
    <Layout>
      <ShopNav />
      <h1 className="font-display mb-4 text-3xl font-semibold tracking-tight text-ink">Your cart</h1>
      {activeGroup && cart.lines.length > 0 && (
        <p className="mb-4 inline-flex items-center gap-1.5 rounded-full bg-sage px-3.5 py-1 text-sm text-forest">
          Ordering for <span className="font-semibold">{activeGroup.name}</span>
        </p>
      )}
      {cart.lines.length === 0 ? (
        <div className="rounded-2xl border border-oat-border bg-white p-5 text-ink-muted shadow-xs">
          Your cart is empty.{' '}
          <Link to="/" className="font-semibold text-forest underline underline-offset-2">
            Browse products
          </Link>
        </div>
      ) : (
        <>
          <ul className="space-y-3">
            {rows.map(({ line, product }) => (
              <li key={line.productId} className="rounded-2xl border border-oat-border bg-white p-4 shadow-xs">
                {!product ? (
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm text-ink-muted">
                      {products ? 'An item in your cart is no longer available.' : 'Loading...'}
                    </p>
                    <button
                      type="button"
                      onClick={() => cart.remove(line.productId)}
                      className="min-h-11 rounded-xl border border-oat-border px-3.5 text-sm font-medium text-ink active:bg-oat"
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h2 className="font-display text-lg font-semibold text-ink">{product.name}</h2>
                        <p className="text-sm tabular-nums text-ink-muted">
                          {formatRupees(product.price_paise)} each
                        </p>
                      </div>
                      <p className="tabular-nums text-base font-bold text-forest">
                        {formatRupees(product.price_paise * line.quantity)}
                      </p>
                    </div>
                    {line.quantity > product.stock && (
                      <p className="mt-2 text-sm font-medium text-red-800">
                        {product.stock < 1 ? 'Out of stock' : `Only ${product.stock} left of this item`}
                      </p>
                    )}
                    <div className="mt-3 flex items-center gap-2">
                      <div className="inline-flex items-center gap-1 rounded-xl border border-oat-border bg-linen p-0.5">
                        <button
                          type="button"
                          aria-label={`Decrease ${product.name}`}
                          onClick={() => cart.setQuantity(line.productId, line.quantity - 1)}
                          className={stepper}
                        >
                          -
                        </button>
                        <QuantityInput
                          label={`Quantity of ${product.name}`}
                          value={line.quantity}
                          max={Math.max(product.stock, 1)}
                          onCommit={(n) => cart.setQuantity(line.productId, n)}
                        />
                        <button
                          type="button"
                          aria-label={`Increase ${product.name}`}
                          disabled={line.quantity >= product.stock}
                          onClick={() => cart.setQuantity(line.productId, line.quantity + 1)}
                          className={stepper}
                        >
                          +
                        </button>
                      </div>
                      <button
                        type="button"
                        aria-label={`Remove ${product.name}`}
                        onClick={() => cart.remove(line.productId)}
                        className="ml-auto min-h-11 rounded-xl px-3.5 text-sm font-medium text-red-800 active:bg-red-50"
                      >
                        Remove
                      </button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
          <div className="mt-5 rounded-2xl border border-oat-border bg-oat/70 p-4">
            <div className="flex items-center justify-between text-lg font-bold text-ink">
              <span>Total</span>
              <span data-testid="cart-total" className="tabular-nums text-xl text-forest">
                {formatRupees(total)}
              </span>
            </div>
            <p className="mt-1 text-xs text-ink-muted">Payment is collected offline at delivery.</p>
            <div className="mt-4 space-y-3">
              <ErrorNote message={error} />
              <button
                type="button"
                disabled={busy || !products || hasMissing || activeGroupId === null}
                onClick={() => void placeOrder()}
                className="min-h-12 w-full rounded-xl bg-forest px-4 text-base font-semibold text-white active:bg-forest-hover disabled:opacity-60"
              >
                Place order
              </button>
            </div>
          </div>
        </>
      )}
      {cart.lines.length === 0 && <ErrorNote message={error} />}
    </Layout>
  )
}
