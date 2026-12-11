import fs from 'node:fs'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { expect, test, type Page } from '@playwright/test'
import { expectAccessible, expectNoOverflow } from './a11y'

const URL = 'http://127.0.0.1:54321'
const ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
const PASSWORD = 'test-pass-1'

const rand = () => Math.random().toString(36).slice(2, 8)
function randomPhone(): string {
  const head = 6 + Math.floor(Math.random() * 4)
  const tail = String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, '0')
  return `${head}${tail}`
}

let admin: SupabaseClient
const createdProducts: number[] = []

async function clientFor(phone: string): Promise<SupabaseClient> {
  const client = createClient(URL, ANON_KEY, { auth: { persistSession: false } })
  const { error } = await client.auth.signInWithPassword({ email: `${phone}@residents.invalid`, password: PASSWORD })
  if (error) throw error
  return client
}

type Customer = { id: string; phone: string; fullName: string; client: SupabaseClient }

async function newGroup(name: string): Promise<number> {
  const { data, error } = await admin.from('groups').insert({ name }).select()
  if (error) throw error
  return Number((data as { id: number }[])[0].id)
}

async function newCustomer(tag: string, first: string, groupId: number): Promise<Customer> {
  const phone = randomPhone()
  const fullName = `${first} ${tag}`
  const client = createClient(URL, ANON_KEY, { auth: { persistSession: false } })
  const { data, error } = await client.auth.signUp({
    email: `${phone}@residents.invalid`,
    password: PASSWORD,
    options: { data: { username: `u${phone}`, phone, full_name: fullName } },
  })
  if (error) throw error
  const id = data.user!.id
  const add = await admin.rpc('admin_add_member', { p_group_id: groupId, p_user_id: id })
  if (add.error) throw add.error
  return { id, phone, fullName, client }
}

async function newProduct(name: string, stock: number): Promise<number> {
  const { data, error } = await admin.from('products').insert({ name, stock }).select()
  if (error) throw error
  const id = Number((data as { id: number }[])[0].id)
  createdProducts.push(id)
  return id
}

async function listInGroup(groupId: number, productId: number, pricePaise: number) {
  const { error } = await admin
    .from('group_products')
    .insert({ group_id: groupId, product_id: productId, price_paise: pricePaise })
  if (error) throw error
}

async function order(c: Customer, groupId: number, productId: number, quantity: number): Promise<number> {
  const { data, error } = await c.client.rpc('place_order', {
    p_group_id: groupId,
    p_items: [{ product_id: productId, quantity }],
  })
  if (error) throw error
  return Number(data)
}

async function adminLogIn(page: Page) {
  await page.goto('/login')
  await page.getByLabel('Username or mobile number').fill('9000000001')
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page).toHaveURL('/admin/orders')
}

async function search(page: Page, text: string) {
  await page.getByLabel('Search name or phone').fill(text)
}

const filter = (page: Page, label: string) =>
  page.locator('#admin-filters').getByRole('combobox', { name: new RegExp(`^${label}`) })

const adminOrder = (page: Page, id: number) =>
  page.getByTestId('admin-order').filter({ hasText: new RegExp(`Order #${id}(?!\\d)`) })

const showCancelled = (page: Page) => page.getByLabel('Show cancelled orders').check()
const cancelledRegion = (page: Page) => page.getByRole('region', { name: 'Cancelled orders' })

/** Actions with a date of their own ask for it first; `day` replaces today. */
async function confirmDate(page: Page, day?: string) {
  const box = page.getByRole('dialog')
  if (day) await box.getByLabel('Date', { exact: true }).fill(day)
  await box.getByRole('button', { name: 'Confirm' }).click()
  await expect(box).toHaveCount(0)
}

async function setStatus(page: Page, id: number, status: 'fulfilled' | 'cancelled', day?: string) {
  await adminOrder(page, id).getByLabel(`Status of order ${id}`).selectOption(status)
  await confirmDate(page, day)
}

test.beforeAll(async () => {
  admin = await clientFor('9000000001')
})

test.afterAll(async () => {
  for (const id of createdProducts) await admin.from('products').update({ active: false }).eq('id', id)
})

test('orders list: group, phone, Fulfilled status, paid and refund flow', async ({ page }) => {
  const tag = `T${rand()}`
  const gA = await newGroup(`East ${tag}`)
  const gB = await newGroup(`West ${tag}`)
  const product = await newProduct(`Lime ${tag}`, 50)
  await listInGroup(gA, product, 5000)
  await listInGroup(gB, product, 6000)

  const meera = await newCustomer(tag, 'Meera', gA)
  const arjun = await newCustomer(tag, 'Arjun', gB)
  const o1 = await order(meera, gA, product, 2)
  const o2 = await order(arjun, gB, product, 1)

  await adminLogIn(page)
  await showCancelled(page)
  await search(page, tag)
  const row1 = adminOrder(page, o1)
  const row2 = adminOrder(page, o2)
  await expect(row1).toContainText(`East ${tag}`)
  await expect(row1).toContainText(`Meera ${tag}`)
  await expect(row1).toContainText(meera.phone)
  await expect(row1).toContainText(`2 x Lime ${tag}`)
  await expect(row1).toContainText('₹100.00')
  await expect(row2).toContainText(`West ${tag}`)
  await expect(row2).toContainText(`Arjun ${tag}`)
  await expect(row2).toContainText(arjun.phone)

  const ids = await page.getByTestId('admin-order').allTextContents()
  expect(ids[0]).toContain(`Order #${o2}`)

  await setStatus(page, o1, 'fulfilled')
  await expect(row1).toContainText('Fulfilled')
  await row1.getByLabel(`Paid, order ${o1}`).click()
  await confirmDate(page)
  await expect(row1.getByLabel(`Paid, order ${o1}`)).toBeChecked()

  await page.reload()
  await showCancelled(page)
  await search(page, tag)
  await expect(adminOrder(page, o1).getByLabel(`Status of order ${o1}`)).toHaveValue('fulfilled')
  await expect(adminOrder(page, o1).getByLabel(`Paid, order ${o1}`)).toBeChecked()
  await expect(adminOrder(page, o2).getByLabel(`Paid, order ${o2}`)).not.toBeChecked()

  await expect(adminOrder(page, o1).getByLabel(`Refunded, order ${o1}`)).toHaveCount(0)
  await setStatus(page, o1, 'cancelled')
  await expect(adminOrder(page, o1)).toContainText('Refund due')
  await expect(adminOrder(page, o2)).not.toContainText('Refund due')
  await adminOrder(page, o1).getByLabel(`Refunded, order ${o1}`).click()
  await confirmDate(page)
  await expect(adminOrder(page, o1)).not.toContainText('Refund due')
  await expect(adminOrder(page, o1).getByLabel(`Refunded, order ${o1}`)).toBeChecked()

  await setStatus(page, o2, 'cancelled')
  await expect(adminOrder(page, o2).getByLabel(`Status of order ${o2}`)).toHaveValue('cancelled')
  await expect(adminOrder(page, o2).getByLabel(`Refunded, order ${o2}`)).toHaveCount(0)
})

