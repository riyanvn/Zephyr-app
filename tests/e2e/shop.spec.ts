import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { expect, test, type Page } from '@playwright/test'
import { expectAccessible, expectNoOverflow } from './a11y'

const URL = 'http://127.0.0.1:54321'
const ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
const PASSWORD = 'test-pass-1'

const NORTH = 1
const SOUTH = 2
const MANGO = 1 // North ₹120, South ₹130, stock 20
const LIME = 2 // North ₹80, not in South, stock 1

async function clientFor(phone: string, password = PASSWORD): Promise<SupabaseClient> {
  const client = createClient(URL, ANON_KEY, { auth: { persistSession: false } })
  const { error } = await client.auth.signInWithPassword({ email: `${phone}@residents.invalid`, password })
  if (error) throw error
  return client
}

async function setStock(admin: SupabaseClient, id: number, stock: number) {
  const { error } = await admin.from('products').update({ stock }).eq('id', id)
  if (error) throw error
}

async function newCustomerInGroup(admin: SupabaseClient, groupId: number): Promise<{ phone: string; client: SupabaseClient }> {
  const head = 6 + Math.floor(Math.random() * 4)
  const tail = String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, '0')
  const phone = `${head}${tail}`
  const client = createClient(URL, ANON_KEY, { auth: { persistSession: false } })
  const { data, error } = await client.auth.signUp({
    email: `${phone}@residents.invalid`,
    password: PASSWORD,
    options: { data: { username: `u${phone}`, phone, full_name: `Shopper ${phone.slice(-4)}` } },
  })
  if (error) throw error
  const add = await admin.rpc('admin_add_member', { p_group_id: groupId, p_user_id: data.user!.id })
  if (add.error) throw add.error
  return { phone, client }
}

async function logIn(page: Page, phone: string) {
  await page.goto('/login')
  await page.getByLabel('Username or mobile number').fill(phone)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page).toHaveURL('/')
}

const card = (page: Page, name: string) => page.getByRole('listitem').filter({ hasText: name })

let admin: SupabaseClient

test.beforeAll(async () => {
  admin = await clientFor('9000000001')
})

test.beforeEach(async () => {
  await setStock(admin, MANGO, 20)
  await setStock(admin, LIME, 1)
})

test.afterEach(async () => {
  await setStock(admin, MANGO, 20)
  await setStock(admin, LIME, 1)
  await admin.from('products').update({ photo_path: null }).eq('id', MANGO)
})

test('meera sees group switcher and different prices per group; arjun sees no switcher and only his group', async ({
  page,
}) => {
  await admin.from('products').update({ photo_path: 'seed/mango.jpg' }).eq('id', MANGO)

  // Meera belongs to North and South.
  await logIn(page, '9000000002')
  const switcher = page.getByLabel('Delivery group')
  await expect(switcher).toBeVisible()
  await expect(switcher).toHaveValue(String(NORTH))

  const mangoNorth = card(page, 'Mango pickle')
  await expect(mangoNorth).toContainText('₹120.00')
  await expect(mangoNorth.locator('img')).toHaveAttribute('src', /product-photos\/seed\/mango\.jpg/)
  await expect(card(page, 'Lime pickle')).toContainText('₹80.00')
  // Total available stock is shown before anything is added to the cart.
  await expect(mangoNorth.getByText('20 available', { exact: true })).toBeVisible()
  await expect(card(page, 'Lime pickle').getByText('1 available', { exact: true })).toBeVisible()
  await expect(page.getByText('Archived jam')).toHaveCount(0)

  await expectAccessible(page)
  await expectNoOverflow(page)

  // Switch to South -> Mango is ₹130 and Lime is absent.
  await switcher.selectOption(String(SOUTH))
  await expect(card(page, 'Mango pickle')).toContainText('₹130.00')
  await expect(card(page, 'Lime pickle')).toHaveCount(0)

  // Remembered across reload.
  await page.reload()
  await expect(page.getByLabel('Delivery group')).toHaveValue(String(SOUTH))
  await expect(card(page, 'Mango pickle')).toContainText('₹130.00')

  await page.getByRole('button', { name: 'Log out' }).click()
  await expect(page).toHaveURL(/\/login$/)

  // Arjun belongs only to South -> no switcher, only Mango ₹130.
  await logIn(page, '9000000003')
  await expect(page.getByLabel('Delivery group')).toHaveCount(0)
  await expect(card(page, 'Mango pickle')).toContainText('₹130.00')
  await expect(card(page, 'Lime pickle')).toHaveCount(0)
})

