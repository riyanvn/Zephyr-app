import { deflateSync, crc32 } from 'node:zlib'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { expect, test, type Browser, type Page } from '@playwright/test'

const URL = 'http://127.0.0.1:54321'
const ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
const PASSWORD = 'test-pass-1'

const rand = () => Math.random().toString(36).slice(2, 8)

let admin: SupabaseClient
const tags: string[] = []

async function clientFor(username: string, password = PASSWORD): Promise<SupabaseClient> {
  const client = createClient(URL, ANON_KEY, { auth: { persistSession: false } })
  const { error } = await client.auth.signInWithPassword({ email: `${username}@residents.invalid`, password })
  if (error) throw error
  return client
}

type Resident = { username: string; fullName: string; client: SupabaseClient }

async function newResident(tag: string, first: string, apartment: string): Promise<Resident> {
  const username = `mng_${rand()}${rand()}`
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

async function logIn(page: Page, username: string, password = PASSWORD) {
  await page.goto('/login')
  await page.getByLabel('Username', { exact: true }).fill(username)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Log in' }).click()
}

async function adminPage(page: Page) {
  await logIn(page, 'admin')
  await expect(page).toHaveURL('/admin/orders')
}

/** A second browser session, so a resident and the admin can be logged in side by side. */
async function residentPage(browser: Browser, username: string, password = PASSWORD): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const page = await context.newPage()
  await logIn(page, username, password)
  return page
}

