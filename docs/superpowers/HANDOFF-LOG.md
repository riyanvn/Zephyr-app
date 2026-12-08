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

## 2026-12-09 — Task 5: Admin orders views

- **What I did:**
  - Updated `src/lib/grouping.ts` (`AdminOrder` with `phone`, `group_id`, `group_name`; `filterOrders` with `groupId` and name/phone search; replaced `groupByApartment` with `groupByGroup`; updated `groupByProduct` with `byGroup` quantities and `phone`, `groupName`, `unitPricePaise` per buyer).
  - Replaced `src/features/admin/ByApartmentPage.tsx` with `src/features/admin/ByGroupPage.tsx` and updated `/admin/by-group` in `src/App.tsx`.
  - Updated `src/features/admin/ByProductPage.tsx`, `OrdersPage.tsx`, and `AdminLayout.tsx` (`By group` tab, `Search name or phone`, `Group` and `Customer` filters, `Fulfilled` status option, `"Include fulfilled and cancelled"` toggle, `text-stone-600` contrast).
  - Updated `tests/unit/grouping.test.ts` and `tests/e2e/admin-orders.spec.ts` (including axe-core and 390x844 overflow checks).
- **Tests run:**
  - `npm run test:unit` — 5 files, 76 passed
  - `npx playwright test tests/e2e/admin-orders.spec.ts` — 7 passed (0 failed)
  - `npm run build` — passed
  - `npm run lint` — passed (`oxlint`: 0 warnings, 0 errors)

## 2026-12-09 — Task 3: Sign-up, login and session screens

- **What I did:**
  - Installed `@axe-core/playwright` (`devDependencies`) and added `tests/e2e/a11y.ts` (`expectAccessible`, `expectNoOverflow`).
  - Updated `src/features/auth/LoginPage.tsx` and `SignUpPage.tsx` to use phone fields (`Name`, `Mobile number`, `Password`, `Address (optional)`) with `type="tel"`, `inputMode="tel"`, `autoComplete="tel"`, and `noValidate` so validation messages render in `ErrorNote` (`role="alert"`).
  - Updated `src/components/Layout.tsx` (`AuthShell` wrapped in `<main>`, darkened muted text from `text-stone-500` to `text-stone-600` for WCAG AA contrast).
  - Updated `src/features/shop/ProductsPage.tsx` to check `my_groups()` and show `"You'll be able to order once we've added you to a group."` when a signed-in customer belongs to no groups.
  - Updated `tests/e2e/auth.spec.ts` for phone sign-up/login, no-group state, axe-core checks, and 390x844 overflow checks.
- **Tests run:**
  - `npx playwright test tests/e2e/auth.spec.ts` — 10 passed (0 failed)
  - `npm run build` — passed
  - `npm run lint` — passed (`oxlint`: 0 warnings, 0 errors)

## 2026-12-09 — Task 5: Admin orders views

- **What I did:**
  - Updated `src/lib/grouping.ts` (`AdminOrder` with `phone`, `group_id`, `group_name`; `filterOrders` with `groupId` and name/phone search; replaced `groupByApartment` with `groupByGroup`; updated `groupByProduct` with `byGroup` quantities and `phone`, `groupName`, `unitPricePaise` per buyer).
  - Replaced `src/features/admin/ByApartmentPage.tsx` with `src/features/admin/ByGroupPage.tsx` and updated `/admin/by-group` in `src/App.tsx`.
  - Updated `src/features/admin/ByProductPage.tsx`, `OrdersPage.tsx`, and `AdminLayout.tsx` (`By group` tab, `Search name or phone`, `Group` and `Customer` filters, `Fulfilled` status option, `"Include fulfilled and cancelled"` toggle, `text-stone-600` contrast).
  - Updated `tests/unit/grouping.test.ts` and `tests/e2e/admin-orders.spec.ts` (including axe-core and 390x844 overflow checks).
- **Tests run:**
  - `npm run test:unit` — 5 files, 76 passed
  - `npx playwright test tests/e2e/admin-orders.spec.ts` — 7 passed (0 failed)
  - `npm run build` — passed
  - `npm run lint` — passed (`oxlint`: 0 warnings, 0 errors)
  - Remaining e2e specs (`shop`, `mobile-shop`, `admin-orders`, `admin-manage`) still target v1 UI until Tasks 4-6.