test('filters: status, paid, refund due, group, customer, phone search, date range, and Clear', async ({
  page,
}) => {
  const tag = `F${rand()}`
  const gA = await newGroup(`BlockA ${tag}`)
  const gB = await newGroup(`BlockB ${tag}`)
  const product = await newProduct(`Mint ${tag}`, 50)
  await listInGroup(gA, product, 5000)
  await listInGroup(gB, product, 5000)

  const a = await newCustomer(tag, 'Asha', gA)
  const b = await newCustomer(tag, 'Bala', gB)
  const oa = await order(a, gA, product, 1)
  const ob = await order(b, gB, product, 1)
  await admin.rpc('admin_set_paid', { p_order_id: ob, p_paid: true })
  await admin.rpc('admin_set_status', { p_order_id: ob, p_status: 'cancelled' })

  await adminLogIn(page)
  await showCancelled(page)
  await search(page, b.phone)
  await expect(page.getByTestId('admin-order')).toHaveCount(1)
  await expect(adminOrder(page, ob)).toBeVisible()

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
  await filter(page, 'Group').selectOption(String(gA))
  await expect(page.getByTestId('admin-order')).toHaveCount(1)
  await expect(adminOrder(page, oa)).toBeVisible()
  await filter(page, 'Group').selectOption('')
  await filter(page, 'Customer').selectOption({ label: `Bala ${tag}` })
  await expect(page.getByTestId('admin-order')).toHaveCount(1)
  await expect(adminOrder(page, ob)).toBeVisible()
  await filter(page, 'Customer').selectOption('')

  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
  await page.getByLabel('From date').fill(day(0))
  await page.getByLabel('To date').fill(day(0))
  await expect(page.getByTestId('admin-order')).toHaveCount(2)
  await page.getByLabel('From date').fill(day(1))
  await page.getByLabel('To date').fill(day(2))
  await expect(page.getByText('No orders match these filters.')).toBeVisible()

  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(page.getByLabel('Search name or phone')).toHaveValue(tag)
  await expect(page.getByTestId('admin-order')).toHaveCount(2)
})