async function noHorizontalOverflow(page: Page) {
  const m = (await page.evaluate(
    '({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth })',
  )) as { scroll: number; client: number }
  expect(m.scroll).toBeLessThanOrEqual(m.client)
}

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/screens/${name}-390.png`, fullPage: true })

/** A 2000 x 1000 PNG with colour bands, so the browser has something to resize. */
function bigPng(): Buffer {
  const w = 2000
  const h = 1000
  const row = Buffer.alloc(1 + w * 3)
  const raw = Buffer.alloc(row.length * h)
  for (let y = 0; y < h; y++) {
    const o = y * row.length
    for (let x = 0; x < w; x++) {
      raw[o + 1 + x * 3] = Math.floor((x / w) * 255)
      raw[o + 2 + x * 3] = Math.floor((y / h) * 255)
      raw[o + 3 + x * 3] = 120
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([len, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const productRow = (page: Page, name: string) => page.getByTestId('admin-product').filter({ hasText: name })
const shopRow = (page: Page, name: string) => page.locator('main li').filter({ has: page.getByRole('heading', { name }) })

test.beforeAll(async () => {
  admin = await clientFor('admin')
})

test.afterAll(async () => {
  // Products that were ordered cannot be deleted, so hide every product this file made.
  const { data } = await admin.from('products').select('*')
  for (const p of (data as { id: number; name: string }[] | null) ?? []) {
    if (tags.some((t) => p.name.includes(t))) await admin.from('products').update({ shown: false }).eq('id', p.id)
  }
})

test('products: add with photo, edit price, set stock inline, hide, delete', async ({ page, browser }) => {
  const tag = `P${rand()}`
  tags.push(tag)
  const name = `Mango ${tag}`
  const resident = await newResident(tag, 'Shopper', '3C')

  await adminPage(page)
  await page.getByRole('link', { name: 'Products' }).click()
  await expect(page).toHaveURL('/admin/products')
  await expect(page.getByRole('heading', { name: 'Products' })).toBeVisible()
  await noHorizontalOverflow(page)

  // Bad prices are refused before anything is sent.
  await page.getByRole('button', { name: 'Add product' }).click()
  await page.getByLabel('Name', { exact: true }).fill(name)
  await page.getByLabel('Stock', { exact: true }).fill('0')
  for (const bad of ['-5', '1.234', '', 'abc']) {
    await page.getByLabel('Price', { exact: true }).fill(bad)
    await page.getByRole('button', { name: 'Save product' }).click()
    await expect(page.getByRole('alert')).toContainText('Enter a price in rupees')
  }

  await page.getByLabel('Price', { exact: true }).fill('45.50')
  await page.getByLabel('Description', { exact: true }).fill('Alphonso, sold by the dozen')
  await page.getByLabel('Photo', { exact: true }).setInputFiles({ name: 'mango.png', mimeType: 'image/png', buffer: bigPng() })
  await shot(page, 'admin-product-form')
  await page.getByRole('button', { name: 'Save product' }).click()

  const row = productRow(page, name)
  await expect(row).toContainText('₹45.50')
  await expect(row).toContainText('Alphonso, sold by the dozen')
  await expect(row.getByLabel(`Shown, ${name}`)).toBeChecked()
  await noHorizontalOverflow(page)
  await shot(page, 'admin-products')

  // Resident: shown but out of stock (stock 0), photo resized to 1200 wide.
  const res = await residentPage(browser, resident.username)
  await expect(res).toHaveURL('/')
  const card = shopRow(res, name)
  await expect(card).toContainText('₹45.50')
  await expect(card).toContainText('Out of stock')
  await expect
    .poll(() => card.locator('img').evaluate((img) => (img as unknown as { naturalWidth: number }).naturalWidth))
    .toBe(1200)

  // Edit the price.
  await row.getByRole('button', { name: `Edit ${name}` }).click()
  await page.getByLabel('Price', { exact: true }).fill('50')
  await page.getByRole('button', { name: 'Save product' }).click()
  await expect(productRow(page, name)).toContainText('₹50.00')

  // Inline stock: the save button only lights up when the number changed.
  const save = row.getByRole('button', { name: `Save stock of ${name}` })
  await expect(save).toBeDisabled()
  await row.getByRole('textbox', { name: `Stock of ${name}` }).fill('7')
  await expect(save).toBeEnabled()
  await save.click()
  await expect(save).toBeDisabled()
  await expect(row.getByRole('textbox', { name: `Stock of ${name}` })).toHaveValue('7')

  await res.reload()
  await expect(shopRow(res, name)).toContainText('₹50.00')
  await expect(shopRow(res, name).getByRole('button', { name: 'Add to cart' })).toBeVisible()
  await shot(res, 'shop-products-photo')
  await noHorizontalOverflow(res)

  // Untick Shown: residents no longer see it.
  await row.getByLabel(`Shown, ${name}`, { exact: true }).click()
  await expect(row).toContainText('Hidden')
  await res.reload()
  await expect(res.getByRole('heading', { name: 'Products' })).toBeVisible()
  await expect(res.getByRole('heading', { name })).toHaveCount(0)

  // Never ordered: delete removes it, after a confirmation step.
  await row.getByRole('button', { name: `Delete ${name}` }).click()
  await row.getByRole('button', { name: 'Keep' }).click()
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: `Delete ${name}` }).click()
  await row.getByRole('button', { name: 'Yes, delete' }).click()
  await expect(productRow(page, name)).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Products' })).toBeVisible()
  await expect(productRow(page, name)).toHaveCount(0)
  await res.context().close()
})

test('products: deleting an ordered product is refused with advice to hide it', async ({ page }) => {
  const tag = `D${rand()}`
  tags.push(tag)
  const name = `Jam ${tag}`
  const { data, error } = await admin.from('products').insert({ name, price_paise: 9000, stock: 5 }).select()
  expect(error).toBeNull()
  const id = (data as { id: number }[])[0].id
  const resident = await newResident(tag, 'Buyer', '1A')
  const placed = await resident.client.rpc('place_order', { p_items: [{ product_id: id, quantity: 1 }] })
  expect(placed.error).toBeNull()

  await adminPage(page)
  await page.goto('/admin/products')
  const row = productRow(page, name)
  await row.getByRole('button', { name: `Delete ${name}` }).click()
  await row.getByRole('button', { name: 'Yes, delete' }).click()
  await expect(row.getByRole('alert')).toHaveText('This product has orders. Hide it instead.')
  await expect(row).toBeVisible()
  // The advice works.
  await row.getByLabel(`Shown, ${name}`, { exact: true }).click()
  await expect(row).toContainText('Hidden')
})

test('residents: edit details, password, username, deactivate, admin role, order history', async ({ page, browser }) => {
  const tag = `R${rand()}`
  tags.push(tag)
  const product = await admin.from('products').insert({ name: `Honey ${tag}`, price_paise: 25000, stock: 10 }).select()
  const productId = (product.data as { id: number }[])[0].id
  const r = await newResident(tag, 'Arjun', '9Z')
  const placed = await r.client.rpc('place_order', { p_items: [{ product_id: productId, quantity: 2 }] })
  expect(placed.error).toBeNull()
  const orderId = (typeof placed.data === 'object' && placed.data !== null ? (placed.data as { id: number }).id : placed.data) as number

  await adminPage(page)
  await page.getByRole('link', { name: 'Residents' }).click()
  await expect(page).toHaveURL('/admin/residents')
  await page.getByLabel('Search residents', { exact: true }).fill(tag)
  const listRow = page.getByTestId('admin-resident').filter({ hasText: r.fullName })
  await expect(listRow).toHaveCount(1)
  await expect(listRow).toContainText('9Z')
  await expect(listRow).toContainText(r.username)
  await expect(listRow).toContainText('Active')
  await noHorizontalOverflow(page)
  await shot(page, 'admin-residents')

  await listRow.click()
  await expect(page).toHaveURL(/\/admin\/residents\/[0-9a-f-]+$/)
  await expect(page.getByRole('heading', { name: r.fullName })).toBeVisible()

  // Details: apartment is normalised by the server.
  await page.getByLabel('Apartment', { exact: true }).fill('2-b')
  await page.getByRole('button', { name: 'Save details' }).click()
  await expect(page.getByTestId('resident-summary')).toContainText('2B')
  await page.getByLabel('Name', { exact: true }).fill('')
  await page.getByRole('button', { name: 'Save details' }).click()
  await expect(page.getByRole('alert')).toContainText('Please enter')
  await page.getByLabel('Name', { exact: true }).fill(r.fullName)
  await page.getByRole('button', { name: 'Save details' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Details saved' })).toBeVisible()

  // Order history.
  await expect(page.getByTestId('resident-order')).toHaveCount(1)
  await expect(page.getByTestId('resident-order')).toContainText(`#${orderId}`)
  await expect(page.getByTestId('resident-order')).toContainText('₹500.00')
  await noHorizontalOverflow(page)
  await shot(page, 'admin-resident-detail')

  // Password: too short is refused, then a new one works.
  const pw = page.getByLabel('New password', { exact: true })
  await expect(pw).toHaveAttribute('type', 'password')
  await page.getByRole('button', { name: 'Show password' }).click()
  await expect(pw).toHaveAttribute('type', 'text')
  await pw.fill('abc')
  await page.getByRole('button', { name: 'Set password' }).click()
  await expect(page.getByRole('alert')).toContainText('at least 6')
  // 37 characters but 74 bytes: over the bcrypt limit, refused before anything is sent.
  let functionCalls = 0
  await page.route('**/functions/v1/admin-users', (route) => {
    functionCalls++
    return route.continue()
  })
  await pw.fill('é'.repeat(37))
  await page.getByRole('button', { name: 'Set password' }).click()
  await expect(page.getByRole('alert')).toHaveText('Password is too long. Use at most 72 characters.')
  expect(functionCalls).toBe(0)
  await page.unroute('**/functions/v1/admin-users')
  await pw.fill('fresh-pass-9')
  await page.getByRole('button', { name: 'Set password' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Password updated' })).toHaveText(
    `Password updated. Tell ${r.fullName} their new password.`,
  )
  await expect(pw).toHaveValue('')
  const viaNew = await residentPage(browser, r.username, 'fresh-pass-9')
  await expect(viaNew).toHaveURL('/')
  await viaNew.context().close()
  const viaOld = await residentPage(browser, r.username, PASSWORD)
  await expect(viaOld.getByRole('alert')).toContainText('Wrong username or password')
  await viaOld.context().close()

  // Username: taken is refused, a new one works for login.
  await page.getByLabel('Username', { exact: true }).fill('meera')
  await page.getByRole('button', { name: 'Change username' }).click()
  await expect(page.getByRole('alert')).toContainText('That username is taken')
  const renamed = `mng_${rand()}${rand()}`
  await page.getByLabel('Username', { exact: true }).fill(renamed)
  await page.getByRole('button', { name: 'Change username' }).click()
  await expect(page.getByTestId('resident-summary')).toContainText(renamed)
  const viaRename = await residentPage(browser, renamed, 'fresh-pass-9')
  await expect(viaRename).toHaveURL('/')
  await viaRename.context().close()

  // Deactivate, then reactivate.
  await page.getByRole('button', { name: 'Deactivate' }).click()
  await expect(page.getByTestId('resident-summary')).toContainText('Switched off')
  const blocked = await residentPage(browser, renamed, 'fresh-pass-9')
  await expect(blocked.getByText(/switched off/i).first()).toBeVisible()
  await expect(blocked.getByRole('heading', { name: 'Products' })).toHaveCount(0)
  await blocked.context().close()
  await page.getByRole('button', { name: 'Reactivate' }).click()
  await expect(page.getByTestId('resident-summary')).toContainText('Active')
  const back = await residentPage(browser, renamed, 'fresh-pass-9')
  await expect(back).toHaveURL('/')
  await back.context().close()

  // Admin role, then back to resident (so the shared admin count is restored).
  await page.getByRole('button', { name: 'Make admin' }).click()
  await expect(page.getByTestId('resident-summary')).toContainText('Admin')
  const asAdmin = await residentPage(browser, renamed, 'fresh-pass-9')
  await expect(asAdmin).toHaveURL('/admin/orders')
  await asAdmin.context().close()
  await page.getByRole('button', { name: 'Remove admin' }).click()
  await expect(page.getByRole('button', { name: 'Make admin' })).toBeVisible()
})

