import { defineConfig } from 'vitest/config'

// Add further projects (db, emulator, ...) to this array in later tasks.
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
    ],
  },
})
