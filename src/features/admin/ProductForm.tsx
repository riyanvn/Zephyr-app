import { useEffect, useState, type FormEvent } from 'react'
import { ErrorNote } from '../../components/Layout'
import { formatRupees, parseQuantity, parseRupeesToPaise, parseStock } from '../../lib/format'
import { photoUrl } from '../shop/products'
import {
  addGroupProduct,
  addUnitPreset,
  fetchUnitPresets,
  removeGroupProduct,
  saveProduct,
  shownError,
  updateGroupProduct,
  uploadPhoto,
  type AdminGroup,
  type AdminProduct,
  type GroupProductRow,
  type UnitPreset,
} from './adminApi'
import { buttonClass, FieldBox, inputClass, primaryClass } from './fields'

function ProductListingRow({
  listing,
  groupName,
  busy,
  onSavePrice,
  onToggle,
  onRemove,
}: {
  listing: GroupProductRow
  groupName: string
  busy: boolean
  onSavePrice: (paise: number) => Promise<void>
  onToggle: (available: boolean) => Promise<void>
  onRemove: () => Promise<void>
}) {
  const [priceDraft, setPriceDraft] = useState((listing.price_paise / 100).toFixed(2))
  const [seen, setSeen] = useState(listing.price_paise)
  if (listing.price_paise !== seen) {
    setSeen(listing.price_paise)
    setPriceDraft((listing.price_paise / 100).toFixed(2))
  }
  const parsed = parseRupeesToPaise(priceDraft)
  const dirty = parsed !== null && parsed !== listing.price_paise

  return (
    <li data-testid="product-listing" className="space-y-2 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{groupName}</span>
        <span className="text-sm font-semibold tabular-nums text-forest">{formatRupees(listing.price_paise)}</span>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (dirty && parsed !== null && !busy) void onSavePrice(parsed)
        }}
        className="flex flex-wrap items-center gap-2"
      >
        <input
          aria-label={`Price in ${groupName}`}
          inputMode="decimal"
          value={priceDraft}
          disabled={busy}
          onChange={(e) => setPriceDraft(e.target.value)}
          className="min-h-11 w-28 rounded-xl border border-oat-border bg-white px-2 text-base tabular-nums text-ink"
        />
        <button type="submit" disabled={busy || !dirty} className={primaryClass}>
          Save
        </button>
        <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            aria-label={`Available in ${groupName}`}
            checked={listing.available}
            disabled={busy}
            onChange={(e) => void onToggle(e.target.checked)}
            className="size-5"
          />
          On
        </label>
        <button
          type="button"
          aria-label={`Remove from ${groupName}`}
          disabled={busy}
          onClick={() => void onRemove()}
          className={`${buttonClass} text-red-800`}
        >
          Remove
        </button>
      </form>
    </li>
  )
}