test('by group and by product show pending and fulfilled orders by default, across products and groups', async ({
  page,
}) => {
  const tag = `G${rand()}`
  const gA = await newGroup(`Alpha ${tag}`)
  const gB = await newGroup(`Beta ${tag}`)
  const jam = await newProduct(`Jam ${tag}`, 50)
  const ghee = await newProduct(`Ghee ${tag}`, 50)
  for (const g of [gA, gB]) {
    await listInGroup(g, jam, 10000)
    await listInGroup(g, ghee, 50000)
  }

  const a = await newCustomer(tag, 'Asha', gA)
  const b = await newCustomer(tag, 'Bala', gB)
  const oa = await order(a, gA, jam, 1)
  const ob1 = await order(b, gB, jam, 1)
  const both = await b.client.rpc('place_order', {
    p_group_id: gB,
    p_items: [
      { product_id: jam, quantity: 2 },
      { product_id: ghee, quantity: 1 },
    ],
  })
  if (both.error) throw both.error
  const ob2 = Number(both.data)
  await admin.rpc('admin_set_status', { p_order_id: oa, p_status: 'fulfilled' })
  await admin.rpc('admin_set_status', { p_order_id: ob2, p_status: 'fulfilled' })

  await adminLogIn(page)
  await page.getByRole('link', { name: 'By group' }).click()
  await expect(page).toHaveURL('/admin/by-group')
  await search(page, tag)

  await expect(page.getByLabel('Pending only')).not.toBeChecked()
  const groups = page.getByTestId('order-group')
  await expect(groups).toHaveCount(2)
  await expect(groups.nth(0)).toContainText(`Alpha ${tag}`)
  await expect(groups.nth(0)).toContainText(`Order #${oa}`)
  await expect(groups.nth(1)).toContainText(`Beta ${tag}`)
  await expect(groups.nth(1)).toContainText(`#${ob1}`)
  await expect(groups.nth(1)).toContainText(`#${ob2}`)
  await expect(groups.nth(1).getByLabel(`Total for Beta ${tag}`)).toHaveText('₹800.00')

  await page.getByRole('link', { name: 'By product' }).click()
  await expect(page.getByTestId('product-row')).toHaveCount(2)
  await expect(page.getByLabel(`Total quantity of Jam ${tag}`)).toHaveText('4')
  await expect(page.getByLabel(`Total quantity of Ghee ${tag}`)).toHaveText('1')

  await expect(page.getByLabel(`Total price of Jam ${tag}`)).toHaveText('₹400.00')
  await expect(page.getByLabel(`Total price of Ghee ${tag}`)).toHaveText('₹500.00')
  await expect(page.getByLabel('Total for all products')).toHaveText('₹900.00')

  await page.getByRole('link', { name: 'By customer' }).click()
  await expect(page).toHaveURL('/admin/by-customer')
  const customers = page.getByTestId('customer-group')
  await expect(customers).toHaveCount(2)
  await expect(customers.nth(0)).toContainText(`Asha ${tag}`)
  await expect(customers.nth(0)).toContainText(`@u${a.phone}`)
  await expect(customers.nth(0)).toContainText(`Order #${oa}`)
  await expect(customers.nth(0)).toContainText(`Alpha ${tag}`)
  await expect(customers.nth(0).getByLabel(`Total for Asha ${tag}`)).toHaveText('₹100.00')
  await expect(customers.nth(1)).toContainText(`#${ob1}`)
  await expect(customers.nth(1)).toContainText(`#${ob2}`)
  await expect(customers.nth(1).getByLabel(`Total for Bala ${tag}`)).toHaveText('₹800.00')

  // The Customer filter narrows this view to that customer.
  await page.getByRole('button', { name: /^Filters/ }).click()
  await filter(page, 'Customer').selectOption({ label: `Bala ${tag}` })
  await expect(customers).toHaveCount(1)
  await filter(page, 'Customer').selectOption('')
  await page.getByRole('button', { name: /^Filters/ }).click()
  await page.getByRole('link', { name: 'By product' }).click()

  await page.getByLabel('Pending only').check()
  await expect(page.getByTestId('product-row')).toHaveCount(1)
  await expect(page.getByLabel(`Total quantity of Jam ${tag}`)).toHaveText('1')

  await page.getByRole('link', { name: 'By group' }).click()
  await expect(page.getByLabel('Pending only')).toBeChecked()
  await expect(page.getByLabel('Search name or phone')).toHaveValue(tag)
  await expect(groups).toHaveCount(1)
  await expect(groups.nth(0).getByLabel(`Total for Beta ${tag}`)).toHaveText('₹100.00')
})

test('by product: total quantity, per-group breakdown, buyers with prices, and group filter', async ({
  page,
}) => {
  const tag = `P${rand()}`
  const gA = await newGroup(`North ${tag}`)
  const gB = await newGroup(`South ${tag}`)
  const product = await newProduct(`Relish ${tag}`, 50)
  await listInGroup(gA, product, 5000)
  await listInGroup(gB, product, 6500)

  const a = await newCustomer(tag, 'Asha', gA)
  const b = await newCustomer(tag, 'Bala', gB)
  const oa = await order(a, gA, product, 2)
  const ob = await order(b, gB, product, 3)

  await adminLogIn(page)
  await page.getByRole('link', { name: 'By product' }).click()
  await search(page, tag)

  const row = page.getByTestId('product-row').filter({ hasText: `Relish ${tag}` })
  await expect(page.getByTestId('product-row')).toHaveCount(1)
  await expect(row.getByLabel(`Total quantity of Relish ${tag}`)).toHaveText('5')
  await row.getByText(`Relish ${tag}`).click()
  await expect(row).toContainText(`North ${tag}: 2`)
  await expect(row).toContainText(`South ${tag}: 3`)
  await expect(row).toContainText(`Asha ${tag}`)
  await expect(row).toContainText(a.phone)
  await expect(row).toContainText(`Order #${oa}`)
  await expect(row).toContainText('₹50.00')
  await expect(row).toContainText('x 2')
  await expect(row).toContainText(`Bala ${tag}`)
  await expect(row).toContainText(b.phone)
  await expect(row).toContainText(`Order #${ob}`)
  await expect(row).toContainText('₹65.00')
  await expect(row).toContainText('x 3')
  await expect(row).toContainText('Pending')

  // Group filter narrows By product to that group.
  await page.getByRole('button', { name: /^Filters/ }).click()
  await filter(page, 'Group').selectOption(String(gB))
  await expect(row.getByLabel(`Total quantity of Relish ${tag}`)).toHaveText('3')
})

test('moving a cancelled order back when stock is short shows the error and keeps filters', async ({ page }) => {
  const tag = `S${rand()}`
  const gA = await newGroup(`Zone ${tag}`)
  const product = await newProduct(`Salt ${tag}`, 3)
  await listInGroup(gA, product, 5000)
  const a = await newCustomer(tag, 'Asha', gA)
  const o = await order(a, gA, product, 3)

  await adminLogIn(page)
  await showCancelled(page)
  await search(page, tag)
  await setStatus(page, o, 'cancelled')
  await expect(adminOrder(page, o).getByLabel(`Status of order ${o}`)).toHaveValue('cancelled')
  await admin.from('products').update({ stock: 1 }).eq('id', product)

  await adminOrder(page, o).getByLabel(`Status of order ${o}`).selectOption('pending')
  await expect(adminOrder(page, o).getByRole('alert')).toHaveText('Only 1 left of this item')
  await expect(adminOrder(page, o).getByLabel(`Status of order ${o}`)).toHaveValue('cancelled')
  await expect(page.getByLabel('Search name or phone')).toHaveValue(tag)
})

