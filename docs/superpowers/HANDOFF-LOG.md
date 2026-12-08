# Handoff Log

## 2026-12-09 — Environment & Task 1 verification/fix

- **Context:** Resumed from `github/build/order-app` (`0098e71`, ahead of the zip's `order-app.bundle` which stopped at `e2361c1`). Commit `3f037f5` (`feat(v2): phone accounts`) was already on GitHub with `DONE_WITH_CONCERNS` in `ledger-v2.md`.
- **Environment:** macOS (arm64), Node `v26.13.0`, PostgreSQL 17.12 (`postgresql@17` via Homebrew) initialized at `/Users/riyanpaul/.gemini/antigravity/scratch/pgdata` on port `54322` with trust auth.
- **Changes made:**
  - `supabase/migrations/0001_profiles.sql`: replaced `[[:space:]]` in `public.normalize_phone` with explicit ASCII whitespace `E'[ \\t\\n\\r\\v\\f()-]+'` because macOS `C.UTF-8` POSIX `[[:space:]]` stripped `\u00a0` (NBSP), causing `normalize_phone("98765\u00a043210")` to fail parity with JS `normalizePhone`.
  - `playwright.config.ts`: selected Chrome path by `CHROME_PATH` env or `process.platform === 'darwin'` (`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`, falling back to `/usr/bin/google-chrome` on Linux).
- **Decisions:** Kept `src/lib/apartments.ts` (`compareApartments`) and v1 UI/adminApi calls until Tasks 3-6 replace them, matching `ledger-v2.md`.
- **Tests run (Task 1 completion):**
  - `npm run test:unit` — 5 files, 75 passed
  - `npm run test:db` — 8 files, 221 passed
  - `npm run test:emulator` — 1 file, 37 passed
  - `npm run build` — passed (`tsc -b && vite build`)
  - `npm run lint` — passed (`oxlint`: 0 warnings, 0 errors)
  - `npm run test:e2e` — not run yet (expected red until Tasks 3-6 update UI/admin screens).
