import { useState, type FormEvent } from 'react'
import { ErrorNote } from '../../components/Layout'
import { parseRupeesToPaise, parseStock } from '../../lib/format'
import { photoUrl, type Product } from '../shop/products'
import { saveProduct, shownError, uploadPhoto } from './adminApi'
import { buttonClass, FieldBox, inputClass, primaryClass } from './fields'

/** Add (product = null) or edit one product. Photos are resized and uploaded on save. */
export default function ProductForm({
  product,
  onSaved,
  onCancel,
}: {
  product: Product | null
  onSaved: () => void
  onCancel: () => void
}) {
  const [name, setName] = useState(product?.name ?? '')
  const [price, setPrice] = useState(product ? (product.price_paise / 100).toFixed(2) : '')
  const [description, setDescription] = useState(product?.description ?? '')
  const [stock, setStock] = useState(String(product?.stock ?? 0))
  const [shown, setShown] = useState(product?.shown ?? true)
  const [photoPath, setPhotoPath] = useState(product?.photo_path ?? null)
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Editing any field clears the last error.
  const edit = <T,>(set: (v: T) => void) => (v: T) => {
    setError(null)
    set(v)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    const pricePaise = parseRupeesToPaise(price)
    const stockNum = parseStock(stock)
    if (!name.trim()) return setError('Enter a product name')
    if (pricePaise === null) return setError('Enter a price in rupees, like 45 or 45.50')
    if (stockNum === null) return setError('Stock must be a whole number, 0 or more')
    setBusy(true)
    setError(null)
    try {
      const path = file ? await uploadPhoto(file) : photoPath
      await saveProduct(product?.id ?? null, {
        name: name.trim(),
        price_paise: pricePaise,
        description: description.trim() || null,
        // Stock moves with every order. Sending the number loaded with the list would undo
        // orders placed while this form was open, so an edit sends it only if it was changed.
        ...(product === null || stockNum !== product.stock ? { stock: stockNum } : {}),
        shown,
        photo_path: path,
      })
      onSaved()
    } catch (err) {
      setError(shownError(err))
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-emerald-700">
      <h2 className="font-bold">{product ? 'Edit product' : 'New product'}</h2>
      <FieldBox label="Name">
        <input value={name} onChange={(e) => edit(setName)(e.target.value)} className={inputClass} />
      </FieldBox>
      <div className="grid grid-cols-2 gap-3">
        <FieldBox label="Price" hint="In rupees, like 45.50">
          <input
            inputMode="decimal"
            value={price}
            onChange={(e) => edit(setPrice)(e.target.value)}
            className={inputClass}
          />
        </FieldBox>
        <FieldBox label="Stock">
          <input inputMode="numeric" value={stock} onChange={(e) => edit(setStock)(e.target.value)} className={inputClass} />
        </FieldBox>
      </div>
      <FieldBox label="Description">
        <textarea
          rows={2}
          value={description}
          onChange={(e) => edit(setDescription)(e.target.value)}
          className={`${inputClass} py-2`}
        />
      </FieldBox>
      <div>
        {photoPath && !file && (
          <div className="mb-2 flex items-center gap-3">
            <img src={photoUrl(photoPath)} alt="Current photo" className="size-16 rounded-lg object-cover" />
            <button type="button" onClick={() => setPhotoPath(null)} className={buttonClass}>
              Remove photo
            </button>
          </div>
        )}
        <FieldBox label="Photo">
          <input
            type="file"
            accept="image/*"
            onChange={(e) => edit(setFile)(e.target.files?.[0] ?? null)}
            className="block w-full text-sm file:mr-3 file:min-h-11 file:rounded-lg file:border-0 file:bg-stone-200 file:px-4 file:font-semibold"
          />
        </FieldBox>
      </div>
      <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
        <input type="checkbox" checked={shown} onChange={(e) => setShown(e.target.checked)} className="size-5" />
        Shown to residents
      </label>
      <ErrorNote message={error} />
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={`${primaryClass} flex-1`}>
          {busy ? 'Saving...' : 'Save product'}
        </button>
        <button type="button" disabled={busy} onClick={onCancel} className={buttonClass}>
          Cancel
        </button>
      </div>
    </form>
  )
}