test('cancelled orders are not counted in group totals or product quantities', async ({ page }) => {
  const tag = `C${rand()}`
  const gA = await newGroup(`Block ${tag}`)
  const product = await newProduct(`Honey ${tag}`, 50)
  await listInGroup(gA, product, 10000)
  const a = await newCustomer(tag, 'Asha', gA)
  await order(a, gA, product, 1)
  const oc = await order(a, gA, product, 7)
  await admin.rpc('admin_set_status', { p_order_id: oc, p_status: 'cancelled' })

  await adminLogIn(page)
  await page.getByRole('link', { name: 'By group' }).click()
  await showCancelled(page)
  await search(page, tag)
  const group = page.getByTestId('order-group').first()
  await expect(cancelledRegion(page)).toContainText(`#${oc}`)
  await expect(group).not.toContainText(`#${oc}`)
  await expect(group.getByLabel(`Total for Block ${tag}`)).toHaveText('₹100.00')

  await page.getByRole('link', { name: 'By product' }).click()
  const row = page.getByTestId('product-row').filter({ hasText: `Honey ${tag}` })
  await expect(row.getByLabel(`Total quantity of Honey ${tag}`)).toHaveText('1')
  await row.getByText(`Honey ${tag}`).click()
  await expect(row).toContainText('x 7')
  await expect(row).toContainText('Cancelled')
})

test('cancelled orders stay out of every view until asked for, and a refund still owed is flagged', async ({
  page,
}) => {
  const tag = `H${rand()}`
  const group = await newGroup(`Glen ${tag}`)
  const product = await newProduct(`Jaggery ${tag}`, 50)
  await listInGroup(group, product, 10000)
  const customer = await newCustomer(tag, 'Asha', group)
  const live = await order(customer, group, product, 1)
  const gone = await order(customer, group, product, 4)
  await admin.rpc('admin_set_paid', { p_order_id: gone, p_paid: true })
  await admin.rpc('admin_set_status', { p_order_id: gone, p_status: 'cancelled' })

  await adminLogIn(page)
  await search(page, tag)
  const box = page.getByLabel('Show cancelled orders')
  await expect(box).not.toBeChecked()
  await expect(adminOrder(page, live)).toBeVisible()
  await expect(adminOrder(page, gone)).toHaveCount(0)
  await expect(cancelledRegion(page)).toHaveCount(0)

  // Money is still owed on the hidden order, so the screen says so.
  await page.getByRole('button', { name: '1 cancelled order needs a refund. Show it' }).click()
  await expect(box).toBeChecked()
  await expect(cancelledRegion(page).getByTestId('admin-order')).toHaveCount(1)
  await expect(cancelledRegion(page)).toContainText('Refund due: ₹400.00')
  await expect(page.getByTestId('admin-order').first()).toContainText(`Order #${live}`)
  await box.uncheck()

  for (const view of ['By group', 'By customer']) {
    await page.getByRole('link', { name: view }).click()
    await expect(page.getByTestId('admin-order')).toHaveCount(1)
    await expect(cancelledRegion(page)).toHaveCount(0)
    await box.check()
    await expect(cancelledRegion(page).getByTestId('admin-order')).toContainText(`Order #${gone}`)
    await expectNoOverflow(page)
    await expectAccessible(page)
    await box.uncheck()
  }

  await page.getByRole('link', { name: 'By product' }).click()
  const row = page.getByTestId('product-row')
  await row.getByText(`Jaggery ${tag}`).click()
  await expect(row).not.toContainText('x 4')
  await box.check()
  await expect(row).toContainText('Cancelled orders')
  await expect(row).toContainText('x 4')
  await expect(row.getByLabel(`Total quantity of Jaggery ${tag}`)).toHaveText('1')
})

test('orders can be edited from By group and By customer', async ({ page }) => {
  const tag = `E${rand()}`
  const group = await newGroup(`Dale ${tag}`)
  const name = `Atta ${tag}`
  const product = await newProduct(name, 50)
  await listInGroup(group, product, 10000)
  const customer = await newCustomer(tag, 'Asha', group)
  const o = await order(customer, group, product, 2)

  await adminLogIn(page)
  await page.getByRole('link', { name: 'By group' }).click()
  await search(page, tag)
  const section = page.getByTestId('order-group')
  const card = adminOrder(page, o)
  await setStatus(page, o, 'fulfilled')
  await expect(card.getByLabel(`Status of order ${o}`)).toHaveValue('fulfilled')
  await card.getByText('Edit quantities', { exact: true }).click()
  await card.getByRole('textbox', { name: `Quantity of ${name}` }).fill('3')
  await card.getByRole('button', { name: `Save quantity of ${name}` }).click()
  await expect(section.getByLabel(`Total for Dale ${tag}`)).toHaveText('₹300.00')
  await expectNoOverflow(page)
  await expectAccessible(page)
  await page.screenshot({ path: 'test-results/screens/admin-by-group-edit-390.png', fullPage: true })

  await page.getByRole('link', { name: 'By customer' }).click()
  await card.getByLabel(`Paid, order ${o}`).click()
  await confirmDate(page)
  await expect(card.getByLabel(`Paid, order ${o}`)).toBeChecked()
  await expect(card.getByText('Order dates', { exact: true })).toBeVisible()
})