/** Add (product = null) or edit one master product (with group listings when editing). */
export default function ProductForm({
  product,
  groups,
  listings,
  onListingsChanged,
  onSaved,
  onCancel,
}: {
  product: AdminProduct | null
  groups: AdminGroup[]
  listings: GroupProductRow[]
  onListingsChanged: () => Promise<void>
  onSaved: () => void
  onCancel: () => void
}) {
  const [name, setName] = useState(product?.name ?? '')
  const [description, setDescription] = useState(product?.description ?? '')
  const [stock, setStock] = useState(String(product?.stock ?? 0))
  const [unit, setUnit] = useState(product?.unit ?? '')
  const [increment, setIncrement] = useState(product ? String(product.increment) : '')
  const [presets, setPresets] = useState<UnitPreset[]>([])
  const [custom, setCustom] = useState<{ unit: string; step: string } | null>(null)
  const [unitError, setUnitError] = useState<string | null>(null)
  const [active, setActive] = useState(product?.active ?? true)
  const [photoPath, setPhotoPath] = useState(product?.photo_path ?? null)
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const productListings = product ? listings.filter((l) => l.product_id === product.id) : []
  const listedIds = new Set(productListings.map((l) => l.group_id))
  const unlistedGroups = groups.filter((g) => !listedIds.has(g.id))
  const [addGroupId, setAddGroupId] = useState('')
  const [addPrice, setAddPrice] = useState('')
  const [listingError, setListingError] = useState<string | null>(null)

  const resolvedAddGroupId = unlistedGroups.some((g) => String(g.id) === addGroupId)
    ? addGroupId
    : unlistedGroups[0]
      ? String(unlistedGroups[0].id)
      : ''

  const edit = <T,>(set: (v: T) => void) => (v: T) => {
    setError(null)
    set(v)
  }

  useEffect(() => {
    let cancelled = false
    fetchUnitPresets().then(
      (rows) => {
        if (!cancelled) setPresets(rows)
      },
      (e: unknown) => {
        if (!cancelled) setUnitError(shownError(e))
      },
    )
    return () => {
      cancelled = true
    }
  }, [])

  // The product's own unit and step stay choosable even if no preset has them.
  const units = [...new Set([...presets.map((p) => p.unit), ...(unit ? [unit] : [])])]
  const steps = [
    ...new Set([
      ...presets.filter((p) => p.unit === unit).map((p) => String(p.increment)),
      ...(increment ? [increment] : []),
    ]),
  ]

  function chooseUnit(next: string) {
    setError(null)
    setUnit(next)
    setIncrement(String(presets.find((p) => p.unit === next)?.increment ?? ''))
  }

  async function addCustom() {
    if (!custom) return
    const typed = custom.unit.trim()
    const step = parseQuantity(custom.step)
    if (!typed) return setUnitError('Enter a unit name')
    if (step === null || step <= 0) return setUnitError('Enter a step above 0, like 0.5 or 1')
    const name = units.find((u) => u.toLowerCase() === typed.toLowerCase()) ?? typed
    setBusy(true)
    setUnitError(null)
    try {
      await addUnitPreset(name, step)
      setPresets(await fetchUnitPresets())
      setError(null)
      setUnit(name)
      setIncrement(String(step))
      setCustom(null)
    } catch (e) {
      setUnitError(shownError(e))
    }
    setBusy(false)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    const stockNum = parseStock(stock)
    if (!name.trim()) return setError('Enter a product name')
    if (stockNum === null) return setError('Stock must be a number, 0 or more, with up to 3 decimals')
    if (!unit || !increment) return setError('Choose a unit')
    setBusy(true)
    setError(null)
    try {
      const path = file ? await uploadPhoto(file) : photoPath
      await saveProduct(product?.id ?? null, {
        name: name.trim(),
        description: description.trim() || null,
        // Stock moves with every order. Send only when changed on an edit.
        ...(product === null || stockNum !== product.stock ? { stock: stockNum } : {}),
        unit,
        increment: Number(increment),
        active,
        photo_path: path,
      })
      onSaved()
    } catch (err) {
      setError(shownError(err))
      setBusy(false)
    }
  }

  async function runListing(fn: () => Promise<void>) {
    setBusy(true)
    setListingError(null)
    try {
      await fn()
      await onListingsChanged()
    } catch (err) {
      setListingError(shownError(err))
    }
    setBusy(false)
  }

  async function onAddListing(e: FormEvent) {
    e.preventDefault()
    if (!product) return
    const paise = parseRupeesToPaise(addPrice)
    if (!resolvedAddGroupId) return setListingError('Choose a group')
    if (paise === null) return setListingError('Enter a price in rupees, like 45 or 45.50')
    await runListing(async () => {
      await addGroupProduct(Number(resolvedAddGroupId), product.id, paise)
      setAddPrice('')
    })
  }

  return (
    <div className="space-y-4 rounded-xl bg-white p-4 shadow-sm ring-1 ring-emerald-700">
      <form onSubmit={(e) => void submit(e)} className="space-y-3" noValidate>
        <h2 className="font-bold">{product ? 'Edit product' : 'New product'}</h2>
        <FieldBox label="Name">
          <input value={name} onChange={(e) => edit(setName)(e.target.value)} className={inputClass} />
        </FieldBox>
        <div className="grid grid-cols-2 gap-2">
          <FieldBox label="Unit">
            <select aria-label="Unit" value={unit} onChange={(e) => chooseUnit(e.target.value)} className={inputClass}>
              <option value="">Choose...</option>
              {units.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </FieldBox>
          <FieldBox label="Step">
            <select
              aria-label="Step"
              value={increment}
              disabled={!unit}
              onChange={(e) => edit(setIncrement)(e.target.value)}
              className={inputClass}
            >
              {steps.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </FieldBox>
        </div>
        {custom ? (
          <div
            className="space-y-2 rounded-xl border border-oat-border bg-linen p-3"
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void addCustom()
              }
            }}
          >
            <div className="grid grid-cols-2 gap-2">
              <FieldBox label="New unit name">
                <input
                  value={custom.unit}
                  maxLength={20}
                  onChange={(e) => setCustom({ ...custom, unit: e.target.value })}
                  className={inputClass}
                />
              </FieldBox>
              <FieldBox label="New step">
                <input
                  inputMode="decimal"
                  value={custom.step}
                  onChange={(e) => setCustom({ ...custom, step: e.target.value })}
                  className={inputClass}
                />
              </FieldBox>
            </div>
            <ErrorNote message={unitError} />
            <div className="flex gap-2">
              <button type="button" disabled={busy} onClick={() => void addCustom()} className={buttonClass}>
                Add unit
              </button>
              <button type="button" disabled={busy} onClick={() => setCustom(null)} className={buttonClass}>
                Close
              </button>
            </div>
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={() => {
                setUnitError(null)
                setError(null)
                setCustom({ unit, step: '' })
              }}
              className={buttonClass}
            >
              Add custom unit or step
            </button>
            <ErrorNote message={unitError} />
          </>
        )}
        <FieldBox label="Stock">
          <input inputMode="decimal" value={stock} onChange={(e) => edit(setStock)(e.target.value)} className={inputClass} />
        </FieldBox>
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
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="size-5" />
          Active (available to list in groups)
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

      {product && (
        <div className="space-y-3 border-t border-stone-200 pt-3">
          <h3 className="text-sm font-bold">Group listings</h3>
          {productListings.length === 0 ? (
            <p className="text-sm text-stone-600">Not listed in any group yet.</p>
          ) : (
            <ul className="divide-y divide-stone-200">
              {productListings.map((l) => {
                const gName = groups.find((g) => g.id === l.group_id)?.name ?? `Group #${l.group_id}`
                return (
                  <ProductListingRow
                    key={l.group_id}
                    listing={l}
                    groupName={gName}
                    busy={busy}
                    onSavePrice={(paise) => runListing(() => updateGroupProduct(l.group_id, product.id, { price_paise: paise }))}
                    onToggle={(available) => runListing(() => updateGroupProduct(l.group_id, product.id, { available }))}
                    onRemove={() => runListing(() => removeGroupProduct(l.group_id, product.id))}
                  />
                )
              })}
            </ul>
          )}

          {unlistedGroups.length > 0 && (
            <form onSubmit={(e) => void onAddListing(e)} className="space-y-2 border-t border-stone-200 pt-2" noValidate>
              <div className="grid grid-cols-2 gap-2">
                <FieldBox label="Add to group">
                  <select value={resolvedAddGroupId} onChange={(e) => setAddGroupId(e.target.value)} className={inputClass}>
                    {unlistedGroups.map((g) => (
                      <option key={g.id} value={String(g.id)}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </FieldBox>
                <FieldBox label="Listing price" hint="In rupees">
                  <input inputMode="decimal" value={addPrice} onChange={(e) => setAddPrice(e.target.value)} className={inputClass} />
                </FieldBox>
              </div>
              <button type="submit" disabled={busy} className={buttonClass}>
                Add listing
              </button>
            </form>
          )}
          <ErrorNote message={listingError} />
        </div>
      )}
    </div>
  )
}
