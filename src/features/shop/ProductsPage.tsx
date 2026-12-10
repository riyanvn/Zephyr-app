import { useEffect, useState } from 'react'
import { ErrorNote, Layout } from '../../components/Layout'
import { friendlyError } from '../../lib/errors'
import { addQuantity, formatQuantity, formatRupees } from '../../lib/format'
import { useCart } from './useCart'
import {
  fetchGroupCatalogue,
  fetchMyGroups,
  photoUrl,
  type CatalogueProduct,
  type CustomerGroup,
} from './products'
import { ShopNav } from './ShopNav'

export default function ProductsPage() {
  const cart = useCart()
  const [groups, setGroups] = useState<CustomerGroup[] | null>(null)
  const [products, setProducts] = useState<CatalogueProduct[] | null>(null)
  const [loadedGroupId, setLoadedGroupId] = useState<number | null>(null)
  const [pendingSwitch, setPendingSwitch] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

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

  const activeGroupId =
    groups && groups.length > 0
      ? groups.some((g) => g.id === cart.groupId)
        ? cart.groupId!
        : groups[0].id
      : null

  useEffect(() => {
    if (groups !== null && cart.groupId !== activeGroupId) {
      cart.selectGroup(activeGroupId)
    }
  }, [groups, activeGroupId, cart])

  useEffect(() => {
    if (activeGroupId === null) return
    let cancelled = false
    fetchGroupCatalogue(activeGroupId).then(
      (rows) => {
        if (!cancelled) {
          setProducts(rows)
          setLoadedGroupId(activeGroupId)
          setError(null)
        }
      },
      (e: unknown) => {
        if (!cancelled) setError(friendlyError(e))
      },
    )
    return () => {
      cancelled = true
    }
  }, [activeGroupId])

  function onGroupChange(nextId: number) {
    if (nextId === activeGroupId) return
    if (cart.lines.length > 0) {
      setPendingSwitch(nextId)
      return
    }
    cart.selectGroup(nextId)
  }

  function confirmSwitch() {
    if (pendingSwitch === null) return
    const nextId = pendingSwitch
    setPendingSwitch(null)
    cart.selectGroup(nextId)
  }

  const catalogueLoading = activeGroupId !== null && loadedGroupId !== activeGroupId && !error
  const visibleProducts = loadedGroupId === activeGroupId ? products : null

  return (
    <Layout>
      <ShopNav />
      <div className="mb-5">
        <h1 className="font-display text-3xl font-semibold tracking-tight text-ink">Products</h1>
        <p className="mt-1 text-sm text-ink-muted">
          Fresh organic produce sourced directly from partner farmers.
        </p>
      </div>

      {groups && groups.length > 1 && activeGroupId !== null && (
        <div className="mb-5 space-y-2.5 rounded-2xl border border-oat-border bg-white p-4 shadow-xs">
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-ink">Delivery group</span>
            <select
              value={activeGroupId}
              onChange={(e) => onGroupChange(Number(e.target.value))}
              className="min-h-11 w-full rounded-xl border border-oat-border bg-linen/60 px-3 text-base text-ink focus:border-forest focus:bg-white"
            >
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
          {pendingSwitch !== null && (
            <div
              role="region"
              aria-label="Confirm group change"
              className="rounded-xl border border-amber-200 bg-amber-50 p-3.5"
            >
              <p className="text-sm font-medium text-ink">Switch group? Your cart will be emptied.</p>
              <div className="mt-2.5 flex gap-2">
                <button
                  type="button"
                  onClick={confirmSwitch}
                  className="min-h-11 flex-1 rounded-xl bg-forest px-3 text-sm font-semibold text-white active:bg-forest-hover"
                >
                  Switch group
                </button>
                <button
                  type="button"
                  onClick={() => setPendingSwitch(null)}
                  className="min-h-11 flex-1 rounded-xl border border-oat-border bg-white px-3 text-sm font-semibold text-ink active:bg-oat"
                >
                  Keep current group
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <ErrorNote message={error} />
      {(!groups || catalogueLoading) && !error && <p className="text-ink-muted">Loading...</p>}
      {groups?.length === 0 && (
        <p className="rounded-2xl border border-oat-border bg-white p-5 text-ink shadow-xs">
          You&apos;ll be able to order once we&apos;ve added you to a group.
        </p>
      )}
      {visibleProducts?.length === 0 && (
        <p className="rounded-2xl border border-oat-border bg-white p-5 text-ink-muted shadow-xs">
          Nothing is on sale in this group right now.
        </p>
      )}
      <ul className="space-y-3.5">
        {visibleProducts?.map((p) => {
          const inCart = cart.lines.find((l) => l.productId === p.product_id)?.quantity ?? 0
          const soldOut = p.stock < p.increment
          const atLimit = !soldOut && addQuantity(inCart, p.increment) > p.stock
          return (
            <li
              key={p.product_id}
              className="flex gap-4 rounded-2xl border border-oat-border bg-white p-4 shadow-xs"
            >
              {p.photo_path && (
                <img
                  src={photoUrl(p.photo_path)}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  width={112}
                  height={112}
                  className="size-24 shrink-0 rounded-xl border border-oat-border bg-oat object-cover sm:size-28"
                />
              )}
              <div className="flex min-w-0 flex-1 flex-col justify-between">
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="font-display text-lg font-semibold leading-snug text-ink">{p.name}</h2>
                    <p className="shrink-0 tabular-nums text-lg font-bold text-forest">
                      {formatRupees(p.price_paise)}
                      {p.unit !== 'numbers' && <span className="text-sm font-medium text-ink-muted"> / {p.unit}</span>}
                    </p>
                  </div>
                  {p.description && (
                    <p className="mt-1 text-sm leading-relaxed text-ink-muted">{p.description}</p>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  {soldOut ? (
                    <span className="inline-flex min-h-9 items-center rounded-full bg-oat px-3 text-sm font-semibold text-ink-muted">
                      Out of stock
                    </span>
                  ) : (
                    <>
                      <p className="w-full text-sm font-medium tabular-nums text-ink-muted">{formatQuantity(p.stock, p.unit)} available</p>
                      <button
                        type="button"
                        disabled={atLimit}
                        onClick={() => cart.add(p.product_id, p.increment)}
                        className="min-h-11 rounded-xl bg-forest px-4 text-sm font-semibold text-white active:bg-forest-hover disabled:opacity-50"
                      >
                        Add to cart
                      </button>
                      {inCart > 0 && (
                        <span className="rounded-full bg-sage px-3 py-1 text-xs font-semibold tabular-nums text-forest">
                          {atLimit
                            ? `All ${formatQuantity(inCart, p.unit)} are in your cart`
                            : `${formatQuantity(inCart, p.unit)} in your cart`}
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>
            </li>
          )
        })}
      </ul>
    </Layout>
  )
}
