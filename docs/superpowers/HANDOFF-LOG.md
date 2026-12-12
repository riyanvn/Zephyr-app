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

## 2026-12-09 — Task 6: Admin customers, groups and products

- **What I did:**
  - Replaced `ResidentsPage` / `ResidentDetailPage` with `CustomersPage` / `CustomerDetailPage` (`/admin/customers`, `/admin/customers/:id`) supporting `?needsGroup=1`, inline `"Add to group"` and `"Dismiss"` on new-signup rows, phone edits via `admin-users` (`set_phone`), group membership add/remove, and group names in customer order history.
  - Added `GroupsPage` (`/admin/groups`) and `GroupDetailPage` (`/admin/groups/:id`) with create/rename/delete (enforcing duplicate-name and has-orders guards), member search by name/phone, add/remove members, and per-group price list (add product with price, inline price save, available toggle, remove).
  - Updated `ProductsAdminPage` and `ProductForm` for master products with shared stock, active/archived state (`"This product has orders. Archive it instead."`), group listings summary, and managing group listings from the product edit view.
  - Updated `AdminLayout` with the 6 tabs (`Orders | By group | By product | Products | Customers | Groups`), `Customers` needs-group count badge, and alert banner (`N new customer(s) need a group`).
  - Removed deprecated `Product` type from `src/features/shop/products.ts` and updated `tests/e2e/admin-manage.spec.ts` (including axe-core and 390x844 overflow checks).
- **Tests run:**
  - `npm run test:unit` — 5 files, 76 passed
  - `npm run test:db` — 8 files, 252 passed
  - `npm run test:emulator` — 1 file, 36 passed
  - `npm run test:e2e` — 35 passed (0 failed across `admin-manage`, `admin-orders`, `auth`, `mobile-shop`, `shop`, `pwa`)
  - `npm run build` — passed
  - `npm run lint` — passed (`oxlint`: 0 warnings, 0 errors)

## 2026-12-09 — Task 7: README, backup guard, and dead-code cleanup

- **What I did:**
  - Deleted dead `src/lib/apartments.ts` and removed its `compareApartments` unit test from `tests/unit/helpers.test.ts`.
  - Added `if: github.event.repository.private` to `.github/workflows/backup.yml` (per `ledger-v2.md` ruling) and verified with a new test in `tests/unit/backup-workflow.test.ts`.
  - Rewrote `README.md` for v2 (phone sign-up/login, delivery groups, master products with shared stock and per-group prices, new-customer alert, everyday admin tasks, private-repo backup guard, and v2 go-live checks).
- **Tests run:**
  - `npm run test:unit` — 5 files, 76 passed
  - `npm run test:db` — 8 files, 252 passed
  - `npm run test:emulator` — 1 file, 36 passed
  - `npm run test:e2e` — 35 passed (0 failed)
  - `npm run build` — passed (`tsc -b && vite build`)
  - `npm run lint` — passed (`oxlint`: 0 warnings, 0 errors)

## 2026-12-09 — Final whole-branch review & fix pass

- **Reviewer:** Fresh read-only `research` subagent (`pro`) reviewing `1393afc..c672e53`. Verdict: `With fixes` (0 Critical, 2 Important, 6 Minor, 3 Declined to judge).
- **Important fixes applied (RED → GREEN):**
  1. `supabase/migrations/0003_orders.sql` (`place_order`): locked `public.group_products` `for share` in ascending `product_id` order after `products`, captured `v_names`/`v_prices` in the validation loop, and inserted `order_items` from `unnest(v_ids, v_names, v_prices, v_qtys)` so `orders.total_paise` and `order_items` cannot diverge under Read Committed concurrent `group_products` edits. Verified with `tests/db/concurrency.test.ts` (`serializes with a concurrent group_products price edit so total_paise and order_items always match`).
  2. `src/features/admin/GroupDetailPage.tsx`: rendered `<ErrorNote message={error} />` before the `group === undefined` loading guard so an initial load failure does not stay stuck on `Loading...`. Verified with `tests/e2e/admin-manage.spec.ts` (`group detail: shows an error alert if loading fails instead of endless Loading`).