test('quick filters: a month, unpaid only, and totals for what is shown', async ({ page }) => {
  const tag = `M${rand()}`
  const group = await newGroup(`Vale ${tag}`)
  const product = await newProduct(`Ragi ${tag}`, 50)
  await listInGroup(group, product, 10000)
  const customer = await newCustomer(tag, 'Mini', group)
  const old = await order(customer, group, product, 1)
  const fresh = await order(customer, group, product, 2)
  const paid = await order(customer, group, product, 3)
  await admin.rpc('admin_set_paid', { p_order_id: paid, p_paid: true })

  // Move one order into last month (in India).
  const [y, m] = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).split('-').map(Number)
  const last = new Date(Date.UTC(y, m - 2, 1))
  const lastMonth = `${last.getUTCFullYear()}-${String(last.getUTCMonth() + 1).padStart(2, '0')}`
  const thisMonth = `${y}-${String(m).padStart(2, '0')}`
  const moved = await admin.rpc('admin_set_order_created_at', {
    p_order_id: old,
    p_created_at: `${lastMonth}-15T12:00:00+05:30`,
  })
  expect(moved.error).toBeNull()

  await adminLogIn(page)
  await search(page, tag)
  await expect(page.getByTestId('admin-order')).toHaveCount(3)
  await expect(page.getByTestId('summary-orders')).toHaveText('3')
  await expect(page.getByTestId('summary-revenue')).toHaveText('₹600.00')
  await expect(page.getByTestId('summary-to-collect')).toHaveText('₹300.00')

  // Month by month, newest first; a month opens that month.
  await page.getByText('Month by month', { exact: true }).click()
  const rows = page.getByTestId('month-row')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText('₹500.00')
  await expect(rows.nth(1)).toContainText('₹100.00')

  const month = page.getByRole('combobox', { name: 'Month' })
  await month.selectOption(lastMonth)
  await expect(page.getByTestId('admin-order')).toHaveCount(1)
  await expect(adminOrder(page, old)).toBeVisible()
  await expect(page.getByTestId('summary-revenue')).toHaveText('₹100.00')
  await page.getByRole('button', { name: /^Filters/ }).click()
  await expect(page.getByLabel('From date')).toHaveValue(`${lastMonth}-01`)

  await month.selectOption('')
  await expect(page.getByTestId('admin-order')).toHaveCount(3)
  await page.getByText('Month by month', { exact: true }).click()
  await rows.nth(0).getByRole('button').click()
  await expect(month).toHaveValue(thisMonth)
  await expect(page.getByTestId('admin-order')).toHaveCount(2)

  await page.getByLabel('Unpaid only').check()
  await expect(page.getByTestId('admin-order')).toHaveCount(1)
  await expect(adminOrder(page, fresh)).toBeVisible()
  await expect(filter(page, 'Paid')).toHaveValue('no')
  await page.getByLabel('Unpaid only').uncheck()

  // The same quick filters and totals on By group.
  await page.getByRole('link', { name: 'By group' }).click()
  await expect(month).toHaveValue(thisMonth)
  await expect(page.getByTestId('order-group').getByLabel(`Total for Vale ${tag}`)).toHaveText('₹500.00')
  await page.getByLabel('Unpaid only').check()
  await expect(page.getByTestId('summary-revenue')).toHaveText('₹200.00')
  await expectNoOverflow(page)
  await expectAccessible(page)
  await page.screenshot({ path: 'test-results/screens/admin-quick-filters-390.png', fullPage: true })
})

test('confirm an order so the customer sees it, and delete an order', async ({ page, browser }) => {
  const tag = `C${rand()}`
  const group = await newGroup(`Moor ${tag}`)
  const name = `Dal ${tag}`
  const product = await newProduct(name, 50)
  await listInGroup(group, product, 10000)
  const customer = await newCustomer(tag, 'Cara', group)
  const o = await order(customer, group, product, 2)

  const context = await browser.newContext()
  const mine = await context.newPage()
  await mine.goto('/login')
  await mine.getByLabel('Username or mobile number').fill(customer.phone)
  await mine.getByLabel('Password').fill(PASSWORD)
  await mine.getByRole('button', { name: 'Log in' }).click()
  await expect(mine).toHaveURL('/')
  await mine.goto('/orders')
  await expect(mine.getByTestId('order')).toContainText('Waiting for confirmation')

  await adminLogIn(page)
  await search(page, tag)
  const card = adminOrder(page, o)
  await card.getByRole('button', { name: 'Confirm order' }).click()
  await expect(card).toContainText('Confirmed on')
  await expect(card.getByRole('button', { name: 'Confirm order' })).toHaveCount(0)
  // Confirming locks nothing.
  await expect(card.getByLabel(`Status of order ${o}`)).toHaveValue('pending')
  await card.getByText('Edit quantities', { exact: true }).click()
  await card.getByRole('textbox', { name: `Quantity of ${name}` }).fill('3')
  await card.getByRole('button', { name: `Save quantity of ${name}` }).click()
  await expect(card).toContainText('₹300.00')
  await expectNoOverflow(page)
  await expectAccessible(page)

  await mine.reload()
  await expect(mine.getByTestId('order')).toContainText('Order confirmed')
  await expect(mine.getByRole('button', { name: 'Cancel order' })).toBeVisible()
  await expectAccessible(mine)

  await card.getByRole('button', { name: 'Delete order' }).click()
  await card.getByRole('button', { name: 'Keep order' }).click()
  await expect(card).toBeVisible()
  await card.getByRole('button', { name: 'Delete order' }).click()
  await expect(card).toContainText('cannot be undone')
  await expect(card).toContainText('Stock is not changed')
  await page.screenshot({ path: 'test-results/screens/admin-delete-390.png', fullPage: true })
  await card.getByRole('button', { name: 'Yes, delete order' }).click()
  await expect(card).toHaveCount(0)
  await mine.reload()
  await expect(mine.getByText('You have not placed any orders yet.')).toBeVisible()
  await context.close()
})

