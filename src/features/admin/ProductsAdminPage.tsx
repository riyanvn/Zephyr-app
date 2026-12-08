import { useCallback, useEffect, useState } from 'react'
import { ErrorNote } from '../../components/Layout'
import { friendlyError } from '../../lib/errors'
import { formatRupees, parseStock } from '../../lib/format'
import { photoUrl, type Product } from '../shop/products'
import { deleteProduct, fetchAllProducts, setShown, setStock, shownError } from './adminApi'
import { buttonClass, primaryClass } from './fields'
import ProductForm from './ProductForm'

function ProductRow({ product: p, onChanged, onEdit }: { product: Product; onChanged: () => Promise<void>; onEdit: () => void }) {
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

  // Follow the server's stock after a reload, unless the admin has typed something different.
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
      className={`rounded-xl bg-white p-3 shadow-sm ring-1 ring-stone-200 ${busy ? 'opacity-70' : ''}`}
    >
      <div className="flex gap-3">
        {p.photo_path ? (
          <img src={photoUrl(p.photo_path)} alt="" className="size-16 shrink-0 rounded-lg object-cover" />
        ) : (
          <div className="size-16 shrink-0 rounded-lg bg-stone-100" aria-hidden="true" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <h2 className="min-w-0 break-words font-semibold">{p.name}</h2>
            {!p.shown && (
              <span className="shrink-0 rounded-full bg-stone-200 px-2 py-0.5 text-xs font-semibold text-stone-700">
                Hidden
              </span>
            )}
          </div>
          <p className="font-bold text-emerald-800">{formatRupees(p.price_paise)}</p>
          {p.description && <p className="break-words text-sm text-stone-600">{p.description}</p>}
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
            inputMode="numeric"
            value={draft}
            disabled={busy}
            onChange={(e) => setDraft(e.target.value)}
            className="min-h-11 w-20 rounded-lg border border-stone-300 bg-white px-2 text-center text-base text-stone-900"
          />
        </label>
        <button
          type="submit"
          aria-label={`Save stock of ${p.name}`}
          disabled={busy || !dirty || next === null}
          className={primaryClass}
        >
          Save
        </button>
        {next === null && <span className="text-xs font-medium text-red-800">Whole number</span>}
      </form>

      <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
        <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            aria-label={`Shown, ${p.name}`}
            checked={p.shown}
            disabled={busy}
            onChange={(e) => void change(() => setShown(p.id, e.target.checked))}
            className="size-5"
          />
          Shown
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
  const [products, setProducts] = useState<Product[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  // 'new', a product id being edited, or null.
  const [editing, setEditing] = useState<'new' | number | null>(null)

  const load = useCallback(async () => {
    try {
      setProducts(await fetchAllProducts())
      setError(null)
    } catch (e) {
      setError(friendlyError(e))
    }
  }, [])

  useEffect(() => {
    fetchAllProducts().then(setProducts, (e: unknown) => setError(friendlyError(e)))
  }, [])

  async function saved() {
    setEditing(null)
    await load()
  }

  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold">Products</h1>
        {editing === null && (
          <button type="button" onClick={() => setEditing('new')} className={primaryClass}>
            Add product
          </button>
        )}
      </div>
      <ErrorNote message={error} />
      {editing === 'new' && (
        <div className="mb-3">
          <ProductForm product={null} onSaved={() => void saved()} onCancel={() => setEditing(null)} />
        </div>
      )}
      {!products && !error && <p className="text-stone-500">Loading...</p>}
      {products?.length === 0 && <p className="text-stone-600">No products yet.</p>}
      <ul className="space-y-3">
        {products?.map((p) =>
          editing === p.id ? (
            <li key={p.id}>
              <ProductForm product={p} onSaved={() => void saved()} onCancel={() => setEditing(null)} />
            </li>
          ) : (
            <ProductRow key={p.id} product={p} onChanged={load} onEdit={() => setEditing(p.id)} />
          ),
        )}
      </ul>
    </>
  )
}