- **Rulings on Declined-to-judge items:**
  - `Final: Ruling: keep bare /admin path behavior unchanged from v1 (only /admin/* redirects to /admin/orders) — matches v1 design; cost if wrong: navigating directly to bare /admin renders an empty AdminLayout outlet, whereas all UI links and role redirects go to /admin/orders.`
  - `Final: Ruling: real Supabase runtime checks (GoTrue, PostgREST, Storage, Edge runtime, Postgres 17 deployment, HEIC upload) remain deferred to README.md §7 go-live checks per test-environment-addendum.md.`
- **Deferred minors:**
  - `GroupDetailPage.tsx` / `ProductForm.tsx` / `adminApi.ts`: `fetchGroupProducts()` is unsorted so edited listings can reorder in Postgres heap order.
  - `ProductForm.tsx:63`: inline `Save` button inside `ProductListingRow` lacks `aria-label={`Save price in ${groupName}`}`.
  - `GroupDetailPage.tsx` / `ProductForm.tsx`: invalid inline rupee price disables `Save` without a format hint.
  - `ProductForm.tsx:109,147`: editing a group listing reloads `product.stock` without syncing untouched local `stock` draft.
  - `adminApi.ts:116-131`: `deleteProduct` checks `order_items` and deletes `group_products` / `products` across three REST calls rather than one transaction.
  - `GroupDetailPage.tsx`: `fetchGroupMembers` / `fetchGroupProducts` fetch all rows across groups before filtering by `groupId` in JS (would hit `max_rows` 1000 only if total rows across all groups exceed 1000).
- **Final verification after last edit:**
  - `npm run test:unit` — 5 files, 76 passed
  - `npm run test:db` — 8 files, 253 passed
  - `npm run test:emulator` — 1 file, 36 passed
  - `npm run test:e2e` — 36 passed (0 failed)
  - `npm run build` — passed (`tsc -b && vite build`)
  - `npm run lint` — passed (`oxlint`: 0 warnings, 0 errors)


## 2026-12-09 — Zephyr rebrand, UI refresh & live cloud setup

- **What I did:**
  - Provisioned Supabase project `zephyr-website` (`smepawgfikpttapnwmbp`, `ap-south-1`), applied migrations `0001_profiles` through `0006_admin_orders_jsonb`, deployed Edge Function `admin-users` (`v1`, `verify_jwt: true`), verified live sign-up (`9446028420`) and promoted that account to `admin`.
  - Created and connected Cloudflare Pages project `zephyr-website` (`https://zephyr-website-4o5.pages.dev`) to `github` (`riyanvn/Zephyr-app`) on branch `build/order-app` with `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `NODE_VERSION=22`.
  - Rebranded the application to **Zephyr** for direct-from-farmer organic produce:
    - Added semantic Tailwind v4 tokens in `src/index.css` (`--font-display`, warm linen `#FBF9F4`, oat `#F3EEE3`, deep forest `#1B4332`, sage `#E8F0EA`, terracotta `#9A4D26`, charcoal ink `#1C221D`, muted ink `#50574F`).
    - Added botanical leaf + breeze SVG `BrandMark` and updated `APP_NAME = 'Zephyr'`, `index.html`, `vite.config.ts` (`THEME_COLOR = '#1B4332'`, manifest `name`/`short_name`: `'Zephyr'`), `scripts/make-icons.mjs`, and regenerated `public/favicon.svg` + `public/icons/*.png`.
    - Redesigned `AuthShell` (`src/components/Layout.tsx`) into a two-zone editorial farm welcome screen (mobile header strip + desktop farm-direct story panel alongside the auth card) and updated `LoginPage.tsx`, `SignUpPage.tsx`, and `RequireRole.tsx`.
    - Refreshed `ShopNav.tsx`, `ProductsPage.tsx`, `CartPage.tsx`, `MyOrdersPage.tsx`, `statusStyle.ts`, and admin surfaces (`AdminLayout.tsx`, `fields.tsx`, `OrdersPage.tsx`, `ByGroupPage.tsx`, `ByProductPage.tsx`, `ProductsAdminPage.tsx`, `ProductForm.tsx`, `CustomersPage.tsx`, `CustomerDetailPage.tsx`, `GroupsPage.tsx`, `GroupDetailPage.tsx`) preserving zero decorative motion, >= 44px touch targets, WCAG AA contrast, and all existing labels/copy/tests.
    - Updated `tests/e2e/pwa.spec.ts` for `Zephyr` and `#1B4332`, and saved plan at `docs/superpowers/plans/2026-12-09-zephyr-brand-ui.md`.
