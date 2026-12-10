import { useCallback, useEffect, useState } from 'react'
import { ErrorNote } from '../../components/Layout'
import { friendlyError } from '../../lib/errors'
import { formatRupees, parseStock } from '../../lib/format'
import { photoUrl } from '../shop/products'
import {
  deleteProduct,
  fetchAllProducts,
  fetchGroupProducts,
  fetchGroups,
  setProductActive,
  setStock,
  shownError,
  type AdminGroup,
  type AdminProduct,
  type GroupProductRow,
} from './adminApi'
import { buttonClass, primaryClass } from './fields'
import ProductForm from './ProductForm'

function ProductRow({
  product: p,
  listingsText,
  onChanged,
  onEdit,
}: {
  product: AdminProduct
  listingsText: string
  onChanged: () => Promise<void>
  onEdit: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [draft, setDraft] = useState(String(p.stock))

  async function change(action: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await action()
      await onChanged()
    } catch (e) {
      setError(shownError(e))
    }
    setConfirming(false)
    setBusy(false)
  }

  const [seen, setSeen] = useState(p.stock)
  if (p.stock !== seen) {
    setSeen(p.stock)
    if (parseStock(draft) === seen) setDraft(String(p.stock))
  }
  const next = parseStock(draft)
  const dirty = next !== p.stock

  return (
    <li
      data-testid="admin-product"
      aria-busy={busy}
      className={`rounded-2xl border border-oat-border bg-white p-4 shadow-xs ${busy ? 'opacity-70' : ''}`}
    >
      <div className="flex gap-3">
        {p.photo_path ? (
          <img src={photoUrl(p.photo_path)} alt="" loading="lazy" decoding="async" width={64} height={64} className="size-16 shrink-0 rounded-lg object-cover" />
        ) : (
          <div className="size-16 shrink-0 rounded-lg bg-stone-100" aria-hidden="true" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <h2 className="min-w-0 break-words font-semibold">{p.name}</h2>
            {!p.active && (
              <span className="shrink-0 rounded-full bg-stone-200 px-2 py-0.5 text-xs font-semibold text-stone-800">
                Archived
              </span>
            )}
          </div>
          {p.description && <p className="break-words text-sm text-ink-muted">{p.description}</p>}
          <p className="mt-1 text-xs text-ink-muted">
            Sold {p.unit === 'numbers' ? 'by count' : `per ${p.unit}`}, in steps of {p.increment}
          </p>
          <p className="mt-1 text-xs font-medium text-forest">{listingsText}</p>
        </div>
      </div>

      <form
        className="mt-3 flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (dirty && next !== null && !busy) void change(() => setStock(p.id, next))
        }}
      >
        <label className="flex items-center gap-2 text-sm font-medium">
          <span>Stock</span>
          <input
            aria-label={`Stock of ${p.name}`}
            inputMode="decimal"
            value={draft}
            disabled={busy}
            onChange={(e) => setDraft(e.target.value)}
            className="min-h-11 w-24 rounded-xl border border-oat-border bg-white px-2 text-center text-base tabular-nums text-ink"
          />
          {p.unit !== 'numbers' && <span className="text-ink-muted">{p.unit}</span>}
        </label>
        <button
          type="submit"
          aria-label={`Save stock of ${p.name}`}
          disabled={busy || !dirty || next === null}
          className={primaryClass}
        >
          Save
        </button>
        {next === null && <span className="text-xs font-medium text-red-800">Up to 3 decimals</span>}
      </form>

      <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
        <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            aria-label={`Active, ${p.name}`}
            checked={p.active}
            disabled={busy}
            onChange={(e) => void change(() => setProductActive(p.id, e.target.checked))}
            className="size-5"
          />
          Active
        </label>
        {confirming ? (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => void change(() => deleteProduct(p.id))}
              className="min-h-11 rounded-lg bg-red-700 px-4 text-sm font-semibold text-white active:bg-red-800 disabled:opacity-60"
            >
              Yes, delete
            </button>
            <button type="button" disabled={busy} onClick={() => setConfirming(false)} className={buttonClass}>
              Keep
            </button>
          </>
        ) : (
          <>
            <button type="button" aria-label={`Edit ${p.name}`} disabled={busy} onClick={onEdit} className={buttonClass}>
              Edit
            </button>
            <button
              type="button"
              aria-label={`Delete ${p.name}`}
              disabled={busy}
              onClick={() => setConfirming(true)}
              className={`${buttonClass} text-red-800`}
            >
              Delete
            </button>
          </>
        )}
      </div>
      {error && (
        <div className="mt-2">
          <ErrorNote message={error} />
        </div>
      )}
    </li>
  )
}

export default function ProductsAdminPage() {
  const [products, setProducts] = useState<AdminProduct[] | null>(null)
  const [groups, setGroups] = useState<AdminGroup[]>([])
  const [listings, setListings] = useState<GroupProductRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<'new' | number | null>(null)

  const load = useCallback(async () => {
    try {
      const [pRows, gRows, gpRows] = await Promise.all([
        fetchAllProducts(),
        fetchGroups(),
        fetchGroupProducts(),
      ])
      setProducts(pRows)
      setGroups(gRows)
      setListings(gpRows)
      setError(null)
    } catch (e) {
      setError(friendlyError(e))
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    Promise.all([fetchAllProducts(), fetchGroups(), fetchGroupProducts()]).then(
      ([pRows, gRows, gpRows]) => {
        if (cancelled) return
        setProducts(pRows)
        setGroups(gRows)
        setListings(gpRows)
        setError(null)
      },
      (e: unknown) => {
        if (!cancelled) setError(friendlyError(e))
      },
    )
    return () => {
      cancelled = true
    }
  }, [])

  async function saved() {
    setEditing(null)
    await load()
  }

  function formatListings(productId: number): string {
    const items = listings
      .filter((l) => l.product_id === productId)
      .map((l) => {
        const gName = groups.find((g) => g.id === l.group_id)?.name ?? `Group #${l.group_id}`
        return `${gName}: ${formatRupees(l.price_paise)}${l.available ? '' : ' (off)'}`
      })
      .sort()
    return items.length > 0 ? items.join(' · ') : 'Not listed in any group'
  }

  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-ink">Products</h1>
        {editing === null && (
          <button type="button" onClick={() => setEditing('new')} className={primaryClass}>
            Add product
          </button>
        )}
      </div>
      <ErrorNote message={error} />
      {editing === 'new' && (
        <div className="mb-3">
          <ProductForm
            product={null}
            groups={groups}
            listings={listings}
            onListingsChanged={load}
            onSaved={() => void saved()}
            onCancel={() => setEditing(null)}
          />
        </div>
      )}
      {!products && !error && <p className="text-stone-600">Loading...</p>}
      {products?.length === 0 && <p className="text-stone-600">No products yet.</p>}
      <ul className="space-y-3">
        {products?.map((p) =>
          editing === p.id ? (
            <li key={p.id}>
              <ProductForm
                product={p}
                groups={groups}
                listings={listings}
                onListingsChanged={load}
                onSaved={() => void saved()}
                onCancel={() => setEditing(null)}
              />
            </li>
          ) : (
            <ProductRow
              key={p.id}
              product={p}
              listingsText={formatListings(p.id)}
              onChanged={load}
              onEdit={() => setEditing(p.id)}
            />
          ),
        )}
      </ul>
    </>
  )
}
