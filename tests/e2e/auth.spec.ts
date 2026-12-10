import { expect, test, type Page } from '@playwright/test'
import { expectAccessible, expectNoOverflow } from './a11y'

function randomMobile(): string {
  const head = 6 + Math.floor(Math.random() * 4)
  const tail = String(Math.floor(Math.random() * 1_000_000_000)).padStart(9, '0')
  return `${head}${tail}`
}

async function signUp(
  page: Page,
  o: { name: string; phone: string; password: string; username?: string; address?: string },
) {
  await page.goto('/signup')
  await page.getByLabel(/^Username/).fill(o.username ?? `p${randomMobile()}`)
  await page.getByLabel('Name', { exact: true }).fill(o.name)
  await page.getByLabel('Mobile number').fill(o.phone)
  await page.getByLabel('Password').fill(o.password)
  if (o.address !== undefined) {
    await page.getByLabel('Address (optional)').fill(o.address)
  }
  await page.getByRole('button', { name: 'Sign up' }).click()
}

async function logIn(page: Page, identifier: string, password: string) {
  await page.goto('/login')
  await page.getByLabel('Username or mobile number').fill(identifier)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Log in' }).click()
}

test('sign up with loose phone, see no-group message, log out, log in with another format', async ({ page }) => {
  const digits = randomMobile()
  const loose = `${digits.slice(0, 5)} ${digits.slice(5)}`
  await signUp(page, { name: 'Priya Nair', phone: loose, password: 'secret-123', address: '12 Lake Road' })
  await expect(page).toHaveURL('/')
  await expect(page.getByText('Priya Nair').first()).toBeVisible()
  await expect(page.getByText("You'll be able to order once we've added you to a group.")).toBeVisible()

  await page.getByRole('button', { name: 'Log out' }).click()
  await expect(page).toHaveURL(/\/login$/)

  await logIn(page, `+91 ${digits.slice(0, 5)}-${digits.slice(5)}`, 'secret-123')
  await expect(page).toHaveURL('/')
  await expect(page.getByText("You'll be able to order once we've added you to a group.")).toBeVisible()
})

test('sign up with a username, then log in with it in any case', async ({ page }) => {
  const digits = randomMobile()
  const username = `asha.${digits}`
  await signUp(page, { name: 'Asha Menon', username: `  Asha.${digits} `, phone: digits, password: 'secret-123' })
  await expect(page).toHaveURL('/')
  await page.getByRole('button', { name: 'Log out' }).click()
  await expect(page).toHaveURL(/\/login$/)

  await logIn(page, username.toUpperCase(), 'secret-123')
  await expect(page).toHaveURL('/')
  await expect(page.getByText('Asha Menon').first()).toBeVisible()
  await page.getByRole('button', { name: 'Log out' }).click()
  await expect(page).toHaveURL(/\/login$/)

  await logIn(page, username, 'not-the-password')
  await expect(page.getByRole('alert')).toHaveText('Wrong username, mobile number or password')

  await signUp(page, { name: 'Second Asha', username, phone: randomMobile(), password: 'secret-123' })
  await expect(page.getByRole('alert')).toHaveText('That username is already taken')
})

test('sign up works without an address', async ({ page }) => {
  const digits = randomMobile()
  await signUp(page, { name: 'Kiran Das', phone: `0${digits}`, password: 'secret-123' })
  await expect(page).toHaveURL('/')
  await expect(page.getByText("You'll be able to order once we've added you to a group.")).toBeVisible()
})

test('wrong password shows an error', async ({ page }) => {
  await logIn(page, '9000000002', 'not-the-password')
  await expect(page.getByRole('alert')).toHaveText('Wrong username, mobile number or password')
  await expect(page).toHaveURL(/\/login$/)
})

