import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ErrorNote } from '../../components/Layout'
import { friendlyError } from '../../lib/errors'
import { formatRupees, parseRupeesToPaise } from '../../lib/format'
import {
  addGroupMember,
  addGroupProduct,
  deleteGroup,
  fetchAdminCustomers,
  fetchAllProducts,
  fetchGroupMembers,
  fetchGroupProducts,
  fetchGroups,
  removeGroupMember,
  removeGroupProduct,
  renameGroup,
  shownError,
  updateGroupProduct,
  type AdminCustomer,
  type AdminGroup,
  type AdminProduct,
  type GroupProductRow,
} from './adminApi'
import { useAdminAlerts } from './adminContext'
import { buttonClass, FieldBox, inputClass, primaryClass } from './fields'

function ListingRow({
  listing,
  product,
  onSavePrice,
  onToggleAvailable,
  onRemove,
  busy,
}: {
  listing: GroupProductRow
  product: AdminProduct
  onSavePrice: (paise: number) => Promise<void>
  onToggleAvailable: (available: boolean) => Promise<void>
  onRemove: () => Promise<void>
  busy: boolean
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
    <li data-testid="group-listing" className="space-y-2 py-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-semibold">{product.name}</p>
          <p className="text-xs text-stone-600">
            {formatRupees(listing.price_paise)} · Stock: {product.stock}
            {!product.active && ' · Archived product'}
          </p>
        </div>
        {!product.active && (
          <span className="rounded-full bg-stone-200 px-2 py-0.5 text-xs font-semibold text-stone-800">Archived</span>
        )}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (dirty && parsed !== null && !busy) void onSavePrice(parsed)
        }}
        className="flex flex-wrap items-center gap-2"
      >
        <input
          aria-label={`Price for ${product.name}`}
          inputMode="decimal"
          value={priceDraft}
          disabled={busy}
          onChange={(e) => setPriceDraft(e.target.value)}
          className="min-h-11 w-28 rounded-lg border border-stone-300 bg-white px-2 text-base text-stone-900"
        />
        <button
          type="submit"
          aria-label={`Save price for ${product.name}`}
          disabled={busy || !dirty}
          className={primaryClass}
        >
          Save
        </button>
      </form>
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            aria-label={`Available, ${product.name}`}
            checked={listing.available}
            disabled={busy}
            onChange={(e) => void onToggleAvailable(e.target.checked)}
            className="size-5"
          />
          Available
        </label>
        <button
          type="button"
          aria-label={`Remove ${product.name} from group`}
          disabled={busy}
          onClick={() => void onRemove()}
          className={`${buttonClass} text-red-800`}
        >
          Remove
        </button>
      </div>
    </li>
  )
}

