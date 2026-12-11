import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ErrorNote } from '../../components/Layout'
import { friendlyError } from '../../lib/errors'
import { addQuantity, formatQuantity, formatRupees, isStepOf, linePaise, parseQuantity } from '../../lib/format'
import {
  fetchAdminCustomers,
  fetchAllProducts,
  fetchGroupProducts,
  placeOrderFor,
  type AdminCustomer,
  type AdminProduct,
  type GroupProductRow,
} from './adminApi'

const control =
  'min-h-11 w-full rounded-xl border border-oat-border bg-white px-3 text-base text-ink focus:border-forest'

const stepper =
  'flex size-11 items-center justify-center rounded-xl text-lg font-semibold text-ink active:bg-white disabled:opacity-40'

type Data = { customers: AdminCustomer[]; products: AdminProduct[]; listings: GroupProductRow[] }

async function fetchData(): Promise<Data> {
  const [customers, products, listings] = await Promise.all([
    fetchAdminCustomers(),
    fetchAllProducts(),
    fetchGroupProducts(),
  ])
  return { customers, products, listings }
}

/** Why what is typed cannot be ordered, or null. */
function quantityError(text: string, p: AdminProduct): string | null {
  if (text === '') return null
  const n = parseQuantity(text)
  if (n === null) return 'Enter a number'
  if (n === 0) return null
  if (!isStepOf(n, p.increment)) return `Enter a multiple of ${formatQuantity(p.increment, p.unit)}`
  if (n > p.stock) return `Only ${formatQuantity(p.stock, p.unit)} left of this item`
  return null
}

/** The customer's own words for these two are about "your account"; the admin needs them about the customer. */
function orderError(e: unknown): string {
  const message = (e as { message?: string }).message
  if (message === 'account_inactive') return "This customer's account is switched off."
  if (message === 'not_in_group') return 'This customer is no longer in that group.'
  return friendlyError(e)
}