test('taken phone is refused on sign up, even in another format', async ({ page }) => {
  await signUp(page, { name: 'Someone', phone: '+91 90000-00002', password: 'secret-123' })
  await expect(page.getByRole('alert')).toHaveText('An account with this number already exists')
  await expect(page).toHaveURL(/\/signup$/)
})

test('sign up and login validate before calling the server', async ({ page }) => {
  await signUp(page, { name: 'X', phone: '12345', password: 'secret-123' })
  await expect(page.getByRole('alert')).toHaveText('Enter a 10-digit mobile number')

  await signUp(page, { name: 'X', phone: '9876543210', password: '123' })
  await expect(page.getByRole('alert')).toContainText('at least 6 characters')

  await signUp(page, { name: '   ', phone: '9876543210', password: 'secret-123' })
  await expect(page.getByRole('alert')).toHaveText('Please enter your name')

  await signUp(page, { name: 'X', username: '9876543210', phone: '9876543210', password: 'secret-123' })
  await expect(page.getByRole('alert')).toContainText('at least one letter')

  await logIn(page, '5876543210', 'secret-123')
  await expect(page.getByRole('alert')).toHaveText('Enter your username or 10-digit mobile number')
})

test('login and sign-up screens have input attributes, no overflow and pass axe at 390x844', async ({ page }) => {
  await page.goto('/login')
  await expect(page.getByLabel('Username or mobile number')).toHaveAttribute('autocomplete', 'username')
  await expectNoOverflow(page)
  await expectAccessible(page)

  await page.goto('/signup')
  await expect(page.getByLabel('Mobile number')).toHaveAttribute('inputmode', 'tel')
  await expect(page.getByLabel('Mobile number')).toHaveAttribute('autocomplete', 'tel')
  await expectNoOverflow(page)
  await expectAccessible(page)
})

test('if the account cannot be loaded, Retry loads it', async ({ page }) => {
  await logIn(page, '9000000002', 'test-pass-1')
  await expect(page.getByRole('heading', { name: 'Products' })).toBeVisible()
  let failing = true
  await page.route(/\/rest\/v1\/profiles\?/, (route) =>
    failing
      ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"boom"}' })
      : route.continue(),
  )
  await page.reload()
  await expect(page.getByRole('alert')).toHaveText('We could not load your account. Please try again.')
  failing = false
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('heading', { name: 'Products' })).toBeVisible()
})

test('resident visiting /admin is sent to /', async ({ page }) => {
  await logIn(page, '9000000002', 'test-pass-1')
  await expect(page).toHaveURL('/')
  await page.goto('/admin/orders')
  await expect(page).toHaveURL('/')
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible()
})

test('logged-out visitor is sent to log in', async ({ page }) => {
  await page.goto('/orders')
  await expect(page).toHaveURL(/\/login$/)
})

test('admin lands on /admin/orders', async ({ page }) => {
  await logIn(page, '9000000001', 'test-pass-1')
  await expect(page).toHaveURL('/admin/orders')
})

for (const path of ['/login', '/signup']) {
  test(`${path}: white page with the bird, the name, the caption and no marketing text`, async ({ page }) => {
    await page.goto(path)
    await expect(page.locator('img[src="/logo-large.webp"]')).toBeVisible()
    await expect(page.getByText('Zypher', { exact: true })).toBeVisible()
    await expect(page.getByText('We grow good food', { exact: true })).toBeVisible()
    for (const gone of ['Direct from the farm', 'Organic harvests', 'Farmer-direct sourcing', 'Simple offline payment']) {
      await expect(page.getByText(gone)).toHaveCount(0)
    }
    await expect(page.getByRole('main')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    await expectNoOverflow(page)
    await expectAccessible(page)
    await page.screenshot({ path: `test-results/screens/landing${path.replace('/', '-')}-390.png`, fullPage: true })
    await page.setViewportSize({ width: 1280, height: 800 })
    await expectNoOverflow(page)
    await page.screenshot({ path: `test-results/screens/landing${path.replace('/', '-')}-1280.png` })
  })
}
