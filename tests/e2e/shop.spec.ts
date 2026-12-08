import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { expect, test, type Page } from '@playwright/test'

const URL = 'http://127.0.0.1:54321'
const ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
const PASSWORD = 'test-pass-1'
const PICKLE = 1 // Mango Pickle, 18000 paise
const CHUTNEY = 2 // Coconut Chutney, 9050 paise

async function clientFor(username: string, password = PASSWORD): Promise<SupabaseClient> {
  const client = createClient(URL, ANON_KEY, { auth: { persistSession: false } })
  const { error } = await client.auth.signInWithPassword({ email: `${username}@residents.invalid`, password })
  if (error) throw error
  return client
}

async function setStock(admin: SupabaseClient, id: number, stock: number) {
  const { error } = await admin.from('products').update({ stock }).eq('id', id)
  if (error) throw error
}

/** A brand new resident, so each test sees only its own orders and cart. */
async function newResident(): Promise<{ username: string; client: SupabaseClient }> {
  const username = `shop_${Math.random().toString(36).slice(2, 10)}`
  const client = createClient(URL, ANON_KEY, { auth: { persistSession: false } })
  const { error } = await client.auth.signUp({
    email: `${username}@residents.invalid`,
    password: PASSWORD,
    options: { data: { username, full_name: 'Shop Tester', apartment: '9Z' } },
  })
  if (error) throw error
  return { username, client }
}

async function logIn(page: Page, username: string) {
  await page.goto('/login')
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page).toHaveURL('/')
}

const card = (page: Page, name: string) => page.getByRole('listitem').filter({ hasText: name })

let admin: SupabaseClient

test.beforeAll(async () => {
  admin = await clientFor('admin')
})

test.beforeEach(async () => {
  await setStock(admin, PICKLE, 20)
  await setStock(admin, CHUTNEY, 1)
})

test.afterEach(async () => {
  await setStock(admin, PICKLE, 20)
  await setStock(admin, CHUTNEY, 1)
  await admin.from('products').update({ photo_path: null }).eq('id', PICKLE)
})

test('catalogue shows price and photo, marks out of stock, hides hidden products', async ({ page }) => {
  await admin.from('products').update({ photo_path: 'seed/pickle.jpg' }).eq('id', PICKLE)
  await setStock(admin, CHUTNEY, 0)
  const { username } = await newResident()
  await logIn(page, username)

  const pickle = card(page, 'Mango Pickle')
  await expect(pickle).toContainText('₹180.00')
  await expect(pickle.getByRole('img')).toHaveAttribute('src', /product-photos\/seed\/pickle\.jpg/)
  await expect(pickle.getByRole('button', { name: 'Add to cart' })).toBeVisible()

  const chutney = card(page, 'Coconut Chutney')
  await expect(chutney).toContainText('₹90.50')
  await expect(chutney).toContainText('Out of stock')
  await expect(chutney.getByRole('button')).toHaveCount(0)

  await expect(page.getByText('Banana Chips')).toHaveCount(0)
})

test('add two products, change quantity, place order, see it pending', async ({ page }) => {
  const { username } = await newResident()
  await logIn(page, username)

  await card(page, 'Mango Pickle').getByRole('button', { name: 'Add to cart' }).click()
  await card(page, 'Coconut Chutney').getByRole('button', { name: 'Add to cart' }).click()
  await page.getByRole('link', { name: /Cart/ }).click()
  await expect(page).toHaveURL('/cart')

  await page.getByRole('button', { name: 'Increase Mango Pickle' }).click()
  await page.getByRole('button', { name: 'Increase Mango Pickle' }).click()
  await expect(page.getByLabel('Quantity of Mango Pickle')).toHaveValue('3')
  // The chutney has 1 in stock, so it cannot go higher.
  await expect(page.getByRole('button', { name: 'Increase Coconut Chutney' })).toBeDisabled()
  await expect(page.getByTestId('cart-total')).toHaveText('₹630.50')

  await page.getByRole('button', { name: 'Place order' }).click()
  await expect(page).toHaveURL('/orders')
  const order = page.getByTestId('order').filter({ hasText: '₹630.50' })
  await expect(order).toContainText('Pending')
  await expect(order).toContainText('3 x Mango Pickle')
  await expect(order.getByRole('button', { name: 'Cancel order' })).toBeVisible()

  await page.getByRole('link', { name: /Cart/ }).click()
  await expect(page.getByText('Your cart is empty')).toBeVisible()
})

