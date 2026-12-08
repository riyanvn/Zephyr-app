import { expect, test, type Page } from '@playwright/test'

const suffix = () => Math.random().toString(36).slice(2, 8)

async function signUp(page: Page, o: { username: string; password: string; name: string; apartment: string }) {
  await page.goto('/signup')
  await page.getByLabel('Your name').fill(o.name)
  await page.getByLabel('Apartment').fill(o.apartment)
  await page.getByLabel('Username').fill(o.username)
  await page.getByLabel('Password').fill(o.password)
  await page.getByRole('button', { name: 'Sign up' }).click()
}

async function logIn(page: Page, username: string, password: string) {
  await page.goto('/login')
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Log in' }).click()
}

test('sign up, log out, log in with different case', async ({ page }) => {
  const username = `new_${suffix()}`
  await signUp(page, { username, password: 'secret-123', name: 'Priya Nair', apartment: '3 c' })
  await expect(page).toHaveURL('/')
  await expect(page.getByText('Priya Nair').first()).toBeVisible()

  await page.getByRole('button', { name: 'Log out' }).click()
  await expect(page).toHaveURL(/\/login$/)

  await logIn(page, username.toUpperCase(), 'secret-123')
  await expect(page).toHaveURL('/')
  await expect(page.getByText('Priya Nair').first()).toBeVisible()
})

test('wrong password shows an error', async ({ page }) => {
  await logIn(page, 'meera', 'not-the-password')
  await expect(page.getByRole('alert')).toHaveText('Wrong username or password')
  await expect(page).toHaveURL(/\/login$/)
})

test('taken username is refused on sign up, even in a different case', async ({ page }) => {
  await signUp(page, { username: ' Meera ', password: 'secret-123', name: 'Someone', apartment: '1A' })
  await expect(page.getByRole('alert')).toHaveText('That username is taken')
  await expect(page).toHaveURL(/\/signup$/)
})

test('sign up validates before calling the server', async ({ page }) => {
  await signUp(page, { username: 'a!', password: 'secret-123', name: 'X', apartment: '1A' })
  await expect(page.getByRole('alert')).toContainText('Username must be 3 to 20')
  await signUp(page, { username: `ok_${suffix()}`, password: '123', name: 'X', apartment: '1A' })
  await expect(page.getByRole('alert')).toContainText('at least 6 characters')
  // The server strips spaces and hyphens, so "-" is no apartment at all.
  await signUp(page, { username: `ok_${suffix()}`, password: 'secret-123', name: 'X', apartment: ' - ' })
  await expect(page.getByRole('alert')).toHaveText('Please enter your apartment')
})

test('if the account cannot be loaded, Retry loads it', async ({ page }) => {
  await logIn(page, 'meera', 'test-pass-1')
  await expect(page.getByRole('heading', { name: 'Products' })).toBeVisible()
  let failing = true
  await page.route(/\/rest\/v1\/profiles\?/, (route) => (failing ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"boom"}' }) : route.continue()))
  await page.reload()
  await expect(page.getByRole('alert')).toHaveText('We could not load your account. Please try again.')
  failing = false
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('heading', { name: 'Products' })).toBeVisible()
})

test('resident visiting /admin is sent to /', async ({ page }) => {
  await logIn(page, 'meera', 'test-pass-1')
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
  await logIn(page, 'admin', 'test-pass-1')
  await expect(page).toHaveURL('/admin/orders')
})