## 2026-12-09 — Task 4: Customer shopping and orders

- **What I did:**
  - Added `not_in_group` mapping to `src/lib/errors.ts` and updated `OrderStatus` / `STATUS_STYLE` / `STATUS_LABEL` (`fulfilled` instead of `completed`).
  - Replaced `src/features/shop/products.ts` with `fetchMyGroups()` (`my_groups`) and `fetchGroupCatalogue(groupId)` (`group_catalogue`). (Kept deprecated `Product` type temporarily until Task 6 updates admin product screens.)
  - Updated `CartContext` / `useCart` to store `{ userId, groupId, lines }` under `cart-v2`, remember the last group per user under `last-group-v2`, and clear `lines` on group switch.
  - Updated `ProductsPage` with the `Delivery group` switcher when `groups.length > 1`, inline confirmation `"Switch group? Your cart will be emptied."` when switching with items in the cart, and no switcher when in one group.
  - Updated `CartPage` to display the ordering group and call `place_order(p_group_id, p_items)`.
  - Updated `MyOrdersPage` to display `group_name`, `Fulfilled` status, and `"Cancel this order? If you've already paid, we'll arrange your refund."` on pending orders.
  - Updated `tests/unit/errors.test.ts`, `tests/unit/grouping.test.ts`, `tests/e2e/shop.spec.ts`, and `tests/e2e/mobile-shop.spec.ts` (including axe-core and 390x844 overflow checks).
- **Tests run:**
  - `npm run test:unit` — 5 files, 76 passed
  - `npm run test:db` — 8 files, 252 passed
  - `npm run test:emulator` — 1 file, 36 passed
  - `npx playwright test tests/e2e/auth.spec.ts tests/e2e/shop.spec.ts tests/e2e/mobile-shop.spec.ts` — 18 passed (0 failed)
  - `npm run build` — passed
  - `npm run lint` — passed (`oxlint`: 0 warnings, 0 errors)

## 2026-12-09 — Task 5: Admin orders views

- **What I did:**
  - Updated `src/lib/grouping.ts` (`AdminOrder` with `phone`, `group_id`, `group_name`; `filterOrders` with `groupId` and name/phone search; replaced `groupByApartment` with `groupByGroup`; updated `groupByProduct` with `byGroup` quantities and `phone`, `groupName`, `unitPricePaise` per buyer).
  - Replaced `src/features/admin/ByApartmentPage.tsx` with `src/features/admin/ByGroupPage.tsx` and updated `/admin/by-group` in `src/App.tsx`.
  - Updated `src/features/admin/ByProductPage.tsx`, `OrdersPage.tsx`, and `AdminLayout.tsx` (`By group` tab, `Search name or phone`, `Group` and `Customer` filters, `Fulfilled` status option, `"Include fulfilled and cancelled"` toggle, `text-stone-600` contrast).
  - Updated `tests/unit/grouping.test.ts` and `tests/e2e/admin-orders.spec.ts` (including axe-core and 390x844 overflow checks).
- **Tests run:**
  - `npm run test:unit` — 5 files, 76 passed
  - `npx playwright test tests/e2e/admin-orders.spec.ts` — 7 passed (0 failed)
  - `npm run build` — passed
  - `npm run lint` — passed (`oxlint`: 0 warnings, 0 errors)
  - `npm run test:e2e` — not run yet (expected red until Tasks 3-6 update UI/admin screens).

## 2026-12-09 — Task 2: Groups, master products, listings, orders (database)

- **What I did:**
  - Rewrote `supabase/migrations/0002_products.sql`, `0003_orders.sql`, `0004_admin.sql`, `0006_admin_orders_jsonb.sql`, and `supabase/seed.sql` in place for v2.
  - Added `groups`, `group_members`, and `group_products` with admin-only RLS (`products` also made admin-only; `group_members` writable only via `admin_add_member` / `admin_remove_member` so `signup_dismissed` stays consistent).
  - Replaced customer product/order access with single-`jsonb` `security definer` RPCs: `my_groups()`, `group_catalogue(p_group_id)`, and `my_orders()`.
  - Updated `place_order(p_group_id, p_items)` to require group membership, read prices from `group_products`, and lock/subtract shared stock on `products`.
  - Updated `cancel_my_order(p_order_id)` to allow cancelling any pending order (paid or unpaid), even after group removal, while keeping lock order (`orders` -> `order_admin` -> `products`).
  - Updated `admin_set_status` to `'pending' | 'fulfilled' | 'cancelled'`, added `admin_customers()`, `admin_dismiss_signup()`, `admin_add_member()`, `admin_remove_member()`, and added `group_id`/`group_name` to `admin_orders()`.
  - Updated `tests/db/*`, `tests/db/helpers.ts` (`SEED_GROUPS`, `SEED_PRODUCTS`), and `tests/emulator/emulator.test.ts`.