test('cart is kept across reloads and is private to each resident', async ({ page }) => {
  const a = await newResident()
  const b = await newResident()
  await logIn(page, a.username)
  await card(page, 'Mango Pickle').getByRole('button', { name: 'Add to cart' }).click()
  await page.reload()
  await expect(page.getByRole('link', { name: 'Cart (1)' })).toBeVisible()

  await page.getByRole('button', { name: 'Log out' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await page.getByLabel('Username').fill(b.username)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page).toHaveURL('/')
  await expect(page.getByRole('link', { name: 'Cart' })).toBeVisible()
  await expect(page.getByRole('link', { name: /Cart \(/ })).toHaveCount(0)
})

test('cancel asks for confirmation, then marks the order cancelled', async ({ page }) => {
  const { username } = await newResident()
  await logIn(page, username)
  await card(page, 'Mango Pickle').getByRole('button', { name: 'Add to cart' }).click()
  await page.getByRole('link', { name: /Cart/ }).click()
  await page.getByRole('button', { name: 'Place order' }).click()
  await expect(page).toHaveURL('/orders')

  const order = page.getByTestId('order').filter({ hasText: '₹180.00' })
  await order.getByRole('button', { name: 'Cancel order' }).click()
  // Backing out leaves the order alone.
  await order.getByRole('button', { name: 'Keep order' }).click()
  await expect(order).toContainText('Pending')

  await order.getByRole('button', { name: 'Cancel order' }).click()
  await order.getByRole('button', { name: 'Yes, cancel order' }).click()
  await expect(order).toContainText('Cancelled')
  await expect(order.getByRole('button')).toHaveCount(0)
})

test('ordering more than the stock shows the limit and keeps the cart', async ({ page }) => {
  await setStock(admin, PICKLE, 5)
  const { username } = await newResident()
  await logIn(page, username)
  await card(page, 'Mango Pickle').getByRole('button', { name: 'Add to cart' }).click()
  await page.getByRole('link', { name: /Cart/ }).click()
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Increase Mango Pickle' }).click()
  await expect(page.getByLabel('Quantity of Mango Pickle')).toHaveValue('4')

  await setStock(admin, PICKLE, 2) // someone else bought some meanwhile
  await page.getByRole('button', { name: 'Place order' }).click()
  await expect(page.getByRole('alert')).toHaveText('Only 2 left of this item')
  await expect(page).toHaveURL('/cart')
  await expect(page.getByLabel('Quantity of Mango Pickle')).toHaveValue('4')
})

async function placeOrderViaApi(
  client: SupabaseClient,
  productId: number,
  quantity: number,
): Promise<number> {
  const { data, error } = await client.rpc('place_order', { p_items: [{ product_id: productId, quantity }] })
  if (error) throw error
  return Number(data)
}

test('a paid order cannot be cancelled and says to contact us', async ({ page }) => {
  const { username, client } = await newResident()
  const orderId = await placeOrderViaApi(client, PICKLE, 1)
  const { error } = await admin.rpc('admin_set_paid', { p_order_id: orderId, p_paid: true })
  expect(error).toBeNull()

  await logIn(page, username)
  await page.getByRole('link', { name: /My orders/ }).click()
  const order = page.getByTestId('order').filter({ hasText: '₹180.00' })
  await expect(order).toContainText('Pending')
  await expect(order.getByText('Contact us to cancel this order', { exact: true })).toBeVisible()
  await expect(order.getByRole('button')).toHaveCount(0)
})

test('cancelling an order that was paid meanwhile shows the message and refreshes the list', async ({
  page,
}) => {
  const { username, client } = await newResident()
  const orderId = await placeOrderViaApi(client, PICKLE, 1)

  await logIn(page, username)
  await page.getByRole('link', { name: /My orders/ }).click()
  const order = page.getByTestId('order').filter({ hasText: '₹180.00' })
  await expect(order.getByRole('button', { name: 'Cancel order' })).toBeVisible()

  const { error } = await admin.rpc('admin_set_paid', { p_order_id: orderId, p_paid: true })
  expect(error).toBeNull()

  await order.getByRole('button', { name: 'Cancel order' }).click()
  await order.getByRole('button', { name: 'Yes, cancel order' }).click()
  await expect(page.getByRole('alert')).toContainText('can no longer be cancelled')
  await expect(order.getByText('Contact us to cancel this order', { exact: true })).toBeVisible()
  await expect(order.getByRole('button')).toHaveCount(0)
  await expect(order).toContainText('Pending')
})