- **Tests run:**
  - `npm run build` — passed (`tsc -b && vite build`)
  - `npm run lint` — passed (`oxlint`: 0 warnings, 0 errors on 74 files)
  - `npm run test:unit` — 5 files, 76 passed
  - `npm run test:db` — 8 files, 253 passed
  - `npm run test:emulator` — 1 file, 36 passed
  - `npm run test:e2e` — 36 passed (0 failed, including `@axe-core/playwright` and `390x844` overflow checks)

## 2026-12-09 — Live production simulation & PWA update reload fix

- **Live simulation (`https://zephyr-website-4o5.pages.dev` + Supabase `smepawgfikpttapnwmbp`):**
  - Created 3 temporary accounts (`Sim Admin` `9999000001`, `Sim Buyer One` `9999000002`, `Sim Buyer Two` `9999000003`), 2 delivery groups (`Meadow Homes`, `Riverside Colony`), and 2 products (`Heirloom Farm Tomatoes` with real Supabase Storage photo upload at ₹90/₹110, and `Organic Baby Spinach` stock 2 at ₹60).
  - Verified live: `Customers` new-signup badge/banner, `admin-users` Edge Function (`set_phone` `9999000003` -> `9999000004`, `set_password`, `set_active` toggle) with zero 401s, multi-group switcher & cart clearing, shared stock enforcement & cancellation stock return, updated credential login, `Paid` + `Fulfilled` status & `By group` / `By product` totals, deep-link `/orders` reload, and `390x844` mobile layout.
  - Cleaned up all temporary simulation users, orders, groups, and products in Supabase afterwards (leaving only `9446028420` `Riyan`).
- **Glitch found & fixed:**
  - Returning browsers with an older registered Workbox SW initially loaded the previous precached `index.html` after a deploy until a manual refresh. Added a one-time `controllerchange` reload listener in `src/main.tsx` (active only when `navigator.serviceWorker.controller` already existed on load).
- **Tests run after `src/main.tsx` edit:**
  - `npm run build` — passed (`tsc -b && vite build`)
  - `npm run lint` — passed (`oxlint`: 0 warnings, 0 errors on 74 files)
  - `npm run test:unit` — 5 files, 76 passed
  - `npm run test:e2e` — 36 passed (0 failed)

## 2026-12-09 — Admin Excel (.xlsx) export (all & filtered)

- **What I did:**
  - Installed `write-excel-file` (`package.json`, `package-lock.json`) and created `docs/superpowers/plans/2026-12-09-admin-excel-export.md`.
  - Added `src/lib/exportOrders.ts` (`excelFilename`, `buildOrderWorkbook`, `downloadOrdersExcel` via dynamic `import('write-excel-file/browser')` so customer routes pay zero extra bundle weight and Workbox precaches the split chunk).
  - Workbook produces two sheets (`Orders` summary + `Order items` flattened rows) with bold headers, 10-digit mobile numbers kept as strings (`type: String`), numeric INR values (`format: '0.00'`), IST timestamps, status labels, and paid/refunded/refund-due flags.
  - Added `Download filtered (.xlsx)` (exports currently filtered `orders`) and `Download all (.xlsx)` (fetches `fetchAdminOrders(null, null)` unconditionally) buttons in `src/features/admin/AdminLayout.tsx` with `ErrorNote` alerts on fetch errors.
  - Added unit tests (`tests/unit/exportOrders.test.ts`) and E2E verification (`tests/e2e/admin-orders.spec.ts`).
