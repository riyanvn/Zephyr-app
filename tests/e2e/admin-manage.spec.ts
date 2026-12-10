import { deflateSync, crc32 } from 'node:zlib'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { expect, test, type Browser, type Page } from '@playwright/test'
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
const tags: string[] = []

async function clientFor(phone: string, password = PASSWORD): Promise<SupabaseClient> {
  const client = createClient(URL, ANON_KEY, { auth: { persistSession: false } })
  const { error } = await client.auth.signInWithPassword({ email: `${phone}@residents.invalid`, password })
  if (error) throw error
  return client
}

type Customer = { id: string; phone: string; fullName: string; client: SupabaseClient }

async function newCustomer(tag: string, first: string, address?: string): Promise<Customer> {
  const phone = randomPhone()
  const fullName = `${first} ${tag}`
  const client = createClient(URL, ANON_KEY, { auth: { persistSession: false } })
  const { data, error } = await client.auth.signUp({
    email: `${phone}@residents.invalid`,
    password: PASSWORD,
    options: { data: { username: `u${phone}`, phone, full_name: fullName, ...(address ? { address } : {}) } },
  })
  if (error) throw error
  return { id: data.user!.id, phone, fullName, client }
}

async function logIn(page: Page, phone: string, password = PASSWORD) {
  await page.goto('/login')
  await page.getByLabel('Username or mobile number').fill(phone)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Log in' }).click()
}

async function adminPage(page: Page) {
  await logIn(page, '9000000001')
  await expect(page).toHaveURL('/admin/orders')
}

