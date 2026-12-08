import { defineConfig } from 'vitest/config'

// Add further projects to this array in later tasks. db and emulator share
// the one test database: run them one after the other, never in parallel.
// supabase.ts reads these at import; unit tests never call the network.
const env = { VITE_SUPABASE_URL: 'http://127.0.0.1:54321', VITE_SUPABASE_ANON_KEY: 'test-anon-key' }

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts'],
          exclude: ['tests/e2e/**'],
          environment: 'node',
          env,
        },
      },
      {
        test: {
          name: 'db',
          include: ['tests/db/**/*.test.ts'],
          environment: 'node',
          // Every file resets the one shared test database.
          fileParallelism: false,
          env,
          setupFiles: ['tests/db/setup.ts'],
        },
      },
      {
        test: {
          name: 'emulator',
          include: ['tests/emulator/**/*.test.ts'],
          environment: 'node',
          fileParallelism: false,
          env,
          setupFiles: ['tests/db/setup.ts'],
          testTimeout: 20000,
          hookTimeout: 30000,
        },
      },
    ],
  },
})
