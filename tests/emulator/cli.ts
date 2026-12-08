// `npm run emulator`: resets the test database (shim, migrations, seed) and
// serves the Supabase emulator on port 54321, the port the Supabase CLI uses.
// Playwright starts this as its webServer. The JWT secret is the fixed local
// development secret, so the anon key printed below never changes.
import { closeDb, DATABASE_URL, resetDb } from '../db/helpers'
import { startEmulator } from './server'

const DEV_JWT_SECRET = 'super-secret-jwt-token-with-at-least-32-characters-long'
const PORT = Number(process.env.EMULATOR_PORT ?? 54321)

await resetDb()
await closeDb()
const emu = await startEmulator({ port: PORT, databaseUrl: DATABASE_URL, jwtSecret: DEV_JWT_SECRET })
console.log(`Supabase emulator ready`)
console.log(`  url:      ${emu.url}`)
console.log(`  anon key: ${emu.anonKey}`)

const stop = () => {
  emu.stop().then(
    () => process.exit(0),
    () => process.exit(1),
  )
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