- **Tests run:**
  - `npm run test:db` — 8 files, 252 passed
  - `npm run test:emulator` — 1 file, 36 passed
  - `npm run test:unit` — 5 files, 75 passed
  - `npm run build` — passed (`tsc -b && vite build`)
  - `npm run lint` — passed (`oxlint`: 0 warnings, 0 errors)

## 2026-12-09 — Task 5: Admin orders views

- **What I did:**
  - Updated `src/lib/grouping.ts` (`AdminOrder` with `phone`, `group_id`, `group_name`; `filterOrders` with `groupId` and name/phone search; replaced `groupByApartment` with `groupByGroup`; updated `groupByProduct` with `byGroup` quantities and `phone`, `groupName`, `unitPricePaise` per buyer).
  - Replaced `src/features/admin/ByApartmentPage.tsx` with `src/features/admin/ByGroupPage.tsx` and updated `/admin/by-group` in `src/App.tsx`.
  - Updated `src/features/admin/ByProductPage.tsx`, `OrdersPage.tsx`, and `AdminLayout.tsx` (`By group` tab, `Search name or phone`, `Group` and `Customer` filters, `Fulfilled` status option, `"Include fulfilled and cancelled"` toggle, `text-stone-600` contrast).
  - Updated `tests/unit/grouping.test.ts` and `tests/e2e/admin-orders.spec.ts` (including axe-core and 390x844 overflow checks).
- **Tests run:**
  - `npm run test:unit` — 5 files, 76 passed
  - `npx playwright test tests/e2e/admin-orders.spec.ts` — 7 passed (0 failed)
  - `npm run build` — passed
  - `npm run lint` — passed (`oxlint`: 0 warnings, 0 errors)

## 2026-12-09 — Task 3: Sign-up, login and session screens

- **What I did:**
  - Installed `@axe-core/playwright` (`devDependencies`) and added `tests/e2e/a11y.ts` (`expectAccessible`, `expectNoOverflow`).
  - Updated `src/features/auth/LoginPage.tsx` and `SignUpPage.tsx` to use phone fields (`Name`, `Mobile number`, `Password`, `Address (optional)`) with `type="tel"`, `inputMode="tel"`, `autoComplete="tel"`, and `noValidate` so validation messages render in `ErrorNote` (`role="alert"`).
  - Updated `src/components/Layout.tsx` (`AuthShell` wrapped in `<main>`, darkened muted text from `text-stone-500` to `text-stone-600` for WCAG AA contrast).
  - Updated `src/features/shop/ProductsPage.tsx` to check `my_groups()` and show `"You'll be able to order once we've added you to a group."` when a signed-in customer belongs to no groups.
  - Updated `tests/e2e/auth.spec.ts` for phone sign-up/login, no-group state, axe-core checks, and 390x844 overflow checks.
- **Tests run:**
  - `npx playwright test tests/e2e/auth.spec.ts` — 10 passed (0 failed)
  - `npm run build` — passed
  - `npm run lint` — passed (`oxlint`: 0 warnings, 0 errors)

## 2026-12-09 — Task 5: Admin orders views