test('admin order views pass axe and fit 390px phone with no overflow', async ({ page }) => {
  const tag = `M${rand()}`
  const gA = await newGroup(`Area ${tag}`)
  const gB = await newGroup(`Ridge ${tag}`)
  const product = await newProduct(`Extra Long Product Name For Wrapping ${tag}`, 50)
  await listInGroup(gA, product, 123456)
  await listInGroup(gB, product, 123456)
  const a = await newCustomer(tag, 'Averyveryverylongfirstname Lastnamealsoverylong', gA)
  const b = await newCustomer(tag, 'Bala', gB)
  const oa = await order(a, gA, product, 7)
  await order(b, gB, product, 1)
  await admin.rpc('admin_set_paid', { p_order_id: oa, p_paid: true })
  await admin.rpc('admin_set_status', { p_order_id: oa, p_status: 'cancelled' })

  const shot = (name: string) => page.screenshot({ path: `test-results/screens/${name}-390.png`, fullPage: true })

  await adminLogIn(page)
  await showCancelled(page)
  await search(page, tag)
  await expect(page.getByTestId('admin-order')).toHaveCount(2)
  await page.getByRole('button', { name: /^Filters/ }).click()
  await expectNoOverflow(page)
  await expectAccessible(page)
  await shot('admin-orders')
  await page.getByRole('button', { name: /^Filters/ }).click()

  await page.getByRole('link', { name: 'By group' }).click()
  await expect(page.getByTestId('order-group')).toHaveCount(2)
  await expectNoOverflow(page)
  await expectAccessible(page)
  await shot('admin-by-group')

  await page.getByRole('link', { name: 'By customer' }).click()
  await expect(page.getByTestId('customer-group')).toHaveCount(2)
  await expectNoOverflow(page)
  await expectAccessible(page)
  await shot('admin-by-customer')

  await page.getByRole('link', { name: 'By product' }).click()
  const row = page.getByTestId('product-row')
  await row.getByText(`Extra Long Product Name For Wrapping ${tag}`).click()
  await expect(row).toContainText('x 7')
  await expectNoOverflow(page)
  await expectAccessible(page)
  await shot('admin-by-product')
})

test('edit quantities: refunds follow the money and stock is untouched', async ({ page }) => {
  const tag = `Q${rand()}`
  const group = await newGroup(`Hill ${tag}`)
  const name = `Rice ${tag}`
  const product = await newProduct(name, 50)
  await listInGroup(group, product, 10000)
  const customer = await newCustomer(tag, 'Asha', group)
  const o = await order(customer, group, product, 3)
  await admin.rpc('admin_set_paid', { p_order_id: o, p_paid: true })
  const stockNow = async () => {
    const { data } = await admin.from('products').select('stock').eq('id', product)
    return (data as { stock: number }[])[0].stock
  }

  await adminLogIn(page)
  await showCancelled(page)
  await search(page, tag)
  const card = adminOrder(page, o)
  await expect(card).toContainText(`@u${customer.phone}`)
  await card.getByText('Edit quantities', { exact: true }).click()

  const quantity = card.getByRole('textbox', { name: `Quantity of ${name}` })
  const saveQuantity = card.getByRole('button', { name: `Save quantity of ${name}` })
  await expect(quantity).toHaveValue('3')
  await quantity.fill('-1')
  await saveQuantity.click()
  await expect(card.getByRole('alert')).toHaveText('Enter a quantity of 0 or more, with up to 3 decimals')
  await quantity.fill('0')
  await saveQuantity.click()
  await expect(card).toContainText(`0 x ${name}`)
  await expect(card).toContainText('Refund due: ₹300.00')
  expect(await stockNow()).toBe(47)
  await quantity.fill('1.5')
  await saveQuantity.click()
  await expect(card).toContainText('Refund due: ₹150.00')
  await expect(card).toContainText(`1.5 x ${name}`)
  expect(await stockNow()).toBe(47)

  await card.getByLabel(`Refunded, order ${o}`).click()
  await confirmDate(page)
  await expect(card).toContainText('Refunded so far: ₹150.00')
  await expect(card).not.toContainText('Refund due')

  await expectNoOverflow(page)
  await expectAccessible(page)
  await page.screenshot({ path: 'test-results/screens/admin-order-edit-390.png', fullPage: true })

  await setStatus(page, o, 'cancelled')
  await expect(card).toContainText('Refund due: ₹150.00')
  // The card has moved under Cancelled orders, so its expander starts closed again.
  await card.getByText('Edit quantities', { exact: true }).click()
  await expect(card.getByRole('textbox', { name: `Quantity of ${name}` })).toBeDisabled()
  await expect(card).toContainText('Reopen the order to change quantities.')
  expect(await stockNow()).toBe(48.5)
})

