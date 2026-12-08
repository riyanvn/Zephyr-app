import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { expect, test, type Page } from '@playwright/test'

const URL = 'http://127.0.0.1:54321'
const ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
const PASSWORD = 'test-pass-1'

const rand = () => Math.random().toString(36).slice(2, 8)

let admin: SupabaseClient
const createdProducts: number[] = []

async function clientFor(username: string): Promise<SupabaseClient> {
  const client = createClient(URL, ANON_KEY, { auth: { persistSession: false } })
  const { error } = await client.auth.signInWithPassword({ email: `${username}@residents.invalid`, password: PASSWORD })
  if (error) throw error
  return client
}

type Resident = { username: string; fullName: string; client: SupabaseClient }

/** A new resident. `tag` goes into the name so one search finds just this test's residents. */
async function newResident(tag: string, first: string, apartment: string): Promise<Resident> {
  const username = `adm_${rand()}${rand()}`
  const fullName = `${first} ${tag}`
  const client = createClient(URL, ANON_KEY, { auth: { persistSession: false } })
  const { error } = await client.auth.signUp({
    email: `${username}@residents.invalid`,
    password: PASSWORD,
    options: { data: { username, full_name: fullName, apartment } },
  })
  if (error) throw error
  return { username, fullName, client }
}

async function newProduct(name: string, stock: number, price = 5000): Promise<number> {
  const { data, error } = await admin.from('products').insert({ name, price_paise: price, stock }).select()
  if (error) throw error
  const id = (data as { id: number }[])[0].id
  createdProducts.push(id)
  return id
}

async function order(r: Resident, productId: number, quantity: number): Promise<number> {
  const { data, error } = await r.client.rpc('place_order', { p_items: [{ product_id: productId, quantity }] })
  if (error) throw error
  return (typeof data === 'object' && data !== null ? (data as { id: number }).id : data) as number
}

async function adminLogIn(page: Page) {
  await page.goto('/login')
  await page.getByLabel('Username').fill('admin')
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page).toHaveURL('/admin/orders')
}

async function search(page: Page, text: string) {
  await page.getByLabel('Search name or username').fill(text)
}

/** A select in the filter panel; its accessible name is its label plus its options. */
const filter = (page: Page, label: string) => page.locator('#admin-filters').getByRole('combobox', { name: new RegExp(`^${label}`) })

const adminOrder = (page: Page, id: number) => page.getByTestId('admin-order').filter({ hasText: new RegExp(`Order #${id}(?!\\d)`) })

test.beforeAll(async () => {
  admin = await clientFor('admin')
})

test.afterAll(async () => {
  for (const id of createdProducts) await admin.from('products').update({ shown: false }).eq('id', id)
})

test('orders list: change status and paid inline, refund flow, persisted after reload', async ({ page }) => {
  const tag = `T${rand()}`
  const product = await newProduct(`Lime ${tag}`, 50)
  const meera = await newResident(tag, 'Meera', '2A')
  const arjun = await newResident(tag, 'Arjun', '4B')
  const o1 = await order(meera, product, 2)
  const o2 = await order(arjun, product, 1)

  await adminLogIn(page)
  await search(page, tag)
  const row1 = adminOrder(page, o1)
  const row2 = adminOrder(page, o2)
  await expect(row1).toContainText(`Meera ${tag}`)
  await expect(row1).toContainText('2A')
  await expect(row1).toContainText(`2 x Lime ${tag}`)
  await expect(row1).toContainText('₹100.00')
  await expect(row2).toContainText(`Arjun ${tag}`)
  await expect(row2).toContainText('4B')
  // Newest first.
  const ids = await page.getByTestId('admin-order').allTextContents()
  expect(ids[0]).toContain(`Order #${o2}`)

  await row1.getByLabel(`Status of order ${o1}`).selectOption('completed')
  await expect(row1).toContainText('Completed') // badge, so the server has confirmed
  await row1.getByLabel(`Paid, order ${o1}`).click()
  await expect(row1.getByLabel(`Paid, order ${o1}`)).toBeChecked()

  await page.reload()
  await search(page, tag)
  await expect(adminOrder(page, o1).getByLabel(`Status of order ${o1}`)).toHaveValue('completed')
  await expect(adminOrder(page, o1).getByLabel(`Paid, order ${o1}`)).toBeChecked()
  await expect(adminOrder(page, o2).getByLabel(`Paid, order ${o2}`)).not.toBeChecked()

  // Refunded only appears on paid, cancelled orders.
  await expect(adminOrder(page, o1).getByLabel(`Refunded, order ${o1}`)).toHaveCount(0)
  await adminOrder(page, o1).getByLabel(`Status of order ${o1}`).selectOption('cancelled')
  await expect(adminOrder(page, o1)).toContainText('Refund due')
  await expect(adminOrder(page, o2)).not.toContainText('Refund due')
  await adminOrder(page, o1).getByLabel(`Refunded, order ${o1}`).click()
  await expect(adminOrder(page, o1)).not.toContainText('Refund due')
  await expect(adminOrder(page, o1).getByLabel(`Refunded, order ${o1}`)).toBeChecked()
  // An unpaid cancelled order has no Refunded control.
  await adminOrder(page, o2).getByLabel(`Status of order ${o2}`).selectOption('cancelled')
  await expect(adminOrder(page, o2).getByLabel(`Status of order ${o2}`)).toHaveValue('cancelled')
  await expect(adminOrder(page, o2).getByLabel(`Refunded, order ${o2}`)).toHaveCount(0)
})

