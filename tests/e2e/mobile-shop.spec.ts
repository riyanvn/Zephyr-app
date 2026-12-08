import { createClient } from '@supabase/supabase-js'
import { expect, test, type Page } from '@playwright/test'

const URL = 'http://127.0.0.1:54321'
const ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
const PASSWORD = 'test-pass-1'

test.use({ viewport: { width: 390, height: 844 } })

async function noHorizontalOverflow(page: Page) {
  // String expressions run in the browser; the test tsconfig has no DOM types.
  const m = (await page.evaluate(
    '({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth })',
  )) as { scroll: number; client: number }
  expect(m.scroll).toBeLessThanOrEqual(m.client)
}

test('products, cart and orders fit a 390px phone and show a keyboard focus ring', async ({ page }) => {
  const username = `mob_${Math.random().toString(36).slice(2, 10)}`
  const client = createClient(URL, ANON_KEY, { auth: { persistSession: false } })
  const { error } = await client.auth.signUp({
    email: `${username}@residents.invalid`,
    password: PASSWORD,
    options: { data: { username, full_name: 'Mobile Tester With A Long Name', apartment: '12-C' } },
  })
  expect(error).toBeNull()
  // One placed order to show on My orders (stock of the seed pickle is plentiful).
  const placed = await client.rpc('place_order', { p_items: [{ product_id: 1, quantity: 2 }] })
  expect(placed.error).toBeNull()

  await page.goto('/login')
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page).toHaveURL('/')

  const shot = (name: string) =>
    page.screenshot({ path: `test-results/screens/${name}-390.png`, fullPage: true })

  await page.getByRole('button', { name: 'Add to cart' }).first().click()
  await expect(page.getByText('in your cart').first()).toBeVisible()
  await noHorizontalOverflow(page)
  await shot('products')

  // Keyboard: Tab to the first control and check that it draws an outline.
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
  await noHorizontalOverflow(page)
  await shot('cart')

  await page.getByRole('link', { name: /My orders/ }).click()
  await expect(page.getByTestId('order').first()).toBeVisible()
  await noHorizontalOverflow(page)
  await shot('orders')
})

test('quantity field can be cleared while typing; empty or 0 changes nothing', async ({ page }) => {
  const username = `qty_${Math.random().toString(36).slice(2, 10)}`
  const client = createClient(URL, ANON_KEY, { auth: { persistSession: false } })
  const { error } = await client.auth.signUp({
    email: `${username}@residents.invalid`,
    password: PASSWORD,
    options: { data: { username, full_name: 'Qty Tester', apartment: '1A' } },
  })
  expect(error).toBeNull()
  await page.goto('/login')
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Log in' }).click()
  await page
    .getByRole('listitem')
    .filter({ hasText: 'Mango Pickle' })
    .getByRole('button', { name: 'Add to cart' })
    .click()
  await page.getByRole('link', { name: /Cart/ }).click()

  const qty = page.getByLabel('Quantity of Mango Pickle')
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
  await expect(page.getByTestId('cart-total')).toHaveText('₹720.00')
})