- **Tests run:**
  - `npm run test:unit` — 6 files, 79 passed
  - `npm run test:db` — 8 files, 253 passed
  - `npm run test:emulator` — 1 file, 36 passed
  - `npm run test:e2e` — 37 passed (0 failed)
  - `npm run build` — passed (`tsc -b && vite build`)
  - `npm run lint` — passed (`oxlint`: 0 warnings, 0 errors on 76 files)

## 2026-12-10 — Handoff to Claude for Zypher v3 enhancements

- **User request & rulings confirmed:**
  1. Rebrand `Zephyr` → `Zypher` everywhere and replace logo/PWA icons with attached green barbet bird logo (saved in `docs/superpowers/assets/zypher-logo.jpg`).
  2. Admin can edit item quantities on any order; recalculate total and trigger `Refunded` toggle if paid and reduced/cancelled. **User ruling: do NOT roll modified order quantities back into `products.stock`** (admin updates stock manually if desired).
  3. Products require unit of measurement + increment presets (defaults: `kg` in `0.25` increments, `numbers` in `1` increments; admin can add custom units/increments).
  4. Admin can enter custom dates (defaulting to current date/time if blank) for order creation, status transitions, Paid, Refunded, and quantity edits, tracked for analytics & Excel export.
  5. Sign-up/login with unique `username` or unique 10-digit `phone`. **User ruling: keep 6-character minimum password floor** (Supabase Auth limit).
  6. Display total available stock on customer ordering cards.
  7. Fix `By group` & `By product` showing only 1 order (verified live: DB has orders `#3`, `#4` fulfilled and `#5` pending; `AdminLayout` `includeAll` defaulted to `false`).
  8. Expand Excel export (`Orders`, `Order items`, `Status & edit history`) with customer, username, phone, units, quantities, prices, and all status/payment/refund dates.
- **Live state at handoff (`f896627`):**
  - Migrations `0001`–`0006` applied on live Supabase `smepawgfikpttapnwmbp` with live data (`4` profiles, `4` groups, `3` products, `3` orders, `5` storage objects) — **all v3 SQL changes must use additive migrations `0007+`**.
  - Added `docs/superpowers/plans/2026-12-10-v3-zypher-enhancements.md`, `docs/superpowers/HANDOFF-TO-CLAUDE.md`, and `docs/superpowers/assets/zypher-logo.jpg`.

## 2026-12-10 — Zypher v3: Tasks 1–7 done, live deployment pending

- **What I did (branch `build/order-app`, commits after `6af0ab9`):**
  - Renamed to Zypher; bird illustration as logo, favicon and PWA icons.
  - By group / By product show all orders by default, with a "Pending only" option.
  - Available stock on product cards; units and decimal steps (`0007`), usernames and the `login` Edge Function (`0008`), admin quantity edits, refunds, order/status dates and history (`0009`).
  - Excel export: Orders, Order items, Status & edit history.
- **Tests run (sequentially):** unit 101, database 318, emulator 38, browser 42, `build` and `lint`: all passed.
- **Review:** self-review of the branch; no second reviewer.
- **NOT done — nothing has touched the live system:**
  - `0007`–`0009` are not applied to Supabase `smepawgfikpttapnwmbp`; `login` is not deployed; nothing is pushed to GitHub.
  - Reason: the Supabase connector in this session has no permission for that project.
- **Deploy order (the push auto-deploys the website, so it comes last):**
  1. Back up the live data to a file outside this repository.
  2. Check which migration versions the live project records, then apply `0007`, `0008`, `0009` in order.
  3. Deploy `login` with JWT verification off (`supabase/config.jsonc`). `admin-users` is unchanged.
  4. Check the existing profiles (note the usernames given to them) and orders `#3`–`#5`.
  5. `git push github build/order-app`, then check the live site.
  - Between steps 2 and 5 the old website cannot create new accounts (no username field), so do them together.
- **Worth knowing:**
  - Existing products become "numbers" in steps of 1 until edited.
  - Username logins all reach Supabase Auth from the function's address, so they likely share one rate limit; mobile-number login is not affected.

## 2026-12-10 — Zypher v3 deployed to live