test('filters: status, paid, refund due, apartment, date range, and Clear', async ({ page }) => {
  const tag = `F${rand()}`
  const product = await newProduct(`Mint ${tag}`, 50)
  const a = await newResident(tag, 'Asha', '2A')
  const b = await newResident(tag, 'Bala', '4B')
  const oa = await order(a, product, 1)
  const ob = await order(b, product, 1)
  await admin.rpc('admin_set_paid', { p_order_id: ob, p_paid: true })
  await admin.rpc('admin_set_status', { p_order_id: ob, p_status: 'cancelled' })

  await adminLogIn(page)
  await search(page, tag)
  await expect(page.getByTestId('admin-order')).toHaveCount(2)
  await page.getByRole('button', { name: /^Filters/ }).click()

  await filter(page, 'Status').selectOption('pending')
  await expect(page.getByTestId('admin-order')).toHaveCount(1)
  await expect(adminOrder(page, oa)).toBeVisible()
  await filter(page, 'Status').selectOption('')
  await filter(page, 'Paid').selectOption('yes')
  await expect(adminOrder(page, ob)).toBeVisible()
  await expect(page.getByTestId('admin-order')).toHaveCount(1)
  await filter(page, 'Paid').selectOption('')
  await page.getByLabel('Refund due only').check()
  await expect(page.getByTestId('admin-order')).toHaveCount(1)
  await expect(adminOrder(page, ob)).toContainText('Refund due')
  await page.getByLabel('Refund due only').uncheck()
  await filter(page, 'Apartment').selectOption('2A')
  await expect(page.getByTestId('admin-order')).toHaveCount(1)
  await expect(adminOrder(page, oa)).toBeVisible()
  await filter(page, 'Apartment').selectOption('')
  await filter(page, 'Resident').selectOption({ label: `Bala ${tag}` })
  await expect(page.getByTestId('admin-order')).toHaveCount(1)
  await expect(adminOrder(page, ob)).toBeVisible()
  await filter(page, 'Resident').selectOption('')

  // Date range in IST days: today includes both, tomorrow onwards excludes both.
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
  await page.getByLabel('From date').fill(day(0))
  await page.getByLabel('To date').fill(day(0))
  await expect(page.getByTestId('admin-order')).toHaveCount(2)
  await page.getByLabel('From date').fill(day(1))
  await page.getByLabel('To date').fill(day(2))
  await expect(page.getByText('No orders match these filters.')).toBeVisible()

  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(page.getByLabel('Search name or username')).toHaveValue(tag) // search is outside the panel
  await expect(page.getByTestId('admin-order')).toHaveCount(2)
})