export default function GroupDetailPage() {
  const { id } = useParams()
  const groupId = Number(id)
  const navigate = useNavigate()
  const { refreshAlerts } = useAdminAlerts()

  const [group, setGroup] = useState<AdminGroup | null | undefined>(undefined)
  const [customers, setCustomers] = useState<AdminCustomer[]>([])
  const [memberIds, setMemberIds] = useState<Set<string>>(new Set())
  const [products, setProducts] = useState<AdminProduct[]>([])
  const [listings, setListings] = useState<GroupProductRow[]>([])

  const [nameDraft, setNameDraft] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [memberSearch, setMemberSearch] = useState('')
  const [addProductId, setAddProductId] = useState('')
  const [addPrice, setAddPrice] = useState('')

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const [gList, mRows, cRows, pRows, gpRows] = await Promise.all([
        fetchGroups(),
        fetchGroupMembers(),
        fetchAdminCustomers(),
        fetchAllProducts(),
        fetchGroupProducts(),
      ])
      const found = gList.find((g) => g.id === groupId) ?? null
      setGroup(found)
      if (found) setNameDraft(found.name)
      const mSet = new Set(mRows.filter((m) => m.group_id === groupId).map((m) => m.user_id))
      setMemberIds(mSet)
      setCustomers(cRows)
      setProducts(pRows)
      const gListings = gpRows.filter((gp) => gp.group_id === groupId)
      setListings(gListings)
      const listedIds = new Set(gListings.map((l) => l.product_id))
      const firstUnlisted = pRows.find((p) => !listedIds.has(p.id))
      setAddProductId((curr) => (curr && !listedIds.has(Number(curr)) ? curr : firstUnlisted ? String(firstUnlisted.id) : ''))
      setError(null)
    } catch (e) {
      setError(friendlyError(e))
    }
  }, [groupId])

  useEffect(() => {
    let cancelled = false
    Promise.all([
      fetchGroups(),
      fetchGroupMembers(),
      fetchAdminCustomers(),
      fetchAllProducts(),
      fetchGroupProducts(),
    ]).then(
      ([gList, mRows, cRows, pRows, gpRows]) => {
        if (cancelled) return
        const found = gList.find((g) => g.id === groupId) ?? null
        setGroup(found)
        if (found) setNameDraft(found.name)
        setMemberIds(new Set(mRows.filter((m) => m.group_id === groupId).map((m) => m.user_id)))
        setCustomers(cRows)
        setProducts(pRows)
        const gListings = gpRows.filter((gp) => gp.group_id === groupId)
        setListings(gListings)
        const listedIds = new Set(gListings.map((l) => l.product_id))
        const firstUnlisted = pRows.find((p) => !listedIds.has(p.id))
        setAddProductId((curr) =>
          curr && !listedIds.has(Number(curr)) ? curr : firstUnlisted ? String(firstUnlisted.id) : '',
        )
        setError(null)
      },
      (e: unknown) => {
        if (!cancelled) setError(friendlyError(e))
      },
    )
    return () => {
      cancelled = true
    }
  }, [groupId])

  const members = useMemo(
    () => customers.filter((c) => memberIds.has(c.id)).sort((a, b) => a.full_name.localeCompare(b.full_name)),
    [customers, memberIds],
  )

  const candidates = useMemo(() => {
    const q = memberSearch.trim().toLowerCase()
    if (!q) return []
    return customers
      .filter((c) => !memberIds.has(c.id))
      .filter((c) => c.full_name.toLowerCase().includes(q) || c.phone.includes(q))
      .sort((a, b) => a.full_name.localeCompare(b.full_name))
  }, [customers, memberIds, memberSearch])

  const unlistedProducts = useMemo(() => {
    const listedIds = new Set(listings.map((l) => l.product_id))
    return products.filter((p) => !listedIds.has(p.id))
  }, [products, listings])

  async function run(action: () => Promise<unknown>, successNote?: string) {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await action()
      await Promise.all([load(), refreshAlerts()])
      if (successNote) setNotice(successNote)
    } catch (e) {
      setError(shownError(e))
    }
    setBusy(false)
  }

  async function onRename(e: FormEvent) {
    e.preventDefault()
    await run(() => renameGroup(groupId, nameDraft), 'Group renamed')
  }

  async function onDelete() {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await deleteGroup(groupId)
      await refreshAlerts()
      void navigate('/admin/groups')
    } catch (e) {
      setError(shownError(e))
      setConfirmDelete(false)
      setBusy(false)
    }
  }

  async function onAddListing(e: FormEvent) {
    e.preventDefault()
    const paise = parseRupeesToPaise(addPrice)
    if (!addProductId) return setError('Choose a product')
    if (paise === null) return setError('Enter a price in rupees, like 45 or 45.50')
    await run(async () => {
      await addGroupProduct(groupId, Number(addProductId), paise)
      setAddPrice('')
    }, 'Product added to group')
  }

  if (error && group === undefined) return <ErrorNote message={error} />
  if (group === undefined) return <p className="text-stone-600">Loading...</p>
  if (group === null) return <p className="text-stone-600">That group was not found.</p>

  return (
    <div className="space-y-4">
      <Link to="/admin/groups" className="inline-flex min-h-11 items-center text-sm font-semibold text-forest underline underline-offset-2">
        All groups
      </Link>

      <h1 className="font-display text-2xl font-semibold tracking-tight text-ink">{group.name}</h1>
      <ErrorNote message={error} />
      {notice && (
        <p role="status" className="rounded-xl bg-sage px-3 py-2 text-sm font-medium text-forest">
          {notice}
        </p>
      )}

      <section className="space-y-3 rounded-2xl border border-oat-border bg-white p-4 shadow-xs">
        <h2 className="font-bold">Group settings</h2>
        <form onSubmit={(e) => void onRename(e)} className="flex flex-wrap items-end gap-2">
          <div className="min-w-44 flex-1">
            <FieldBox label="Group name">
              <input value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} className={inputClass} />
            </FieldBox>
          </div>
          <button type="submit" disabled={busy} className={primaryClass}>
            Save name
          </button>
        </form>

        <div className="pt-1">
          {confirmDelete ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void onDelete()}
                className="min-h-11 rounded-lg bg-red-700 px-4 text-sm font-semibold text-white active:bg-red-800 disabled:opacity-60"
              >
                Yes, delete group
              </button>
              <button type="button" disabled={busy} onClick={() => setConfirmDelete(false)} className={buttonClass}>
                Keep
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmDelete(true)}
              className={`${buttonClass} text-red-800`}
            >
              Delete group
            </button>
          )}
        </div>
      </section>

      <section className="space-y-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-stone-200">
        <h2 className="font-bold">Members ({members.length})</h2>
        {members.length === 0 ? (
          <p className="text-sm text-stone-600">No members in this group yet.</p>
        ) : (
          <ul className="divide-y divide-stone-200">
            {members.map((m) => (
              <li key={m.id} data-testid="group-member" className="flex items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <Link to={`/admin/customers/${m.id}`} className="font-medium text-emerald-800 underline">
                    {m.full_name}
                  </Link>
                  <p className="text-xs text-stone-600">{m.phone}</p>
                </div>
                <button
                  type="button"
                  aria-label={`Remove ${m.full_name}`}
                  disabled={busy}
                  onClick={() => void run(() => removeGroupMember(groupId, m.id), `Removed ${m.full_name}`)}
                  className={`${buttonClass} text-red-800`}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="border-t border-stone-200 pt-3">
          <FieldBox label="Search customer to add" hint="Search by name or mobile number">
            <input
              type="search"
              value={memberSearch}
              onChange={(e) => setMemberSearch(e.target.value)}
              className={inputClass}
            />
          </FieldBox>
          {memberSearch.trim() && candidates.length === 0 && (
            <p className="mt-2 text-sm text-stone-600">No matching customers outside this group.</p>
          )}
          {candidates.length > 0 && (
            <ul className="mt-2 divide-y divide-stone-200">
              {candidates.map((c) => (
                <li key={c.id} data-testid="member-candidate" className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="font-medium">{c.full_name}</p>
                    <p className="text-xs text-stone-600">{c.phone}</p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Add ${c.full_name}`}
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await addGroupMember(groupId, c.id)
                        setMemberSearch('')
                      }, `Added ${c.full_name}`)
                    }
                    className={primaryClass}
                  >
                    Add
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="space-y-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-stone-200">
        <h2 className="font-bold">Price list ({listings.length})</h2>
        {listings.length === 0 ? (
          <p className="text-sm text-stone-600">No products listed in this group yet.</p>
        ) : (
          <ul className="divide-y divide-stone-200">
            {listings.map((l) => {
              const p = products.find((x) => x.id === l.product_id)
              if (!p) return null
              return (
                <ListingRow
                  key={l.product_id}
                  listing={l}
                  product={p}
                  busy={busy}
                  onSavePrice={(paise) => run(() => updateGroupProduct(groupId, l.product_id, { price_paise: paise }), 'Price saved')}
                  onToggleAvailable={(available) =>
                    run(() => updateGroupProduct(groupId, l.product_id, { available }))
                  }
                  onRemove={() => run(() => removeGroupProduct(groupId, l.product_id), 'Removed from group')}
                />
              )
            })}
          </ul>
        )}

        {unlistedProducts.length > 0 && (
          <form onSubmit={(e) => void onAddListing(e)} className="space-y-3 border-t border-stone-200 pt-3">
            <h3 className="text-sm font-bold">Add product to this group</h3>
            <div className="grid grid-cols-2 gap-2">
              <FieldBox label="Product to add">
                <select value={addProductId} onChange={(e) => setAddProductId(e.target.value)} className={inputClass}>
                  {unlistedProducts.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </FieldBox>
              <FieldBox label="Group price" hint="In rupees">
                <input inputMode="decimal" value={addPrice} onChange={(e) => setAddPrice(e.target.value)} className={inputClass} />
              </FieldBox>
            </div>
            <button type="submit" disabled={busy || !addProductId} className={primaryClass}>
              Add product to this group
            </button>
          </form>
        )}
      </section>
    </div>
  )
}
