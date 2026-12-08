import { expect, test } from '@playwright/test'

// Runs against `vite preview` of the production build (see the "pwa" project
// in playwright.config.ts), because the manifest and service worker only
// exist in a built app.

test('manifest is installable: standalone, name, both icon sizes, maskable', async ({ request }) => {
  const res = await request.get('/manifest.webmanifest')
  expect(res.ok()).toBe(true)
  const m = await res.json()
  expect(m.display).toBe('standalone')
  expect(m.name).toBe('Zephyr')
  expect(m.short_name).toBe('Zephyr')
  expect(m.start_url).toBe('/')
  const sizes = m.icons.map((i: { sizes: string }) => i.sizes)
  expect(sizes).toContain('192x192')
  expect(sizes).toContain('512x512')
  expect(m.icons.some((i: { purpose?: string }) => i.purpose === 'maskable')).toBe(true)
  for (const icon of m.icons) {
    const r = await request.get(icon.src)
    expect(r.ok(), icon.src).toBe(true)
    expect(r.headers()['content-type']).toContain('image/png')
  }
})

test('page head has the iPhone and theme tags', async ({ page }) => {
  await page.goto('/login')
  await expect(page).toHaveTitle(/Zephyr/)
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(1)
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#1B4332')
  await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute('content', 'yes')
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute('href', /apple-touch-icon\.png$/)
})

test('deep link /orders loads the app and shows the login page when logged out', async ({ page }) => {
  await page.goto('/orders')
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible()
})

test('service worker is served and has no runtime caching of API calls', async ({ request }) => {
  const res = await request.get('/sw.js')
  expect(res.ok()).toBe(true)
  expect(res.headers()['content-type']).toContain('javascript')
  const sw = await res.text()
  expect(sw).toContain('precacheAndRoute')
  expect(sw).not.toContain('supabase')
  // Only precached static files; no runtime strategies for other requests.
  expect(sw).not.toMatch(/NetworkFirst|StaleWhileRevalidate|CacheFirst/)
})
