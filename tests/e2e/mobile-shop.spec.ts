import { createClient } from '@supabase/supabase-js'
import { expect, test } from '@playwright/test'
import { expectAccessible, expectNoOverflow } from './a11y'

const URL = 'http://127.0.0.1:54321'
const ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
const PASSWORD = 'test-pass-1'

test.use({ viewport: { width: 390, height: 844 } })

async function createResidentInNorth() {
  const admin = createClient(URL, ANON_KEY, { auth: { persistSession: false } })
  const signAdmin = await admin.auth.signInWithPassword({ email: '9000000001@residents.invalid', password: PASSWORD })
  if (signAdmin.error) throw signAdmin.error

  const head = 6 + Math.floor(Math.random() * 4)
  const tail = String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, '0')
  const phone = `${head}${tail}`
  const client = createClient(URL, ANON_KEY, { auth: { persistSession: false } })
  const { data, error } = await client.auth.signUp({
    email: `${phone}@residents.invalid`,
    password: PASSWORD,
    options: { data: { username: `u${phone}`, phone, full_name: 'Mobile Tester With A Long Name', address: '12-C Lake View' } },
  })
  if (error) throw error
  const add = await admin.rpc('admin_add_member', { p_group_id: 1, p_user_id: data.user!.id })
  if (add.error) throw add.error
  return { phone, client }
}

test('products, cart and orders fit a 390px phone, pass axe, and show a keyboard focus ring', async ({ page }) => {
  const { phone, client } = await createResidentInNorth()
  const placed = await client.rpc('place_order', {
    p_group_id: 1,
    p_items: [{ product_id: 1, quantity: 2 }],
  })
  expect(placed.error).toBeNull()

  await page.goto('/login')
  await page.getByLabel('Username or mobile number').fill(phone)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page).toHaveURL('/')

  const shot = (name: string) =>
    page.screenshot({ path: `test-results/screens/${name}-390.png`, fullPage: true })

  await page.getByRole('button', { name: 'Add to cart' }).first().click()
  await expect(page.getByText('in your cart').first()).toBeVisible()
  await expectNoOverflow(page)
  await expectAccessible(page)
  await shot('products')

  await page.keyboard.press('Tab')
  const outline = (await page.evaluate(`(() => {
    const el = document.activeElement
    if (!el || el === document.body) return null
    const cs = getComputedStyle(el)
    return { style: cs.outlineStyle, width: Number.parseFloat(cs.outlineWidth) }
  })()`)) as { style: string; width: number } | null
  expect(outline).not.toBeNull()
  expect(outline?.style).not.toBe('none')
  expect(outline?.width).toBeGreaterThan(1)

  await page.getByRole('link', { name: /Cart/ }).click()
  await expect(page).toHaveURL('/cart')
  await expect(page.getByTestId('cart-total')).toBeVisible()
  await expectNoOverflow(page)
  await expectAccessible(page)
  await shot('cart')

  await page.getByRole('link', { name: /My orders/ }).click()
  await expect(page.getByTestId('order').first()).toBeVisible()
  await expectNoOverflow(page)
  await expectAccessible(page)
  await shot('orders')
})

test('quantity field can be cleared while typing; empty or 0 changes nothing', async ({ page }) => {
  const { phone } = await createResidentInNorth()
  await page.goto('/login')
  await page.getByLabel('Username or mobile number').fill(phone)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Log in' }).click()
  await page
    .getByRole('listitem')
    .filter({ hasText: 'Mango pickle' })
    .getByRole('button', { name: 'Add to cart' })
    .click()
  await page.getByRole('link', { name: /Cart/ }).click()

  const qty = page.getByLabel('Quantity of Mango pickle')
  await qty.fill('')
  await expect(qty).toHaveValue('')
  await qty.blur()
  await expect(qty).toHaveValue('1')
  await qty.fill('0')
  await qty.press('Enter')
  await expect(qty).toHaveValue('1')
  await qty.fill('4')
  await qty.press('Enter')
  await expect(qty).toHaveValue('4')
  await expect(page.getByTestId('cart-total')).toHaveText('₹480.00')
})