test('by apartment: natural order, pending only by default, toggle shows all, group totals', async ({ page }) => {
  const tag = `A${rand()}`
  const product = await newProduct(`Jam ${tag}`, 50, 10000)
  const a = await newResident(tag, 'Asha', '2A')
  const b = await newResident(tag, 'Bala', '10B')
  const oa = await order(a, product, 1)
  const ob1 = await order(b, product, 1)
  const ob2 = await order(b, product, 2)
  await admin.rpc('admin_set_status', { p_order_id: ob2, p_status: 'completed' })

  await adminLogIn(page)
  await page.getByRole('link', { name: 'By apartment' }).click()
  await expect(page).toHaveURL('/admin/by-apartment')
  await search(page, tag)

  const groups = page.getByTestId('apartment-group')
  await expect(groups).toHaveCount(2)
  await expect(groups.nth(0)).toContainText('Apartment 2A')
  await expect(groups.nth(1)).toContainText('Apartment 10B')
  await expect(groups.nth(0)).toContainText(`#${oa}`)
  await expect(groups.nth(1)).toContainText(`#${ob1}`)
  await expect(groups.nth(1)).not.toContainText(`#${ob2}`)
  await expect(groups.nth(1).getByLabel('Total for 10B')).toHaveText('₹100.00')

  await page.getByLabel('Include completed and cancelled').check()
  await expect(groups.nth(1)).toContainText(`#${ob2}`)
  await expect(groups.nth(1).getByLabel('Total for 10B')).toHaveText('₹300.00')

  // The switch and the search survive moving between views.
  await page.getByRole('link', { name: 'By product' }).click()
  await expect(page.getByLabel('Include completed and cancelled')).toBeChecked()
  await expect(page.getByLabel('Search name or username')).toHaveValue(tag)
})

test('by product: total quantity and every buyer', async ({ page }) => {
  const tag = `P${rand()}`
  const product = await newProduct(`Relish ${tag}`, 50)
  const a = await newResident(tag, 'Asha', '2A')
  const b = await newResident(tag, 'Bala', '4B')
  const oa = await order(a, product, 2)
  const ob = await order(b, product, 3)

  await adminLogIn(page)
  await page.getByRole('link', { name: 'By product' }).click()
  await search(page, tag)

  const row = page.getByTestId('product-row').filter({ hasText: `Relish ${tag}` })
  await expect(page.getByTestId('product-row')).toHaveCount(1)
  await expect(row.getByLabel(`Total quantity of Relish ${tag}`)).toHaveText('5')
  await row.getByText(`Relish ${tag}`).click() // expand
  await expect(row).toContainText(`Asha ${tag}`)
  await expect(row).toContainText('2A')
  await expect(row).toContainText(`Order #${oa}`)
  await expect(row).toContainText('x 2')
  await expect(row).toContainText(`Bala ${tag}`)
  await expect(row).toContainText('4B')
  await expect(row).toContainText(`Order #${ob}`)
  await expect(row).toContainText('x 3')
  await expect(row).toContainText('Pending')
})

test('moving a cancelled order back when stock is short shows the error and keeps filters', async ({ page }) => {
  const tag = `S${rand()}`
  const product = await newProduct(`Salt ${tag}`, 3)
  const a = await newResident(tag, 'Asha', '2A')
  const o = await order(a, product, 3)

  await adminLogIn(page)
  await search(page, tag)
  await adminOrder(page, o).getByLabel(`Status of order ${o}`).selectOption('cancelled')
  await expect(adminOrder(page, o).getByLabel(`Status of order ${o}`)).toHaveValue('cancelled')
  // Stock came back (3); now someone else's change leaves only 1.
  await admin.from('products').update({ stock: 1 }).eq('id', product)

  await adminOrder(page, o).getByLabel(`Status of order ${o}`).selectOption('pending')
  await expect(adminOrder(page, o).getByRole('alert')).toHaveText('Only 1 left of this item')
  await expect(adminOrder(page, o).getByLabel(`Status of order ${o}`)).toHaveValue('cancelled')
  await expect(page.getByLabel('Search name or username')).toHaveValue(tag)
})

