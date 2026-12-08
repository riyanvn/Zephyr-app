import { useEffect, useState } from 'react'
import { ErrorNote, Layout } from '../../components/Layout'
import { friendlyError } from '../../lib/errors'
import { formatRupees } from '../../lib/format'
import { supabase } from '../../lib/supabase'
import { useCart } from './useCart'
import { fetchProducts, photoUrl, type Product } from './products'
import { ShopNav } from './ShopNav'

export default function ProductsPage() {
  const cart = useCart()
  const [noGroups, setNoGroups] = useState(false)
  const [products, setProducts] = useState<Product[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    Promise.all([supabase.rpc('my_groups'), fetchProducts()]).then(
      ([groupsRes, rows]) => {
        if (cancelled) return
        if (groupsRes.error) {
          setError(friendlyError(groupsRes.error))
          return
        }
        const groups = (groupsRes.data as { id: number; name: string }[] | null) ?? []
        setNoGroups(groups.length === 0)
        setProducts(rows)
      },
      (e: unknown) => {
        if (!cancelled) setError(friendlyError(e))
      },
    )
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <Layout>
      <ShopNav />
      <h1 className="mb-4 text-2xl font-bold">Products</h1>
      <ErrorNote message={error} />
      {!products && !error && <p className="text-stone-600">Loading...</p>}
      {products && noGroups && (
        <p className="rounded-xl bg-white p-4 text-stone-700 shadow-sm ring-1 ring-stone-200">
          You&apos;ll be able to order once we&apos;ve added you to a group.
        </p>
      )}
      {products && !noGroups && products.length === 0 && (
        <p className="text-stone-600">Nothing is on sale right now.</p>
      )}
      <ul className="space-y-3">
        {products?.map((p) => {
          const inCart = cart.lines.find((l) => l.productId === p.id)?.quantity ?? 0
          const soldOut = p.stock < 1
          const atLimit = !soldOut && inCart >= p.stock
          return (
            <li key={p.id} className="flex gap-3 rounded-xl bg-white p-3 shadow-sm ring-1 ring-stone-200">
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
                    <p className="text-sm font-semibold text-stone-500">Out of stock</p>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={atLimit}
                        onClick={() => cart.add(p.id, 1)}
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