test('order dates: asked for when something happens, then shown and editable', async ({ page }) => {
  const tag = `D${rand()}`
  const group = await newGroup(`Vale ${tag}`)
  const product = await newProduct(`Dal ${tag}`, 50)
  await listInGroup(group, product, 10000)
  const customer = await newCustomer(tag, 'Asha', group)
  const o = await order(customer, group, product, 2)
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

  await adminLogIn(page)
  await showCancelled(page)
  await search(page, tag)
  const card = adminOrder(page, o)
  const field = (label: string) => card.getByLabel(label, { exact: true })
  const dialog = page.getByRole('dialog')
  const status = card.getByLabel(`Status of order ${o}`)
  const paid = card.getByLabel(`Paid, order ${o}`)

  await card.getByText('Order dates', { exact: true }).click()
  await expect(field('Order placed')).toHaveValue(today)
  await expect(card).toContainText('Not fulfilled')
  await expect(card).toContainText('Not paid')

  // Going back changes nothing.
  await status.selectOption('fulfilled')
  await expect(dialog).toContainText(`Mark order #${o} as fulfilled`)
  await expect(dialog.getByLabel('Date', { exact: true })).toHaveValue(today)
  await expectNoOverflow(page)
  await expectAccessible(page)
  await page.screenshot({ path: 'test-results/screens/admin-date-popup-390.png' })
  await dialog.getByRole('button', { name: 'Go back' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(status).toHaveValue('pending')
  await paid.click()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(paid).not.toBeChecked()

  await setStatus(page, o, 'fulfilled', '2026-01-15')
  await expect(card).toContainText('Fulfilled on 15 Jan 2026')
  await paid.click()
  await expect(dialog).toContainText(`Mark order #${o} as paid`)
  await confirmDate(page)
  await expect(paid).toBeChecked()
  await expect(field('Paid on')).toHaveValue(today)
  await expect(field('Fulfilled on')).toHaveValue('2026-01-15')

  await field('Order placed').fill('2026-01-10')
  await field('Paid on').fill('2026-01-20')
  await card.getByRole('button', { name: 'Save dates' }).click()
  await expect(card.getByTestId('order-date')).toContainText('10 Jan 2026')

  await page.reload()
  await showCancelled(page)
  await search(page, tag)
  await card.getByText('Order dates', { exact: true }).click()
  await expect(field('Order placed')).toHaveValue('2026-01-10')
  await expect(field('Fulfilled on')).toHaveValue('2026-01-15')
  await expect(field('Paid on')).toHaveValue('2026-01-20')

  await setStatus(page, o, 'cancelled', '2026-01-25')
  // The card moves to the cancelled section and comes back with its expanders closed.
  await expect(cancelledRegion(page)).toContainText(`Order #${o}`)
  await card.getByText('Order dates', { exact: true }).click()
  await card.getByLabel(`Refunded, order ${o}`).click()
  await confirmDate(page, '2026-01-26')
  await expect(field('Cancelled on')).toHaveValue('2026-01-25')
  await expect(field('Refunded on')).toHaveValue('2026-01-26')
  await expect(field('Fulfilled on')).toHaveValue('2026-01-15')
  await field('Cancelled on').fill('2026-01-24')
  await card.getByRole('button', { name: 'Save dates' }).click()
  // The status line gives the day only: a back-dated action has no real time.
  await expect(card.getByTestId('status-date')).toHaveText('Cancelled on 24 Jan 2026')
  await expectNoOverflow(page)
  await expectAccessible(page)
  await page.screenshot({ path: 'test-results/screens/admin-order-dates-390.png', fullPage: true })

  // Reopening has no date of its own, so nothing is asked.
  await status.selectOption('pending')
  await expect(status).toHaveValue('pending')
  await expect(dialog).toHaveCount(0)
  await card.getByText('Order dates', { exact: true }).click()
  await expect(card).toContainText('Not cancelled')
})

test('excel export: Download filtered and Download all produce valid .xlsx files and handle fetch errors', async ({ page }) => {
  const tag = `X${rand()}`
  const gA = await newGroup(`North ${tag}`)
  const product = await newProduct(`Spinach ${tag}`, 50)
  await listInGroup(gA, product, 6500)
  const a = await newCustomer(tag, 'Kiran', gA)
  await order(a, gA, product, 2)

  await adminLogIn(page)
  await search(page, tag)
  await expect(page.getByTestId('admin-order')).toHaveCount(1)
  await expectNoOverflow(page)
  await expectAccessible(page)

  const filteredPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download filtered (.xlsx)' }).click()
  const filteredDownload = await filteredPromise
  expect(filteredDownload.suggestedFilename()).toMatch(/^zypher-orders-filtered-\d{4}-\d{2}-\d{2}\.xlsx$/)
  const filteredBytes = fs.readFileSync(await filteredDownload.path())
  expect(filteredBytes.subarray(0, 2).toString('utf8')).toBe('PK')
  expect(filteredBytes.toString('latin1')).toContain('xl/worksheets/sheet3.xml')

  const allPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download all (.xlsx)' }).click()
  const allDownload = await allPromise
  expect(allDownload.suggestedFilename()).toMatch(/^zypher-orders-all-\d{4}-\d{2}-\d{2}\.xlsx$/)
  const allBytes = fs.readFileSync(await allDownload.path())
  expect(allBytes.subarray(0, 2).toString('utf8')).toBe('PK')
  expect(allBytes.toString('latin1')).toContain('xl/worksheets/sheet3.xml')
  expect(allBytes.length).toBeGreaterThanOrEqual(filteredBytes.length)

  await page.route(/\/rest\/v1\/rpc\/admin_orders/, (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"boom"}' }),
  )
  await page.getByRole('button', { name: 'Download all (.xlsx)' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
})

const openNewOrder = async (page: Page) => {
  await page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: 'New order' }).click()
  await expect(page).toHaveURL('/admin/new-order')
}
const picker = (page: Page, label: 'Customer' | 'Group') => page.getByRole('combobox', { name: label, exact: true })
const quantityOf = (page: Page, product: string) => page.getByLabel(`Quantity of ${product}`)

test('admin places an order for a customer: their groups, that group\'s products and prices', async ({ page }) => {
  const tag = `T${rand()}`
  const gA = await newGroup(`East ${tag}`)
  const gB = await newGroup(`West ${tag}`)
  await newGroup(`Elsewhere ${tag}`)
  const lime = await newProduct(`Lime ${tag}`, 10)
  const mango = await newProduct(`Mango ${tag}`, 10)
  await listInGroup(gA, lime, 5000)
  await listInGroup(gB, mango, 6000)
  const meera = await newCustomer(tag, 'Meera', gA)
  const add = await admin.rpc('admin_add_member', { p_group_id: gB, p_user_id: meera.id })
  if (add.error) throw add.error

  await adminLogIn(page)
  await openNewOrder(page)
  await picker(page, 'Customer').selectOption(meera.id)

  await expect(picker(page, 'Group').locator('option')).toHaveText([`East ${tag}`, `West ${tag}`])
  await expect(quantityOf(page, `Lime ${tag}`)).toBeVisible()
  await expect(quantityOf(page, `Mango ${tag}`)).toHaveCount(0)

  await picker(page, 'Group').selectOption(String(gB))
  await expect(quantityOf(page, `Mango ${tag}`)).toBeVisible()
  await expect(quantityOf(page, `Lime ${tag}`)).toHaveCount(0)

  await picker(page, 'Group').selectOption(String(gA))
  const place = page.getByRole('button', { name: 'Place order' })
  await expect(place).toBeDisabled()
  await quantityOf(page, `Lime ${tag}`).fill('2')
  await page.getByRole('button', { name: `Increase Lime ${tag}` }).click()
  await expect(quantityOf(page, `Lime ${tag}`)).toHaveValue('3')
  await expect(page.getByTestId('new-order-total')).toHaveText('₹150.00')
  await expectNoOverflow(page)
  await expectAccessible(page)
  await place.click()

  const done = page.getByRole('status')
  await expect(done).toContainText(`placed for ${meera.fullName}`)
  const id = Number((await done.textContent())!.match(/#(\d+)/)![1])
  // Nothing is left filled in, so the same order cannot be placed twice by mistake.
  await expect(picker(page, 'Customer')).toHaveValue('')
  await expect(place).toHaveCount(0)

  const mine = await meera.client.rpc('my_orders')
  expect(mine.data).toMatchObject([{ id, total_paise: 15000, status: 'pending', group_name: `East ${tag}` }])
  expect((mine.data as { confirmed_at: string | null }[])[0].confirmed_at).toBeNull()
  const { data } = await admin.from('products').select('stock').eq('id', lime)
  expect(Number((data as { stock: number }[])[0].stock)).toBe(7)

  await done.getByRole('link', { name: 'View orders' }).click()
  await search(page, tag)
  // Like any new order, it waits for the admin to confirm it.
  await expect(adminOrder(page, id).getByRole('button', { name: 'Confirm order' })).toBeVisible()
})

test('new order: stops quantities that cannot be ordered, and customers with no group', async ({ page }) => {
  const tag = `T${rand()}`
  const group = await newGroup(`East ${tag}`)
  const lime = await newProduct(`Lime ${tag}`, 4)
  await listInGroup(group, lime, 5000)
  const meera = await newCustomer(tag, 'Meera', group)
  const arjun = await newCustomer(tag, 'Arjun', group)
  const removed = await admin.rpc('admin_remove_member', { p_group_id: group, p_user_id: arjun.id })
  if (removed.error) throw removed.error

  await adminLogIn(page)
  await openNewOrder(page)

  await picker(page, 'Customer').selectOption(arjun.id)
  await expect(page.getByText('This customer is not in a group yet.')).toBeVisible()
  await expect(picker(page, 'Group')).toHaveCount(0)

  await picker(page, 'Customer').selectOption(meera.id)
  const place = page.getByRole('button', { name: 'Place order' })
  await quantityOf(page, `Lime ${tag}`).fill('5')
  await expect(page.getByText('Only 4 left of this item')).toBeVisible()
  await expect(place).toBeDisabled()
  await quantityOf(page, `Lime ${tag}`).fill('1.5')
  await expect(page.getByText('Enter a multiple of 1')).toBeVisible()
  await expect(place).toBeDisabled()

  // Someone else buys the stock while the admin is typing.
  await quantityOf(page, `Lime ${tag}`).fill('3')
  await order(meera, group, lime, 2)
  await place.click()
  await expect(page.getByRole('alert')).toContainText('Only 2 left of this item')
  await expect(page.getByText('2 available')).toBeVisible()
})

test('filter orders by confirmed or not, and confirm or cancel from the filtered list', async ({ page }) => {
  const tag = `F${rand()}`
  const group = await newGroup(`Fen ${tag}`)
  const product = await newProduct(`Rice ${tag}`, 50)
  await listInGroup(group, product, 10000)
  const customer = await newCustomer(tag, 'Faye', group)
  const waiting = await order(customer, group, product, 1)
  const confirmed = await order(customer, group, product, 1)
  const sent = await order(customer, group, product, 1)
  const early = await order(customer, group, product, 1)
  const hold = await admin.rpc('admin_confirm_order', { p_order_id: confirmed })
  if (hold.error) throw hold.error
  const done = await admin.rpc('admin_set_status', { p_order_id: sent, p_status: 'fulfilled' })
  if (done.error) throw done.error

  await adminLogIn(page)
  await search(page, tag)
  const confirmation = page.getByLabel('Confirmation')
  for (const id of [waiting, confirmed, sent, early]) await expect(adminOrder(page, id)).toBeVisible()

  // Not confirmed: only orders still waiting; an old fulfilled one does not need confirming.
  await confirmation.selectOption({ label: 'Not confirmed' })
  await expect(adminOrder(page, waiting)).toBeVisible()
  await expect(adminOrder(page, early)).toBeVisible()
  await expect(adminOrder(page, confirmed)).toHaveCount(0)
  await expect(adminOrder(page, sent)).toHaveCount(0)

  // Confirming one takes it out of this list.
  await adminOrder(page, waiting).getByRole('button', { name: 'Confirm order' }).click()
  await expect(adminOrder(page, waiting)).toHaveCount(0)
  await expect(adminOrder(page, early)).toBeVisible()

  // So does cancelling one: cancelled orders are not "waiting".
  await setStatus(page, early, 'cancelled')
  await expect(adminOrder(page, early)).toHaveCount(0)

  await confirmation.selectOption({ label: 'Confirmed' })
  await expect(adminOrder(page, waiting)).toBeVisible()
  await expect(adminOrder(page, confirmed)).toBeVisible()
  await expect(adminOrder(page, sent)).toHaveCount(0)
  await expectNoOverflow(page)
  await expectAccessible(page)

  await confirmation.selectOption({ label: 'All' })
  await expect(adminOrder(page, sent)).toBeVisible()
})