async function customerPage(browser: Browser, phone: string, password = PASSWORD): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const page = await context.newPage()
  await logIn(page, phone, password)
  return page
}

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/screens/${name}-390.png`, fullPage: true })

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
const shopRow = (page: Page, name: string) =>
  page.locator('main li').filter({ has: page.getByRole('heading', { name }) })

test.beforeAll(async () => {
  admin = await clientFor('9000000001')
})

test.afterAll(async () => {
  const { data } = await admin.from('products').select('*')
  for (const p of (data as { id: number; name: string }[] | null) ?? []) {
    if (tags.some((t) => p.name.includes(t))) await admin.from('products').update({ active: false }).eq('id', p.id)
  }
})

test('new sign-up alert: badge, banner, Add to group from customer row, and Dismiss', async ({ page }) => {
  const tag = `A${rand()}`
  const c1 = await newCustomer(tag, 'Neha')
  const c2 = await newCustomer(tag, 'Ravi')

  await adminPage(page)
  const banner = page.getByTestId('signup-alert-banner')
  await expect(banner).toBeVisible()
  await expect(banner).toContainText(/new customer/)
  await expect(page.getByRole('link', { name: /Customers/ })).toContainText(/[1-9]/)

  await banner.click()
  await expect(page).toHaveURL(/\/admin\/customers\?needsGroup=1/)
  await expectAccessible(page)
  await expectNoOverflow(page)

  // Add Neha to North from the customer row -> clears her from the alert.
  const nehaRow = page.getByTestId('admin-customer').filter({ hasText: c1.fullName })
  await expect(nehaRow).toBeVisible()
  await nehaRow.getByLabel(`Group for ${c1.fullName}`, { exact: true }).selectOption('1')
  await nehaRow.getByRole('button', { name: `Add to group for ${c1.fullName}` }).click()
  await expect(nehaRow).toHaveCount(0)

  // Dismiss Ravi -> clears him from the alert.
  const raviRow = page.getByTestId('admin-customer').filter({ hasText: c2.fullName })
  await expect(raviRow).toBeVisible()
  await raviRow.getByRole('button', { name: `Dismiss ${c2.fullName}` }).click()
  await expect(raviRow).toHaveCount(0)
})

test('groups: create, duplicate check, rename, members search/add/remove, price list, and delete guard', async ({
  page,
}) => {
  const tag = `G${rand()}`
  tags.push(tag)
  const groupName = `East ${tag}`
  const c = await newCustomer(tag, 'Leela', '21 Park Ave')
  const { data: prod } = await admin.from('products').insert({ name: `Honey ${tag}`, stock: 10 }).select()
  const productId = Number((prod as { id: number }[])[0].id)

  await adminPage(page)
  await page.getByRole('link', { name: 'Groups' }).click()
  await expect(page).toHaveURL('/admin/groups')
  await expectAccessible(page)
  await expectNoOverflow(page)
  await shot(page, 'admin-groups')

  // Duplicate group name refused (case-insensitive).
  await page.getByLabel('New group name').fill('north')
  await page.getByRole('button', { name: 'Create group' }).click()
  await expect(page.getByRole('alert')).toHaveText('A group with this name already exists')

  await page.getByLabel('New group name').fill(groupName)
  await page.getByRole('button', { name: 'Create group' }).click()
  const groupItem = page.getByTestId('admin-group').filter({ hasText: groupName })
  await expect(groupItem).toContainText('0 members')
  await expect(groupItem).toContainText('0 products')

  await groupItem.getByRole('link', { name: groupName }).click()
  await expect(page).toHaveURL(/\/admin\/groups\/\d+$/)
  await expectAccessible(page)
  await expectNoOverflow(page)

  // Rename group.
  const renamed = `Eastside ${tag}`
  await page.getByLabel('Group name').fill(renamed)
  await page.getByRole('button', { name: 'Save name' }).click()
  await expect(page.getByRole('heading', { name: renamed })).toBeVisible()

  // Search and add member by phone.
  await page.getByLabel('Search customer to add').fill(c.phone)
  const candidate = page.getByTestId('member-candidate').filter({ hasText: c.fullName })
  await expect(candidate).toBeVisible()
  await candidate.getByRole('button', { name: `Add ${c.fullName}` }).click()
  const member = page.getByTestId('group-member').filter({ hasText: c.fullName })
  await expect(member).toBeVisible()

  // Add product to this group with a price, edit price inline, toggle available.
  await page.getByLabel('Product to add').selectOption(String(productId))
  await page.getByLabel('Group price').fill('75')
  await page.getByRole('button', { name: 'Add product to this group' }).click()

  const listing = page.getByTestId('group-listing').filter({ hasText: `Honey ${tag}` })
  await expect(listing).toBeVisible()
  await listing.getByLabel(`Price for Honey ${tag}`, { exact: true }).fill('82.50')
  await listing.getByRole('button', { name: `Save price for Honey ${tag}` }).click()
  await expect(listing).toContainText('₹82.50')
  await expect(listing.getByRole('button', { name: `Save price for Honey ${tag}` })).toBeDisabled()
  await listing.getByLabel(`Available, Honey ${tag}`).click()
  await expect(listing.getByLabel(`Available, Honey ${tag}`)).not.toBeChecked()
  await listing.getByLabel(`Available, Honey ${tag}`).click()
  await expect(listing.getByLabel(`Available, Honey ${tag}`)).toBeChecked()

  await shot(page, 'admin-group-detail')
  await expectAccessible(page)
  await expectNoOverflow(page)

  // Place an order in this group, then try deleting the group -> refused.
  const groupId = Number(/\/groups\/(\d+)$/.exec(page.url())![1])
  const placed = await c.client.rpc('place_order', {
    p_group_id: groupId,
    p_items: [{ product_id: productId, quantity: 1 }],
  })
  expect(placed.error).toBeNull()

  await page.getByRole('button', { name: 'Delete group' }).click()
  await page.getByRole('button', { name: 'Yes, delete group' }).click()
  await expect(page.getByRole('alert')).toHaveText('This group has orders. Rename it instead.')

  // Remove member.
  await member.getByRole('button', { name: `Remove ${c.fullName}` }).click()
  await expect(member).toHaveCount(0)

  // Empty group without orders can be created and deleted.
  await page.getByRole('link', { name: 'All groups' }).click()
  await page.getByLabel('New group name').fill(`Temp ${tag}`)
  await page.getByRole('button', { name: 'Create group' }).click()
  await page.getByTestId('admin-group').filter({ hasText: `Temp ${tag}` }).getByRole('link').click()
  await page.getByRole('button', { name: 'Delete group' }).click()
  await page.getByRole('button', { name: 'Yes, delete group' }).click()
  await expect(page).toHaveURL('/admin/groups')
  await expect(page.getByTestId('admin-group').filter({ hasText: `Temp ${tag}` })).toHaveCount(0)
})

test('master products: add with photo, list in group from edit, stock inline, archive, delete guard', async ({
  page,
  browser,
}) => {
  const tag = `P${rand()}`
  tags.push(tag)
  const name = `Mango ${tag}`
  const resident = await newCustomer(tag, 'Shopper')
  await admin.rpc('admin_add_member', { p_group_id: 1, p_user_id: resident.id })

  await adminPage(page)
  await page.getByRole('link', { name: 'Products' }).click()
  await expect(page).toHaveURL('/admin/products')
  await expectAccessible(page)
  await expectNoOverflow(page)

  await page.getByRole('button', { name: 'Add product' }).click()
  await page.getByLabel('Name', { exact: true }).fill(name)
  await page.getByLabel('Stock', { exact: true }).fill('0')
  await page.getByLabel('Unit', { exact: true }).selectOption('numbers')
  await page.getByLabel('Description', { exact: true }).fill('Alphonso, sold by the dozen')
  await page.getByLabel('Photo', { exact: true }).setInputFiles({
    name: 'mango.png',
    mimeType: 'image/png',
    buffer: bigPng(),
  })
  await shot(page, 'admin-product-form')
  await expectAccessible(page)
  await expectNoOverflow(page)
  await page.getByRole('button', { name: 'Save product' }).click()

  const row = productRow(page, name)
  await expect(row).toContainText('Alphonso, sold by the dozen')
  await expect(row.getByLabel(`Active, ${name}`)).toBeChecked()
  await shot(page, 'admin-products')

  // List in North from the product's edit screen at ₹45.50.
  await row.getByRole('button', { name: `Edit ${name}` }).click()
  await page.getByLabel('Add to group').selectOption('1')
  await page.getByLabel('Listing price').fill('45.50')
  await page.getByRole('button', { name: 'Add listing' }).click()
  await expect(page.getByTestId('product-listing').filter({ hasText: 'North' })).toBeVisible()
  await page.getByRole('button', { name: 'Save product' }).click()
  await expect(productRow(page, name)).toContainText('North: ₹45.50')

  // Customer sees it out of stock with the photo resized to 600px.
  const res = await customerPage(browser, resident.phone)
  await expect(res).toHaveURL('/')
  const card = shopRow(res, name)
  await expect(card).toContainText('₹45.50')
  await expect(card).toContainText('Out of stock')
  await expect
    .poll(() => card.locator('img').evaluate((img) => (img as unknown as { naturalWidth: number }).naturalWidth))
    .toBe(600)

  // Inline stock update + Enter.
  const stockInput = row.getByRole('textbox', { name: `Stock of ${name}` })
  const saveStock = row.getByRole('button', { name: `Save stock of ${name}` })
  await expect(saveStock).toBeDisabled()
  await stockInput.fill('7')
  await stockInput.press('Enter')
  await expect(saveStock).toBeDisabled()

  await res.reload()
  await expect(shopRow(res, name).getByRole('button', { name: 'Add to cart' })).toBeVisible()

  // Ordered product cannot be deleted -> advice to archive it.
  const { data: allProducts } = await admin.from('products').select('id, name')
  const prodId = Number((allProducts as { id: number; name: string }[]).find((p) => p.name === name)!.id)
  const placed = await resident.client.rpc('place_order', {
    p_group_id: 1,
    p_items: [{ product_id: prodId, quantity: 1 }],
  })
  expect(placed.error).toBeNull()

  await row.getByRole('button', { name: `Delete ${name}` }).click()
  await row.getByRole('button', { name: 'Yes, delete' }).click()
  await expect(row.getByRole('alert')).toHaveText('This product has orders. Archive it instead.')

  // Archive hides it from customer.
  await row.getByLabel(`Active, ${name}`).click()
  await expect(row).toContainText('Archived')
  await res.reload()
  await expect(res.getByRole('heading', { name: 'Products' })).toBeVisible()
  await expect(res.getByRole('heading', { name })).toHaveCount(0)
  await res.context().close()

  // Unordered product (even if listed in a group) can be deleted.
  const { data: temp } = await admin.from('products').insert({ name: `Temp ${tag}`, stock: 2 }).select()
  const tempId = Number((temp as { id: number }[])[0].id)
  await admin.from('group_products').insert({ group_id: 1, product_id: tempId, price_paise: 1000 })
  await page.reload()
  const tempRow = productRow(page, `Temp ${tag}`)
  await tempRow.getByRole('button', { name: `Delete Temp ${tag}` }).click()
  await tempRow.getByRole('button', { name: 'Yes, delete' }).click()
  await expect(productRow(page, `Temp ${tag}`)).toHaveCount(0)
})

test('customers: edit details, phone, password, deactivate, admin role, groups, order history', async ({
  page,
  browser,
}) => {
  const tag = `R${rand()}`
  tags.push(tag)
  const { data: prod } = await admin.from('products').insert({ name: `Curd ${tag}`, stock: 10 }).select()
  const productId = Number((prod as { id: number }[])[0].id)
  await admin.from('group_products').insert({ group_id: 1, product_id: productId, price_paise: 25000 })

  const r = await newCustomer(tag, 'Arjun', 'Old Street')
  await admin.rpc('admin_add_member', { p_group_id: 1, p_user_id: r.id })
  const placed = await r.client.rpc('place_order', {
    p_group_id: 1,
    p_items: [{ product_id: productId, quantity: 2 }],
  })
  expect(placed.error).toBeNull()
  const orderId = Number(placed.data)

  await adminPage(page)
  await page.getByRole('link', { name: /^Customers/ }).click()
  await expect(page).toHaveURL('/admin/customers')
  await expectAccessible(page)
  await expectNoOverflow(page)
  await shot(page, 'admin-customers')

  await page.getByLabel('Search customers', { exact: true }).fill(tag)
  const listRow = page.getByTestId('admin-customer').filter({ hasText: r.fullName })
  await expect(listRow).toContainText(r.phone)
  await expect(listRow).toContainText('North')
  await expect(listRow).toContainText('Active')

  await listRow.getByRole('link', { name: new RegExp(r.fullName) }).click()
  await expect(page).toHaveURL(/\/admin\/customers\/[0-9a-f-]+$/)
  await expect(page.getByRole('heading', { name: r.fullName })).toBeVisible()
  await expectAccessible(page)
  await expectNoOverflow(page)

  // Details.
  await page.getByLabel('Address (optional)', { exact: true }).fill('12 Lake Road')
  await page.getByRole('button', { name: 'Save details' }).click()
  await expect(page.getByTestId('customer-summary')).toContainText('12 Lake Road')
  await page.getByLabel('Name', { exact: true }).fill('')
  await page.getByRole('button', { name: 'Save details' }).click()
  await expect(page.getByRole('alert')).toContainText('Please enter')
  await page.getByLabel('Name', { exact: true }).fill(r.fullName)
  await page.getByRole('button', { name: 'Save details' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Details saved' })).toBeVisible()

  // Order history shows group name.
  await expect(page.getByTestId('customer-order')).toHaveCount(1)
  await expect(page.getByTestId('customer-order')).toContainText(`#${orderId}`)
  await expect(page.getByTestId('customer-order')).toContainText('North')
  await expect(page.getByTestId('customer-order')).toContainText('₹500.00')
  await shot(page, 'admin-customer-detail')

  // Password.
  const pw = page.getByLabel('New password', { exact: true })
  await pw.fill('abc')
  await page.getByRole('button', { name: 'Set password' }).click()
  await expect(page.getByRole('alert')).toContainText('at least 6')
  await pw.fill('fresh-pass-9')
  await page.getByRole('button', { name: 'Set password' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Password updated' })).toBeVisible()

  // Mobile number change.
  await page.getByLabel('Mobile number', { exact: true }).fill('9000000002')
  await page.getByRole('button', { name: 'Change mobile number' }).click()
  await expect(page.getByRole('alert')).toHaveText('An account with this number already exists')

  const nextPhone = randomPhone()
  await page.getByLabel('Mobile number', { exact: true }).fill(`+91 ${nextPhone}`)
  await page.getByRole('button', { name: 'Change mobile number' }).click()
  await expect(page.getByTestId('customer-summary')).toContainText(nextPhone)
  const viaNew = await customerPage(browser, nextPhone, 'fresh-pass-9')
  await expect(viaNew).toHaveURL('/')
  await viaNew.context().close()

  // Username change: refused when taken, then usable to log in and to search.
  const username = page.getByLabel('Username', { exact: true })
  await expect(username).toHaveValue(`u${r.phone}`)
  await username.fill('admin')
  await page.getByRole('button', { name: 'Change username' }).click()
  await expect(page.getByRole('alert')).toHaveText('That username is already taken')
  const nextName = `renamed.${nextPhone}`
  await username.fill(nextName.toUpperCase())
  await page.getByRole('button', { name: 'Change username' }).click()
  await expect(page.getByTestId('customer-summary')).toContainText(`@${nextName}`)
  const viaName = await customerPage(browser, nextName, 'fresh-pass-9')
  await expect(viaName).toHaveURL('/')
  await viaName.context().close()
  await page.goto('/admin/customers')
  await page.getByLabel('Search customers', { exact: true }).fill(nextName)
  await expect(page.getByTestId('admin-customer')).toHaveCount(1)
  await expect(page.getByTestId('admin-customer')).toContainText(`@${nextName}`)
  await page.getByTestId('admin-customer').getByRole('link').click()

  // Deactivate, reactivate.
  await page.getByRole('button', { name: 'Deactivate' }).click()
  await expect(page.getByTestId('customer-summary')).toContainText('Switched off')
  const blocked = await customerPage(browser, nextPhone, 'fresh-pass-9')
  await expect(blocked.getByText(/switched off/i).first()).toBeVisible()
  await blocked.context().close()
  await page.getByRole('button', { name: 'Reactivate' }).click()
  await expect(page.getByTestId('customer-summary')).toContainText('Active')

  // Admin role toggle.
  await page.getByRole('button', { name: 'Make admin' }).click()
  await expect(page.getByTestId('customer-summary')).toContainText('Admin')
  await page.getByRole('button', { name: 'Remove admin' }).click()
  await expect(page.getByRole('button', { name: 'Make admin' })).toBeVisible()
})