- **What I did:**
  - Updated `src/lib/grouping.ts` (`AdminOrder` with `phone`, `group_id`, `group_name`; `filterOrders` with `groupId` and name/phone search; replaced `groupByApartment` with `groupByGroup`; updated `groupByProduct` with `byGroup` quantities and `phone`, `groupName`, `unitPricePaise` per buyer).
  - Replaced `src/features/admin/ByApartmentPage.tsx` with `src/features/admin/ByGroupPage.tsx` and updated `/admin/by-group` in `src/App.tsx`.
  - Updated `src/features/admin/ByProductPage.tsx`, `OrdersPage.tsx`, and `AdminLayout.tsx` (`By group` tab, `Search name or phone`, `Group` and `Customer` filters, `Fulfilled` status option, `"Include fulfilled and cancelled"` toggle, `text-stone-600` contrast).
  - Updated `tests/unit/grouping.test.ts` and `tests/e2e/admin-orders.spec.ts` (including axe-core and 390x844 overflow checks).
- **Tests run:**
  - `npm run test:unit` — 5 files, 76 passed
  - `npx playwright test tests/e2e/admin-orders.spec.ts` — 7 passed (0 failed)
  - `npm run build` — passed
  - `npm run lint` — passed (`oxlint`: 0 warnings, 0 errors)
  - Remaining e2e specs (`shop`, `mobile-shop`, `admin-orders`, `admin-manage`) still target v1 UI until Tasks 4-6.

## 2026-12-09 — Task 4: Customer shopping and orders

- **What I did:**
  - Added `not_in_group` mapping to `src/lib/errors.ts` and updated `OrderStatus` / `STATUS_STYLE` / `STATUS_LABEL` (`fulfilled` instead of `completed`).
  - Replaced `src/features/shop/products.ts` with `fetchMyGroups()` (`my_groups`) and `fetchGroupCatalogue(groupId)` (`group_catalogue`). (Kept deprecated `Product` type temporarily until Task 6 updates admin product screens.)
  - Updated `CartContext` / `useCart` to store `{ userId, groupId, lines }` under `cart-v2`, remember the last group per user under `last-group-v2`, and clear `lines` on group switch.
  - Updated `ProductsPage` with the `Delivery group` switcher when `groups.length > 1`, inline confirmation `"Switch group? Your cart will be emptied."` when switching with items in the cart, and no switcher when in one group.
  - Updated `CartPage` to display the ordering group and call `place_order(p_group_id, p_items)`.
  - Updated `MyOrdersPage` to display `group_name`, `Fulfilled` status, and `"Cancel this order? If you've already paid, we'll arrange your refund."` on pending orders.
  - Updated `tests/unit/errors.test.ts`, `tests/unit/grouping.test.ts`, `tests/e2e/shop.spec.ts`, and `tests/e2e/mobile-shop.spec.ts` (including axe-core and 390x844 overflow checks).
- **Tests run:**
  - `npm run test:unit` — 5 files, 76 passed
  - `npm run test:db` — 8 files, 252 passed
  - `npm run test:emulator` — 1 file, 36 passed
  - `npx playwright test tests/e2e/auth.spec.ts tests/e2e/shop.spec.ts tests/e2e/mobile-shop.spec.ts` — 18 passed (0 failed)
  - `npm run build` — passed
  - `npm run lint` — passed (`oxlint`: 0 warnings, 0 errors)

## 2026-12-09 — Task 5: Admin orders views

- **What I did:**
  - Updated `src/lib/grouping.ts` (`AdminOrder` with `phone`, `group_id`, `group_name`; `filterOrders` with `groupId` and name/phone search; replaced `groupByApartment` with `groupByGroup`; updated `groupByProduct` with `byGroup` quantities and `phone`, `groupName`, `unitPricePaise` per buyer).
  - Replaced `src/features/admin/ByApartmentPage.tsx` with `src/features/admin/ByGroupPage.tsx` and updated `/admin/by-group` in `src/App.tsx`.
  - Updated `src/features/admin/ByProductPage.tsx`, `OrdersPage.tsx`, and `AdminLayout.tsx` (`By group` tab, `Search name or phone`, `Group` and `Customer` filters, `Fulfilled` status option, `"Include fulfilled and cancelled"` toggle, `text-stone-600` contrast).
  - Updated `tests/unit/grouping.test.ts` and `tests/e2e/admin-orders.spec.ts` (including axe-core and 390x844 overflow checks).
- **Tests run:**
  - `npm run test:unit` — 5 files, 76 passed
  - `npx playwright test tests/e2e/admin-orders.spec.ts` — 7 passed (0 failed)
  - `npm run build` — passed
  - `npm run lint` — passed (`oxlint`: 0 warnings, 0 errors)