test('residents: no Deactivate or admin removal on the admin\'s own row', async ({ page }) => {
  await adminPage(page)
  await page.goto('/admin/residents')
  await page.getByTestId('admin-resident').filter({ hasText: '@admin' }).first().click()
  await expect(page.getByRole('heading', { name: 'Admin' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save details' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Deactivate' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Remove admin' })).toHaveCount(0)
})

test('products: stock input follows the server after a reload, and Enter saves', async ({ page }) => {
  const tag = `S${rand()}`
  tags.push(tag)
  const name = `Ghee ${tag}`
  const other = `Salt ${tag}`
  const { data } = await admin.from('products').insert([
    { name, price_paise: 100, stock: 10 },
    { name: other, price_paise: 100, stock: 3 },
  ]).select()
  const id = (data as { id: number; name: string }[]).find((p) => p.name === name)!.id

  await adminPage(page)
  await page.goto('/admin/products')
  const row = productRow(page, name)
  const input = row.getByRole('textbox', { name: `Stock of ${name}` })
  const save = row.getByRole('button', { name: `Save stock of ${name}` })
  await expect(input).toHaveValue('10')

  // Stock changes elsewhere (a resident orders), then another row triggers a list reload.
  await admin.from('products').update({ stock: 8 }).eq('id', id)
  await productRow(page, other).getByLabel(`Shown, ${other}`, { exact: true }).click()
  await expect(productRow(page, other)).toContainText('Hidden')
  await expect(input).toHaveValue('8')
  await expect(save).toBeDisabled()

  // "007" is the same as the stored 7, so nothing to save; Enter saves a real change.
  await input.fill('8')
  await expect(save).toBeDisabled()
  await input.fill('008')
  await expect(save).toBeDisabled()
  await input.fill('12')
  await input.press('Enter')
  await expect(save).toBeDisabled()
  await expect(input).toHaveValue('12')
  const { data: after } = await admin.from('products').select('*').eq('id', id)
  expect((after as { stock: number }[])[0].stock).toBe(12)
})

test('product form: an error clears when a field is edited', async ({ page }) => {
  await adminPage(page)
  await page.goto('/admin/products')
  await page.getByRole('button', { name: 'Add product' }).click()
  await page.getByRole('button', { name: 'Save product' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await page.getByLabel('Name', { exact: true }).fill('x')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('product form: saving an edit keeps orders placed while the form was open', async ({ page }) => {
  const tag = `E${rand()}`
  tags.push(tag)
  const name = `Tea ${tag}`
  const { data } = await admin.from('products').insert({ name, price_paise: 5000, stock: 10 }).select()
  const id = (data as { id: number }[])[0].id
  const resident = await newResident(tag, 'Early', '5D')
  const stockNow = async () => {
    const { data: rows } = await admin.from('products').select('stock').eq('id', id)
    return (rows as { stock: number }[])[0].stock
  }

  await adminPage(page)
  await page.goto('/admin/products')
  await productRow(page, name).getByRole('button', { name: `Edit ${name}` }).click()
  await expect(page.getByLabel('Stock', { exact: true })).toHaveValue('10')

  // A resident orders 3 while the admin is still typing.
  const placed = await resident.client.rpc('place_order', { p_items: [{ product_id: id, quantity: 3 }] })
  expect(placed.error).toBeNull()

  const renamed = `Masala ${name}`
  await page.getByLabel('Name', { exact: true }).fill(renamed)
  await page.getByRole('button', { name: 'Save product' }).click()
  await expect(productRow(page, renamed)).toBeVisible()
  expect(await stockNow()).toBe(7)
  await expect(productRow(page, renamed).getByRole('textbox', { name: `Stock of ${renamed}` })).toHaveValue('7')

  // A stock the admin did type in the form is still saved.
  await productRow(page, renamed).getByRole('button', { name: `Edit ${renamed}` }).click()
  await page.getByLabel('Stock', { exact: true }).fill('20')
  await page.getByRole('button', { name: 'Save product' }).click()
  await expect(productRow(page, renamed).getByRole('textbox', { name: `Stock of ${renamed}` })).toHaveValue('20')
  expect(await stockNow()).toBe(20)
})

test('resident detail: a change that worked is not reported as failed when the refresh after it fails', async ({ page }) => {
  const tag = `F${rand()}`
  const r = await newResident(tag, 'Refresh', '6E')
  await adminPage(page)
  await page.goto('/admin/residents')
  await page.getByLabel('Search residents', { exact: true }).fill(tag)
  await page.getByTestId('admin-resident').filter({ hasText: r.fullName }).click()
  await expect(page.getByRole('heading', { name: r.fullName })).toBeVisible()

  // From now on reading the profile fails (a 500, which supabase-js does not retry); the save itself (an rpc) still works.
  await page.route(/\/rest\/v1\/profiles\?/, (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"boom"}' }),
  )
  await page.getByLabel('Apartment', { exact: true }).fill('6F')
  await page.getByRole('button', { name: 'Save details' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Details saved' })).toHaveText(
    'Details saved. Could not refresh this page, so reload it to see the latest.',
  )
  await expect(page.getByRole('alert')).toHaveCount(0)
  const { data } = await admin.from('profiles').select('apartment').eq('username', r.username)
  expect((data as { apartment: string }[])[0].apartment).toBe('6F')
})
