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
  'flex size-11 items-center justify-center rounded-lg border border-stone-300 text-lg font-semibold active:bg-stone-100 disabled:opacity-40'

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
      className="min-h-11 w-16 rounded-lg border border-stone-300 text-center text-base"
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
      <h1 className="mb-4 text-2xl font-bold">Your cart</h1>
      {activeGroup && cart.lines.length > 0 && (
        <p className="mb-3 text-sm text-stone-700">
          Ordering for <span className="font-semibold text-stone-900">{activeGroup.name}</span>
        </p>
      )}
      {cart.lines.length === 0 ? (
        <p className="text-stone-600">
          Your cart is empty.{' '}
          <Link to="/" className="font-semibold text-emerald-800 underline">
            Browse products
          </Link>
        </p>
      ) : (
        <>
          <ul className="space-y-3">
            {rows.map(({ line, product }) => (
              <li key={line.productId} className="rounded-xl bg-white p-3 shadow-sm ring-1 ring-stone-200">
                {!product ? (
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm text-stone-700">
                      {products ? 'An item in your cart is no longer available.' : 'Loading...'}
                    </p>
                    <button
                      type="button"
                      onClick={() => cart.remove(line.productId)}
                      className="min-h-11 rounded-lg border border-stone-300 px-3 text-sm font-medium"
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="flex justify-between gap-3">
                      <h2 className="font-semibold">{product.name}</h2>
                      <p className="font-semibold">{formatRupees(product.price_paise * line.quantity)}</p>
                    </div>
                    <p className="text-sm text-stone-600">{formatRupees(product.price_paise)} each</p>
                    {line.quantity > product.stock && (
                      <p className="mt-1 text-sm font-medium text-red-800">
                        {product.stock < 1 ? 'Out of stock' : `Only ${product.stock} left of this item`}
                      </p>
                    )}
                    <div className="mt-2 flex items-center gap-2">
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
                      <button
                        type="button"
                        aria-label={`Remove ${product.name}`}
                        onClick={() => cart.remove(line.productId)}
                        className="ml-auto min-h-11 rounded-lg px-3 text-sm font-medium text-red-800 active:bg-red-50"
                      >
                        Remove
                      </button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
          <div className="mt-5 flex items-center justify-between text-lg font-bold">
            <span>Total</span>
            <span data-testid="cart-total">{formatRupees(total)}</span>
          </div>
          <div className="mt-3 space-y-3">
            <ErrorNote message={error} />
            <button
              type="button"
              disabled={busy || !products || hasMissing || activeGroupId === null}
              onClick={() => void placeOrder()}
              className="min-h-12 w-full rounded-lg bg-emerald-800 px-4 text-base font-semibold text-white active:bg-emerald-900 disabled:opacity-60"
            >
              Place order
            </button>
          </div>
        </>
      )}
      {cart.lines.length === 0 && <ErrorNote message={error} />}
    </Layout>
  )
}