test('switching group with items in cart asks for confirmation', async ({ page }) => {
  await logIn(page, '9000000002')
  const switcher = page.getByLabel('Delivery group')
  await switcher.selectOption(String(NORTH))
  await card(page, 'Mango pickle').getByRole('button', { name: 'Add to cart' }).click()
  await expect(page.getByRole('link', { name: 'Cart (1)' })).toBeVisible()

  await switcher.selectOption(String(SOUTH))
  await expect(page.getByText("Switch group? Your cart will be emptied.")).toBeVisible()

  // Cancelling keeps North and the cart item.
  await page.getByRole('button', { name: 'Keep current group' }).click()
  await expect(switcher).toHaveValue(String(NORTH))
  await expect(page.getByRole('link', { name: 'Cart (1)' })).toBeVisible()

  // Confirming empties the cart and switches to South.
  await switcher.selectOption(String(SOUTH))
  await page.getByRole('button', { name: 'Switch group' }).click()
  await expect(switcher).toHaveValue(String(SOUTH))
  await expect(page.getByRole('link', { name: 'Cart' })).toBeVisible()
  await expect(page.getByRole('link', { name: /Cart \(/ })).toHaveCount(0)
})

test('ordering in South charges ₹130, shows group name in My orders, and allows cancelling pending and paid orders', async ({
  page,
}) => {
  await logIn(page, '9000000002')
  await page.getByLabel('Delivery group').selectOption(String(SOUTH))
  await card(page, 'Mango pickle').getByRole('button', { name: 'Add to cart' }).click()
  await page.getByRole('link', { name: /Cart/ }).click()
  await expect(page).toHaveURL('/cart')
  await expect(page.getByTestId('cart-total')).toHaveText('₹130.00')
  await expectAccessible(page)
  await expectNoOverflow(page)

  await page.getByRole('button', { name: 'Place order' }).click()
  await expect(page).toHaveURL('/orders')
  await expectAccessible(page)
  await expectNoOverflow(page)

  const order = page.getByTestId('order').first()
  await expect(order).toContainText('South')
  await expect(order).toContainText('Pending')
  await expect(order).toContainText('₹130.00')
  await expect(order).toContainText('1 x Mango pickle')

  // Mark it paid as admin; customer can still cancel with exact confirmation copy.
  const latest = await admin.rpc('admin_orders')
  const orderId = Number((latest.data as { id: number }[])[0].id)
  const paid = await admin.rpc('admin_set_paid', { p_order_id: orderId, p_paid: true })
  expect(paid.error).toBeNull()

  await page.reload()
  const paidOrder = page.getByTestId('order').first()
  await paidOrder.getByRole('button', { name: 'Cancel order' }).click()
  await expect(
    paidOrder.getByText("Cancel this order? If you've already paid, we'll arrange your refund."),
  ).toBeVisible()
  await paidOrder.getByRole('button', { name: 'Keep order' }).click()
  await expect(paidOrder).toContainText('Pending')

  await paidOrder.getByRole('button', { name: 'Cancel order' }).click()
  await paidOrder.getByRole('button', { name: 'Yes, cancel order' }).click()

  // A cancelled order leaves the list until it is asked for, then sits on its own.
  const box = page.getByLabel('Show cancelled orders')
  await expect(box).not.toBeChecked()
  await expect(page.getByTestId('order').filter({ hasText: 'Cancelled' })).toHaveCount(0)
  await box.check()
  const cancelled = page.getByRole('region', { name: 'Cancelled orders' }).getByTestId('order').first()
  await expect(cancelled).toContainText('Cancelled')
  await expect(cancelled).toContainText('1 x Mango pickle')
  await expect(cancelled.getByRole('button')).toHaveCount(0)
  await expectAccessible(page)
  await expectNoOverflow(page)
})

test('fulfilled order shows Fulfilled label in My orders', async ({ page }) => {
  const { phone, client } = await newCustomerInGroup(admin, SOUTH)
  const placed = await client.rpc('place_order', {
    p_group_id: SOUTH,
    p_items: [{ product_id: MANGO, quantity: 1 }],
  })
  expect(placed.error).toBeNull()
  const ful = await admin.rpc('admin_set_status', { p_order_id: placed.data, p_status: 'fulfilled' })
  expect(ful.error).toBeNull()

  await logIn(page, phone)
  await page.getByRole('link', { name: /My orders/ }).click()
  const order = page.getByTestId('order').first()
  await expect(order).toContainText('South')
  await expect(order).toContainText('Fulfilled')
  await expect(order.getByRole('button')).toHaveCount(0)
})

test('shared stock: ordering the last Lime pickle in North makes it Out of stock, and shortfall keeps cart', async ({
  page,
}) => {
  const { phone } = await newCustomerInGroup(admin, NORTH)
  await logIn(page, phone)
  await card(page, 'Lime pickle').getByRole('button', { name: 'Add to cart' }).click()
  await page.getByRole('link', { name: /Cart/ }).click()
  await page.getByRole('button', { name: 'Place order' }).click()
  await expect(page).toHaveURL('/orders')

  await page.getByRole('link', { name: 'Products' }).click()
  await expect(page).toHaveURL('/')
  await expect(page.getByRole('heading', { name: 'Products' })).toBeVisible()
  const lime = card(page, 'Lime pickle')
  await expect(lime).toContainText('Out of stock')
  await expect(lime).not.toContainText('available')
  await expect(lime.getByRole('button')).toHaveCount(0)

  // Shortfall during checkout keeps the cart and shows available stock.
  await setStock(admin, MANGO, 5)
  await card(page, 'Mango pickle').getByRole('button', { name: 'Add to cart' }).click()
  await page.getByRole('link', { name: /Cart/ }).click()
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Increase Mango pickle' }).click()
  await expect(page.getByLabel('Quantity of Mango pickle')).toHaveValue('4')

  await setStock(admin, MANGO, 2)
  await page.getByRole('button', { name: 'Place order' }).click()
  await expect(page.getByRole('alert')).toHaveText('Only 2 left of this item')
  await expect(page).toHaveURL('/cart')
  await expect(page.getByLabel('Quantity of Mango pickle')).toHaveValue('4')
})

test('cart is kept across reloads and private to each customer', async ({ page }) => {
  const a = await newCustomerInGroup(admin, NORTH)
  const b = await newCustomerInGroup(admin, SOUTH)

  await logIn(page, a.phone)
  await card(page, 'Mango pickle').getByRole('button', { name: 'Add to cart' }).click()
  await page.reload()
  await expect(page.getByRole('link', { name: 'Cart (1)' })).toBeVisible()

  await page.getByRole('button', { name: 'Log out' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await logIn(page, b.phone)
  await expect(page.getByRole('link', { name: 'Cart' })).toBeVisible()
  await expect(page.getByRole('link', { name: /Cart \(/ })).toHaveCount(0)
})

test('a kg product is ordered in 0.25 steps, within stock, with the unit shown', async ({ page }) => {
  const name = `Tomatoes ${Math.random().toString(36).slice(2, 8)}`
  const created = await admin
    .from('products')
    .insert({ name, stock: 1.1, unit: 'kg', increment: 0.25 })
    .select()
  expect(created.error).toBeNull()
  const id = Number((created.data as { id: number }[])[0].id)
  await admin.from('group_products').insert({ group_id: NORTH, product_id: id, price_paise: 12000 })
  const { phone } = await newCustomerInGroup(admin, NORTH)

  try {
    await logIn(page, phone)
    const item = card(page, name)
    await expect(item).toContainText('₹120.00 / kg')
    await expect(item.getByText('1.1 kg available', { exact: true })).toBeVisible()
    await item.getByRole('button', { name: 'Add to cart' }).click()
    await expect(item).toContainText('0.25 kg in your cart')
    await expectNoOverflow(page)
    await expectAccessible(page)

    await page.getByRole('link', { name: /Cart/ }).click()
    const quantity = page.getByLabel(`Quantity of ${name}`)
    await expect(quantity).toHaveValue('0.25')
    await page.getByRole('button', { name: `Increase ${name}` }).click()
    await expect(quantity).toHaveValue('0.5')
    await expect(page.getByTestId('cart-total')).toHaveText('₹60.00')

    await quantity.fill('0.3')
    await quantity.press('Enter')
    await expect(page.getByRole('alert')).toHaveText('Enter a multiple of 0.25 kg')
    await expect(quantity).toHaveValue('0.5')

    // More than is left: the largest step that fits (1.1 kg of stock -> 1 kg).
    await quantity.fill('9')
    await quantity.press('Enter')
    await expect(quantity).toHaveValue('1')
    await expect(page.getByRole('button', { name: `Increase ${name}` })).toBeDisabled()
    await expectNoOverflow(page)
    await expectAccessible(page)

    await page.getByRole('button', { name: 'Place order' }).click()
    await expect(page).toHaveURL('/orders')
    await expect(page.getByTestId('order').first()).toContainText(`1 kg x ${name}`)

    // 0.1 kg left is less than one step.
    await page.getByRole('link', { name: 'Products' }).click()
    await expect(page.getByRole('heading', { name: 'Products' })).toBeVisible()
    await expect(card(page, name)).toContainText('Out of stock')
  } finally {
    await admin.from('products').update({ active: false }).eq('id', id)
  }
})