test("customers: no Deactivate or admin removal on the admin's own row", async ({ page }) => {
  await adminPage(page)
  await page.goto('/admin/customers')
  await page.getByTestId('admin-customer').filter({ hasText: '9000000001' }).getByRole('link').click()
  await expect(page.getByRole('heading', { name: 'Admin' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Deactivate' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Remove admin' })).toHaveCount(0)
})

test('product form: saving an edit keeps orders placed while the form was open', async ({ page }) => {
  const tag = `E${rand()}`
  tags.push(tag)
  const name = `Tea ${tag}`
  const { data } = await admin.from('products').insert({ name, stock: 10 }).select()
  const id = Number((data as { id: number }[])[0].id)
  await admin.from('group_products').insert({ group_id: 1, product_id: id, price_paise: 5000 })
  const resident = await newCustomer(tag, 'Early')
  await admin.rpc('admin_add_member', { p_group_id: 1, p_user_id: resident.id })
  const stockNow = async () => {
    const { data: rows } = await admin.from('products').select('stock').eq('id', id)
    return (rows as { stock: number }[])[0].stock
  }

  await adminPage(page)
  await page.goto('/admin/products')
  await productRow(page, name).getByRole('button', { name: `Edit ${name}` }).click()
  await expect(page.getByLabel('Stock', { exact: true })).toHaveValue('10')

  const placed = await resident.client.rpc('place_order', {
    p_group_id: 1,
    p_items: [{ product_id: id, quantity: 3 }],
  })
  expect(placed.error).toBeNull()

  const renamed = `Masala ${name}`
  await page.getByLabel('Name', { exact: true }).fill(renamed)
  await page.getByRole('button', { name: 'Save product' }).click()
  await expect(productRow(page, renamed)).toBeVisible()
  expect(await stockNow()).toBe(7)
  await expect(productRow(page, renamed).getByRole('textbox', { name: `Stock of ${renamed}` })).toHaveValue('7')
})