- **Fix first:** an admin can now set an order line to `0` (item ran out). The line stays on the order at ₹0, the total drops, a paid order shows a refund due, and stock is not changed.
- **Tests run (sequentially):** unit 101, database 318, emulator 38, browser 42, `build` and `lint`: all passed.
- **Backup:** copies of the data tables as they were before the change are in schema `backup_before_v3` of the live database (row level security on, no `anon`/`authenticated` access). Drop it only when the owner says so.
- **Applied:** `0007`, `0008`, `0009`. Live functions, columns and constraints match the tested local database.
- **Deployed:** Edge Function `login` (JWT verification off). `admin-users` unchanged.
- **Checked on live:** existing accounts have usernames; the three orders keep their status, totals, lines and payments, and have history entries; stock unchanged; `login` answers an unknown username with 401.
- **Security advisors:** only expected notices (the backup tables have no policies; the app's `security definer` functions are callable by design and check roles inside). Leaked-password protection is off in Auth settings, as before.
- **Pushed and live:** `build/order-app` is on GitHub (`1fec457`); the Cloudflare Pages site serves the new build (Zypher login and sign-up pages checked, no console errors). A browser that had the old site open shows it once more until the offline cache updates.
- **Not checked on live:** signing in with a real account and placing or editing an order (no real passwords were used).

## 2026-12-10 — Totals, By customer, order dates, white landing page

- **What changed:**
  - **By product** shows the price of each product's orders and a total for all of them; each buyer line shows its amount. Cancelled orders are not counted.
  - **By customer** view: orders under each customer with a total, mirroring **By group**; the filters apply.
  - Marking an order Paid, Refunded, Fulfilled or Cancelled asks for the date first (today unless changed). **Order dates** under each order lists all five dates and lets the admin correct those that have happened. Quantity edits are now always recorded at the time they are made.
  - Log in and sign up: white page, bird, "We grow good food"; other marketing text removed.
- **Database:** new `0010_edit_action_dates.sql` adds `admin_set_order_date`; no existing data changes.
- **Tests run (sequentially):** unit 104, database 324, emulator 38, browser 45, `build` and `lint`: all passed.
- **Deployed 2026-12-10:** `0010` applied to Supabase `smepawgfikpttapnwmbp` (function body and grants match the tested file; no data changed); pushed through `738af7a`; the live site serves the new build.
- **Added at deploy time:** "Zypher" is shown under the bird, above the caption (unit 104, browser 45, `build`, `lint`: passed).
- **Not checked on live:** the signed-in admin screens (no real passwords were used).

## 2026-12-10 — Logo colours, cancelled orders apart, editing in grouped views

- **What changed:**
  - Site colours now follow the bird: leaf green buttons and links, lime-tinted backgrounds, foot-brown focus ring; app theme colour `#2F6B12`.
  - **By group** and **By customer** show the same editable order card as **Orders**.
  - Cancelled orders are hidden by default in every order list (admin views, a customer's history, and the customer's own **Your orders**). **Show cancelled orders** lists them under their own heading. Admin screens flag a hidden cancelled order that still needs a refund. **Download filtered** follows the screen; **Download all** still includes everything.
- **Database:** no schema change.
- **Tests run (sequentially):** unit 105, database 324, emulator 38, browser 47, `build` and `lint`: all passed.
- **Deployed 2026-12-10:** pushed `d69cabf`; the live site at the existing address serves the new build.
- **Data change on live (owner's request):** the three cancelled orders (ids 3, 4, 5; none paid) were deleted. Copies of their rows are in schema `backup_cancelled_2026_12_10` (row level security on, no `anon`/`authenticated` access). Drop it only when the owner says so. The other 11 orders and all products are unchanged (checksums compared before and after).
- **Not checked on live:** the signed-in screens (no real passwords were used).
- **Not yet done:** a correctly spelled web address (the owner will set up a new Cloudflare Pages project).

## 2026-12-10 — Month and unpaid quick filters, totals, speed

- **What changed:**
  - Above every order view: a **Month** pick (last 12 months; sets the From and To dates), **Unpaid only** (same as Paid: Not paid), and totals for what is on screen: orders, revenue, still to collect (with the number unpaid). **Month by month** lists the same per month and opens a month when tapped. Cancelled orders count for nothing.
  - Speed: order cards no longer redraw when the list is filtered or searched; search typing is deferred; product photos load only when scrolled to, and new uploads are resized to 600px (were 1200px; existing photos unchanged, up to 250 KB each); header logo is 12 KB (was 80 KB); the two 512px install icons are no longer in the offline cache.
- **Checked, no change needed:** database in `ap-south-1` (Mumbai); app script 84 KB compressed; order tables have indexes on their foreign keys.
- **Database:** no schema change.
- **Tests run (sequentially):** unit 111, database 324, emulator 38, browser 48, `tsc -b` and `lint`: all passed. The product photo test now expects 600px.
- **Not yet done:** deployment.

## 2026-12-10 — Confirm and delete orders

- **What changed:**
  - **Confirm order** on pending orders (admin). The customer's **Your orders** shows **Waiting for confirmation**, then **Order confirmed**. Confirming locks nothing and cannot be undone from the app.
  - **Delete order** (admin), with a second tap to confirm. Deleting never changes product stock (owner's decision); cancel first to return a pending order's items.
- **Database:** new `0011_confirm_and_delete_orders.sql`: `orders.confirmed_at`, `admin_confirm_order`, `admin_delete_order`, table `deleted_orders` (copy of each deleted order; row level security on, no `anon`/`authenticated` access), and `confirmed_at` in `admin_orders` and `my_orders`.
- **Deploy order:** apply `0011` to the live database **before** pushing; the new screens need it.
- **Tests run (sequentially):** unit 111, database 333, emulator 38, browser 49, `tsc -b` and `lint`: all passed.
- **Deployed 2026-12-10:** `0011` applied to the live database (orders, lines, payments and stock compared identical before and after; new table and functions closed to signed-out users); pushed through `59c1bb0`, including the quick filters and speed changes above; the live site serves the new build.
- **Not checked on live:** the signed-in screens (no real passwords were used).

## 2026-12-11 — Admin places orders for customers

- **What changed:** **+ New order** in the admin area: choose a customer (active residents), one of their groups, then quantities of that group's products at that group's prices. The order belongs to the customer, takes stock like their own, and is marked confirmed (judgment call: the admin placing it is the acknowledgement). The app does not record who placed it.
- **Database:** new `0012_admin_place_order.sql`: `place_order`'s rules move unchanged into the internal `place_order_for` (not callable by `anon`/`authenticated`); `place_order` and the new `admin_place_order` both use it.
- **Deploy order:** apply `0012` to the live database **before** pushing; the new screen needs it.
- **Tests run (sequentially):** unit 111, database 345, emulator 38, browser 51, `tsc -b` and `lint`: all passed.
- **Deployed 2026-12-11:** `0012` applied to the live database (orders, lines, payments and stock compared identical before and after; the three functions match the migration file; `place_order_for` closed to signed-in and signed-out users); pushed `3f4d8a5`; the live site serves the new build.
- **Not checked on live:** the signed-in screens, and no order was placed on live.

## 2026-12-11 — Admin-placed orders start unconfirmed; confirmation filter

- **What changed:**
  - An order the admin places for a customer is no longer confirmed automatically (owner's request); it waits for **Confirm order** like any other. Orders placed earlier keep the confirmation they have.
  - New **Confirmation** pick above every order view: All, **Not confirmed** (pending orders still waiting; old fulfilled or cancelled orders are not listed), **Confirmed**. It also counts in the **Filters (n)** number and is reset by **Clear filters**.
- **Database:** new `0013_admin_orders_unconfirmed.sql` replaces `admin_place_order` (no auto-confirm). No data is changed.
- **Deploy order:** apply `0013` to the live database **before** pushing; until then the old behaviour continues, which the new screens tolerate.
- **Tests run (sequentially):** unit 112, database 345, emulator 38, browser 52, `tsc -b` and `lint`: all passed.
- **Deployed 2026-12-12:** `0013` applied to the live database (orders, lines and products compared identical before and after; `admin_place_order` matches the migration file; still open to signed-in users only, `place_order_for` still closed); pushed `872c353`; the live site serves the new build and the login page loads with no errors.
- **Not checked on live:** the signed-in screens, and no order was placed on live.
