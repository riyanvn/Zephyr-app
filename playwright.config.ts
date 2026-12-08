import { defineConfig } from '@playwright/test'

const ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
const APP_PORT = 5173
const PREVIEW_PORT = 4173
const SUPABASE_ENV = { VITE_SUPABASE_URL: 'http://127.0.0.1:54321', VITE_SUPABASE_ANON_KEY: ANON_KEY }

const CHROME_PATH =
  process.env.CHROME_PATH ??
  (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    : '/usr/bin/google-chrome')

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    headless: true,
    viewport: { width: 390, height: 844 },
    launchOptions: { executablePath: CHROME_PATH, args: ['--no-sandbox'] },
  },
  projects: [
    // Everything except the PWA checks runs against the dev server.
    { name: 'app', testIgnore: 'pwa.spec.ts', use: { baseURL: `http://127.0.0.1:${APP_PORT}` } },
    // The PWA checks need the production build (manifest, service worker).
    { name: 'pwa', testMatch: 'pwa.spec.ts', use: { baseURL: `http://127.0.0.1:${PREVIEW_PORT}` } },
  ],
  webServer: [
    {
      command: 'npm run emulator',
      url: 'http://127.0.0.1:54321/rest/v1/',
      reuseExistingServer: true,
      timeout: 60_000,
    },
    {
      command: `npx vite --host 127.0.0.1 --port ${APP_PORT} --strictPort`,
      url: `http://127.0.0.1:${APP_PORT}`,
      reuseExistingServer: true,
      timeout: 60_000,
      env: SUPABASE_ENV,
    },
    {
      // Builds fresh every run so the test never sees a stale dist.
      command: `npm run build && npx vite preview --host 127.0.0.1 --port ${PREVIEW_PORT} --strictPort`,
      url: `http://127.0.0.1:${PREVIEW_PORT}`,
      reuseExistingServer: false,
      timeout: 180_000,
      env: SUPABASE_ENV,
    },
  ],
})
