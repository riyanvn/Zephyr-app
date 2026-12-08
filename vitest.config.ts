import { defineConfig } from 'vitest/config'

// Add further projects (emulator, ...) to this array in later tasks.
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts'],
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
    ],
  },
})