export default function NewOrderPage() {
  const [data, setData] = useState<Data | null>(null)
  const [customerId, setCustomerId] = useState('')
  const [chosenGroup, setChosenGroup] = useState<number | null>(null)
  const [typed, setTyped] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [placed, setPlaced] = useState<{ id: number; name: string } | null>(null)

  const load = useCallback(
    () => fetchData().then(setData, (e: unknown) => setError(friendlyError(e))),
    [],
  )

  useEffect(() => {
    void load()
  }, [load])

  const customers = (data?.customers ?? [])
    .filter((c) => c.role === 'resident' && c.active)
    .sort((a, b) => a.full_name.localeCompare(b.full_name))
  const customer = customers.find((c) => c.id === customerId)
  const group = customer?.groups.find((g) => g.id === chosenGroup) ?? customer?.groups[0]

  const prices = new Map(
    (data?.listings ?? [])
      .filter((l) => l.group_id === group?.id && l.available)
      .map((l) => [l.product_id, l.price_paise]),
  )
  const rows = (data?.products ?? [])
    .filter((p) => p.active && prices.has(p.id))
    .map((p) => {
      const text = typed[p.id] ?? ''
      return {
        product: p,
        price: prices.get(p.id)!,
        text,
        quantity: parseQuantity(text) ?? 0,
        problem: quantityError(text, p),
      }
    })
  const items = rows.filter((r) => r.quantity > 0)
  const blocked = items.length === 0 || rows.some((r) => r.problem)
  const total = items.reduce((sum, r) => sum + linePaise(r.quantity, r.price), 0)

  function pickCustomer(id: string) {
    setCustomerId(id)
    setChosenGroup(null)
    setTyped({})
    setError(null)
    setPlaced(null)
  }

  const type = (productId: number, text: string) => setTyped((t) => ({ ...t, [productId]: text }))

  async function place() {
    if (!customer || !group) return
    setBusy(true)
    setError(null)
    try {
      const id = await placeOrderFor(
        customer.id,
        group.id,
        items.map((r) => ({ product_id: r.product.id, quantity: r.quantity })),
      )
      // Clear everything, so a second tap cannot place the same order again.
      pickCustomer('')
      setPlaced({ id, name: customer.full_name })
    } catch (e) {
      setError(orderError(e))
    }
    await load()
    setBusy(false)
  }

  return (
    <section>
      <h1 className="font-display mb-4 text-2xl font-semibold tracking-tight text-ink">New order</h1>
      {placed && (
        <p role="status" className="mb-4 rounded-xl bg-sage px-4 py-3 text-sm font-semibold text-forest">
          Order #{placed.id} placed for {placed.name}.{' '}
          <Link to="/admin/orders" className="underline underline-offset-2">
            View orders
          </Link>
        </p>
      )}
      {!data && !error && <p className="text-ink-muted">Loading...</p>}
      {data && (
        <div className="space-y-3">
          <div>
            <label htmlFor="new-order-customer" className="mb-1 block text-sm font-medium">
              Customer
            </label>
            <select
              id="new-order-customer"
              value={customer ? customerId : ''}
              onChange={(e) => pickCustomer(e.target.value)}
              className={control}
            >
              <option value="">Choose a customer</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.full_name} · {c.phone}
                </option>
              ))}
            </select>
          </div>

          {customer && !group && (
            <p className="rounded-2xl border border-oat-border bg-white p-4 text-ink">
              This customer is not in a group yet.{' '}
              <Link to={`/admin/customers/${customer.id}`} className="font-semibold text-forest underline underline-offset-2">
                Add them to one
              </Link>
            </p>
          )}

          {group && (
            <>
              <div>
                <label htmlFor="new-order-group" className="mb-1 block text-sm font-medium">
                  Group
                </label>
                <select
                  id="new-order-group"
                  value={group.id}
                  onChange={(e) => {
                    setChosenGroup(Number(e.target.value))
                    setTyped({})
                    setError(null)
                  }}
                  className={control}
                >
                  {customer!.groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </div>

              {rows.length === 0 && (
                <p className="rounded-2xl border border-oat-border bg-white p-4 text-ink-muted">
                  Nothing is on sale in this group right now.
                </p>
              )}
              <ul className="space-y-3">
                {rows.map(({ product: p, price, text, quantity, problem }) => (
                  <li key={p.id} className="rounded-2xl border border-oat-border bg-white p-4 shadow-xs">
                    <div className="flex items-start justify-between gap-3">
                      <h2 className="font-display text-lg font-semibold text-ink">{p.name}</h2>
                      <p className="shrink-0 tabular-nums font-bold text-forest">
                        {formatRupees(price)}
                        {p.unit !== 'numbers' && <span className="text-sm font-medium text-ink-muted"> / {p.unit}</span>}
                      </p>
                    </div>
                    {p.stock < p.increment ? (
                      <p className="mt-2 text-sm font-semibold text-ink-muted">Out of stock</p>
                    ) : (
                      <>
                        <p className="text-sm tabular-nums text-ink-muted">{formatQuantity(p.stock, p.unit)} available</p>
                        <div className="mt-2 inline-flex items-center gap-1 rounded-xl border border-oat-border bg-linen p-0.5">
                          <button
                            type="button"
                            aria-label={`Decrease ${p.name}`}
                            disabled={quantity <= 0}
                            onClick={() => {
                              const less = addQuantity(quantity, -p.increment)
                              type(p.id, less > 0 ? String(less) : '')
                            }}
                            className={stepper}
                          >
                            -
                          </button>
                          <input
                            aria-label={`Quantity of ${p.name}`}
                            inputMode={Number.isInteger(p.increment) ? 'numeric' : 'decimal'}
                            placeholder="0"
                            value={text}
                            onChange={(e) => type(p.id, e.target.value.replace(/[^0-9.]/g, ''))}
                            className="min-h-11 w-20 rounded-lg border border-oat-border bg-white text-center text-base tabular-nums text-ink"
                          />
                          <button
                            type="button"
                            aria-label={`Increase ${p.name}`}
                            disabled={addQuantity(quantity, p.increment) > p.stock}
                            onClick={() => type(p.id, String(addQuantity(quantity, p.increment)))}
                            className={stepper}
                          >
                            +
                          </button>
                        </div>
                      </>
                    )}
                    {problem && <p className="mt-2 text-sm font-medium text-red-800">{problem}</p>}
                  </li>
                ))}
              </ul>
            </>
          )}

          <ErrorNote message={error} />
          {group && rows.length > 0 && (
            <div className="rounded-2xl border border-oat-border bg-oat/70 p-4">
              <div className="flex items-center justify-between text-lg font-bold text-ink">
                <span>Total</span>
                <span data-testid="new-order-total" className="tabular-nums text-xl text-forest">
                  {formatRupees(total)}
                </span>
              </div>
              <button
                type="button"
                disabled={busy || blocked}
                onClick={() => void place()}
                className="mt-3 min-h-12 w-full rounded-xl bg-forest px-4 text-base font-semibold text-white active:bg-forest-hover disabled:opacity-60"
              >
                {busy ? 'Placing...' : 'Place order'}
              </button>
            </div>
          )}
        </div>
      )}
      {!data && <ErrorNote message={error} />}
    </section>
  )
}
