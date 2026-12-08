import { defineConfig } from 'vitest/config'

// Add further projects to this array in later tasks. db and emulator share
// the one test database: run them one after the other, never in parallel.
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts'],
          exclude: ['tests/e2e/**'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'db',
          include: ['tests/db/**/*.test.ts'],
          environment: 'node',
          // Every file resets the one shared test database.
          fileParallelism: false,
          setupFiles: ['tests/db/setup.ts'],
        },
      },
      {
        test: {
          name: 'emulator',
          include: ['tests/emulator/**/*.test.ts'],
          environment: 'node',
          fileParallelism: false,
          setupFiles: ['tests/db/setup.ts'],
          testTimeout: 20000,
          hookTimeout: 30000,
        },
      },
    ],
  },
})
