import { afterAll } from 'vitest'
import { closeDb } from './helpers'

afterAll(async () => {
  await closeDb()
})