test('cancelled orders are not counted in group totals or product quantities', async ({ page }) => {
  const tag = `C${rand()}`
  const product = await newProduct(`Honey ${tag}`, 50, 10000)
  const a = await newResident(tag, 'Asha', '2A')
  await order(a, product, 1)
  const oc = await order(a, product, 7)
  await admin.rpc('admin_set_status', { p_order_id: oc, p_status: 'cancelled' })

  await adminLogIn(page)
  await page.getByRole('link', { name: 'By apartment' }).click()
  await search(page, tag)
  await page.getByLabel('Include completed and cancelled').check()
  const group = page.getByTestId('apartment-group')
  await expect(group).toContainText(`#${oc}`)
  await expect(group.getByLabel('Total for 2A')).toHaveText('₹100.00')

  await page.getByRole('link', { name: 'By product' }).click()
  const row = page.getByTestId('product-row').filter({ hasText: `Honey ${tag}` })
  await expect(row.getByLabel(`Total quantity of Honey ${tag}`)).toHaveText('1')
  await row.getByText(`Honey ${tag}`).click()
  await expect(row).toContainText('x 7') // still listed, marked cancelled
  await expect(row).toContainText('Cancelled')
})

test('filter panel: refund-due only on the list, From after To hint, selected apartment stays an option', async ({ page }) => {
  const tag = `H${rand()}`
  const product = await newProduct(`Tea ${tag}`, 50)
  const a = await newResident(tag, 'Asha', '2A')
  await order(a, product, 1)

  await adminLogIn(page)
  await search(page, tag)
  await page.getByRole('button', { name: /^Filters/ }).click()
  await expect(page.getByLabel('Refund due only')).toBeVisible()
  await page.getByRole('link', { name: 'By apartment' }).click()
  await expect(page.getByLabel('Refund due only')).toHaveCount(0)
  await page.getByRole('link', { name: 'Orders', exact: true }).click()

  await filter(page, 'Apartment').selectOption('2A')
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
  await page.getByLabel('From date').fill(day(2))
  await page.getByLabel('To date').fill(day(0))
  await expect(page.getByText('The From date is after the To date')).toBeVisible()
  // Nothing in range, but the chosen apartment is still shown as selected.
  await expect(page.getByText('No orders match these filters.')).toBeVisible()
  await expect(filter(page, 'Apartment')).toHaveValue('2A')
})

test('admin views fit a 390px phone (no horizontal overflow), with screenshots', async ({ page }) => {
  const tag = `M${rand()}`
  const product = await newProduct(`Extra Long Product Name For Wrapping ${tag}`, 50, 123456)
  const a = await newResident(tag, 'Averyveryverylongfirstname Lastnamealsoverylong', '12-C')
  const b = await newResident(tag, 'Bala', '2A')
  const oa = await order(a, product, 7)
  await order(b, product, 1)
  await admin.rpc('admin_set_paid', { p_order_id: oa, p_paid: true })
  await admin.rpc('admin_set_status', { p_order_id: oa, p_status: 'cancelled' })

  const noOverflow = async () => {
    const m = (await page.evaluate(
      '({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth })',
    )) as { scroll: number; client: number }
    expect(m.scroll).toBeLessThanOrEqual(m.client)
  }
  const shot = (name: string) => page.screenshot({ path: `test-results/screens/${name}-390.png`, fullPage: true })

  await adminLogIn(page)
  await search(page, tag)
  await expect(page.getByTestId('admin-order')).toHaveCount(2)
  await page.getByRole('button', { name: /^Filters/ }).click()
  await noOverflow()
  await shot('admin-orders')
  await page.getByRole('button', { name: /^Filters/ }).click() // collapse, as on a normal visit

  await page.getByRole('link', { name: 'By apartment' }).click()
  await page.getByLabel('Include completed and cancelled').check()
  await expect(page.getByTestId('apartment-group')).toHaveCount(2)
  await noOverflow()
  await shot('admin-by-apartment')

  await page.getByRole('link', { name: 'By product' }).click()
  const row = page.getByTestId('product-row')
  await row.getByText(`Extra Long Product Name For Wrapping ${tag}`).click()
  await expect(row).toContainText('x 7')
  await noOverflow()
  await shot('admin-by-product')
})