test('group detail: shows an error alert if loading fails instead of endless Loading', async ({ page }) => {
  await adminPage(page)
  await page.route(/\/rest\/v1\/groups\?/, (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"boom"}' }),
  )
  await page.goto('/admin/groups/1')
  await expect(page.getByRole('alert')).toBeVisible()
})

test('product form: unit and step are required, custom units can be added, stock takes decimals', async ({
  page,
}) => {
  const tag = `U${rand()}`
  tags.push(tag)
  const name = `Greens ${tag}`
  const unit = `bunch${tag}`.toLowerCase()

  await adminPage(page)
  await page.goto('/admin/products')
  await page.getByRole('button', { name: 'Add product' }).click()
  await page.getByLabel('Name', { exact: true }).fill(name)
  await page.getByLabel('Stock', { exact: true }).fill('2.5')
  await page.getByRole('button', { name: 'Save product' }).click()
  await expect(page.getByRole('alert')).toHaveText('Choose a unit')

  const unitSelect = page.getByLabel('Unit', { exact: true })
  const stepSelect = page.getByLabel('Step', { exact: true })
  await unitSelect.selectOption('kg')
  await expect(stepSelect).toHaveValue('0.25')

  await page.getByRole('button', { name: 'Add custom unit or step' }).click()
  await page.getByLabel('New unit name').fill(unit)
  await page.getByLabel('New step').fill('0')
  await page.getByRole('button', { name: 'Add unit', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveText('Enter a step above 0, like 0.5 or 1')
  await page.getByLabel('New step').fill('0.5')
  await page.getByRole('button', { name: 'Add unit', exact: true }).click()
  await expect(unitSelect).toHaveValue(unit)
  await expect(stepSelect).toHaveValue('0.5')
  await expectNoOverflow(page)
  await expectAccessible(page)
  await shot(page, 'admin-product-units')
  await page.getByRole('button', { name: 'Save product' }).click()

  const row = productRow(page, name)
  await expect(row).toContainText(`Sold per ${unit}, in steps of 0.5`)
  const stockInput = row.getByRole('textbox', { name: `Stock of ${name}` })
  await expect(stockInput).toHaveValue('2.5')
  await stockInput.fill('3.75')
  await stockInput.press('Enter')
  await expect(row.getByRole('button', { name: `Save stock of ${name}` })).toBeDisabled()

  const { data } = await admin.from('products').select('stock, unit, increment').eq('name', name)
  expect(data).toEqual([{ stock: 3.75, unit, increment: 0.5 }])
})
