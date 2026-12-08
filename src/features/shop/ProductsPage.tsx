import { useEffect, useState } from 'react'
import { ErrorNote, Layout } from '../../components/Layout'
import { friendlyError } from '../../lib/errors'
import { formatRupees } from '../../lib/format'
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
      <h1 className="mb-4 text-2xl font-bold">Products</h1>

      {groups && groups.length > 1 && activeGroupId !== null && (
        <div className="mb-4 space-y-2">
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-stone-700">Delivery group</span>
            <select
              value={activeGroupId}
              onChange={(e) => onGroupChange(Number(e.target.value))}
              className="min-h-11 w-full rounded-lg border border-stone-300 bg-white px-3 text-base text-stone-900"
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
              className="rounded-xl bg-amber-50 p-3 ring-1 ring-amber-200"
            >
              <p className="text-sm font-medium text-stone-900">Switch group? Your cart will be emptied.</p>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={confirmSwitch}
                  className="min-h-11 flex-1 rounded-lg bg-emerald-800 px-3 text-sm font-semibold text-white"
                >
                  Switch group
                </button>
                <button
                  type="button"
                  onClick={() => setPendingSwitch(null)}
                  className="min-h-11 flex-1 rounded-lg border border-stone-300 bg-white px-3 text-sm font-semibold text-stone-800"
                >
                  Keep current group
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <ErrorNote message={error} />
      {(!groups || catalogueLoading) && !error && <p className="text-stone-600">Loading...</p>}
      {groups?.length === 0 && (
        <p className="rounded-xl bg-white p-4 text-stone-700 shadow-sm ring-1 ring-stone-200">
          You&apos;ll be able to order once we&apos;ve added you to a group.
        </p>
      )}
      {visibleProducts?.length === 0 && (
        <p className="text-stone-600">Nothing is on sale in this group right now.</p>
      )}
      <ul className="space-y-3">
        {visibleProducts?.map((p) => {
          const inCart = cart.lines.find((l) => l.productId === p.product_id)?.quantity ?? 0
          const soldOut = p.stock < 1
          const atLimit = !soldOut && inCart >= p.stock
          return (
            <li key={p.product_id} className="flex gap-3 rounded-xl bg-white p-3 shadow-sm ring-1 ring-stone-200">
              {p.photo_path && (
                <img
                  src={photoUrl(p.photo_path)}
                  alt=""
                  className="size-24 shrink-0 rounded-lg object-cover"
                />
              )}
              <div className="flex min-w-0 flex-1 flex-col">
                <h2 className="font-semibold">{p.name}</h2>
                {p.description && <p className="text-sm text-stone-600">{p.description}</p>}
                <p className="mt-1 font-bold text-emerald-800">{formatRupees(p.price_paise)}</p>
                <div className="mt-2">
                  {soldOut ? (
                    <p className="text-sm font-semibold text-stone-600">Out of stock</p>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={atLimit}
                        onClick={() => cart.add(p.product_id, 1)}
                        className="min-h-11 rounded-lg bg-emerald-800 px-4 text-sm font-semibold text-white active:bg-emerald-900 disabled:opacity-50"
                      >
                        Add to cart
                      </button>
                      {inCart > 0 && (
                        <p className="mt-1 text-xs text-stone-600">
                          {atLimit ? `All ${p.stock} are in your cart` : `${inCart} in your cart`}
                        </p>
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
