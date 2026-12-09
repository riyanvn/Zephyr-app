# Zypher v3 Enhancements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans or superpowers:subagent-driven-development to implement this plan task-by-task. Work on branch `build/order-app` without rewriting history.

**Goal:** Implement the 8 Zypherfarm product, ordering, auth, branding, and Excel export upgrades on top of the live v2 codebase cleanly via additive database migrations (`0007+`).

**Architecture:** Additive SQL migrations (`supabase/migrations/0007_*.sql`, etc.) preserve live data already in Supabase (`smepawgfikpttapnwmbp`: 4 profiles, 4 groups, 3 products, 3 orders, migrations `0001`–`0006` already applied). Business rules remain in Postgres RLS + `security definer` RPCs (`search_path = ''`, single `jsonb` returns for customer endpoints, `for update` locks on `products` in ascending id order).

**Tech Stack:** React 19, TypeScript, Tailwind CSS v4, Vite + `vite-plugin-pwa`, `sharp`, `write-excel-file`, Supabase (Postgres 17, Auth, Storage, Deno Edge Function `admin-users`), Playwright + `@axe-core/playwright`, Vitest.

## Global Constraints & Confirmed User Rulings

1. **Additive migrations only:** Migrations `0001` through `0006` are **already applied to live Supabase (`smepawgfikpttapnwmbp`)**, which now contains live user profiles, groups, products, and orders. **Do NOT edit `0001`–`0006` in place.** Put all schema/function/trigger changes in new migrations (`0007_...`).
2. **Keep 6-character password floor (confirmed by user):** Supabase Auth enforces 6-char minimum; keep `MIN_PASSWORD_LENGTH = 6` in client, DB/trigger/edge checks. Only change login/signup to add unique `username` alongside unique 10-digit `phone`.
3. **Admin order quantity edits NEVER roll stock back into `products.stock` (confirmed by user):** When an admin modifies an order item's quantity (e.g., due to short harvest/stock), adjust only `order_items.quantity`, `orders.total_paise`, and refund state (`refund_due` / `refunded`)—**never** alter `products.stock`. If the admin wants to change `products.stock`, they do it themselves on the Products screen.
4. **Refund toggle on any triggered refund (confirmed by user):** Whenever an order is `paid` and either cancelled OR reduced in price (via admin quantity edit so `total_paise < paid_paise`), a refund is triggered (`refund_due = true`) and the admin must have the `Refunded` (fulfilled/settled) toggle + date entry available.
5. **Preserve existing security & accessibility invariants:** Single `jsonb` customer RPCs, no leakage of `paid`/`refunded`/other groups' prices, visible `<label>`s, `role="alert"` errors, `>= 44 px` touch targets, contrast `>= 4.5:1`, no decorative motion, zero axe serious/critical violations, zero overflow at `390x844`.
6. **Commit convention:** `feat(v3): ...` or `fix(v3): ...`, and keep `docs/superpowers/HANDOFF-LOG.md` updated.

## Review Focus

- **Existing live accounts without `username`:** Migration `0007` must backfill `username` cleanly (e.g., from normalized name or `'user_' || left(id::text, 8)` / `phone`, and `9446028420` -> unique handle) before adding `NOT NULL` + unique index so `db push` succeeds on live Supabase without failing on existing rows.
- **Decimal quantities without float drift:** `numeric(12, 3)` in Postgres (`0.25`, `0.5`, `1.25 kg`); JS UI & `exportOrders.ts` must avoid `0.1 + 0.2 = 0.30000000000000004` (round/format cleanly to increment precision; compute `total_paise = Math.round(qty * price_paise)` matching SQL `round(quantity * price_paise)::int`).
- **Auth email / privacy when logging in by `username`:** Keep `auth.users.email` consistent with `enforce_email_matches_phone` (or update the lookup/trigger cleanly in `0007`) and ensure `admin_set_phone` / `admin_set_username` stays atomic with `admin-users`.
- **Action dates (`created_at` & status/paid/refunded timestamps):** Ensure date-only inputs (`YYYY-MM-DD`) sent by admin default cleanly to `now()` when omitted and convert consistently with IST (`Asia/Kolkata`) without shifting a day off in UTC.
- **`By group` & `By product` completeness:** Ensure multiple orders across multiple products/groups, including `Fulfilled` orders, are visible by default and accurately totaled (fixing item #8).

---

### Task 1: Rebrand `Zephyr` → `Zypher` & Replace Logo with Bird Illustration

**Files:**
- Source asset: `docs/superpowers/assets/zypher-logo.jpg` (copied from user-uploaded green barbet illustration)
- Modify: `scripts/make-icons.mjs`
- Regenerate: `public/logo.png` (or `.webp`/`.png` cropped cleanly with `sharp`), `public/favicon.svg` (or PNG favicon link), `public/icons/icon-192.png`, `public/icons/icon-512.png`, `public/icons/maskable-512.png`, `public/icons/apple-touch-icon.png`
- Modify: `index.html`, `vite.config.ts`, `src/components/Layout.tsx`, `src/features/auth/SignUpPage.tsx`, `src/lib/exportOrders.ts`, `README.md`
- Modify: `tests/e2e/pwa.spec.ts`, `tests/unit/exportOrders.test.ts`

- [ ] **Step 1 (TDD):** Update `tests/e2e/pwa.spec.ts` and `tests/unit/exportOrders.test.ts` to expect `'Zypher'` (`zypher-orders-...`), run and confirm failure.
- [ ] **Step 2:** Update `scripts/make-icons.mjs` to use `docs/superpowers/assets/zypher-logo.jpg`:
  - Generate `public/logo.png` (clean cropped square/rounded-friendly bird image), `public/icons/icon-192.png`, `public/icons/icon-512.png`, `public/icons/maskable-512.png` (centered inside ~60% safe zone on white or soft linen/forest frame so Android maskable crop never clips the beak or tail), `public/icons/apple-touch-icon.png` (180×180), and favicon.
  - Run `node scripts/make-icons.mjs`.
- [ ] **Step 3:** Replace `Zephyr` → `Zypher` everywhere in `src/`, `index.html`, `vite.config.ts`, `exportOrders.ts`, and `README.md`. Update `BrandMark` in `src/components/Layout.tsx` to render `<img src="/logo.png" alt="" ... />`.
- [ ] **Step 4:** Verify `pwa.spec.ts`, `exportOrders.test.ts`, `auth.spec.ts`, `build`, `lint`.

---

### Task 2: Fix `By group` & `By product` Default Order Visibility + Multi-Product Coverage (#8)

**Files:**
- Modify: `src/features/admin/AdminLayout.tsx`
- Modify: `src/features/admin/ByGroupPage.tsx`, `src/features/admin/ByProductPage.tsx` (if status/labels need clarity)
- Modify: `tests/e2e/admin-orders.spec.ts`

- [ ] **Step 1:** Investigate & verify root cause:
  - Live `smepawgfikpttapnwmbp` currently holds orders `#3` (`fulfilled`, 1 item), `#4` (`fulfilled`, 2 items), `#5` (`pending`, 1 item). `AdminLayout.tsx:128` had `includeAll` defaulting to `false`, causing `By group` and `By product` to show only 1 order (`#5`).
- [ ] **Step 2 (TDD):** Update/add test in `tests/e2e/admin-orders.spec.ts` creating multiple orders across multiple products and groups (including `Pending` and `Fulfilled` orders) and asserting both `By group` and `By product` show all active/fulfilled orders by default, with an optional filter toggle (e.g., `"Pending only"` or default `"Include fulfilled and cancelled"` checked by default) and accurate non-cancelled totals. Run to confirm failure.
- [ ] **Step 3:** Update `AdminLayout.tsx` so `includeAll` defaults to `true` (or replace with a clear `"Pending only"` checkbox defaulting to `false` so both pending and fulfilled orders show immediately), verify `admin-orders.spec.ts` passes cleanly.

---

### Task 3: Display Total Available Stock While Ordering (#7)

**Files:**
- Modify: `src/features/shop/ProductsPage.tsx`
- Modify: `tests/e2e/shop.spec.ts`, `tests/e2e/mobile-shop.spec.ts`

- [ ] **Step 1 (TDD):** Add assertions in `tests/e2e/shop.spec.ts` verifying customers see the total available stock (`p.stock` + unit) on product cards on `/` before adding to cart, and `Out of stock` when `p.stock < increment` (or `<= 0`). Run to confirm failure.
- [ ] **Step 2:** Render available stock clearly on every active product card in `ProductsPage.tsx` (e.g., `12 kg available` / `Available: 12`, using tabular-nums and >= 4.5:1 contrast), check `390x844` layout + axe, verify green.

---

### Task 4: Units of Measurement & Increments (`kg` in `0.25` increments, `numbers` in `1` increments + custom creation) (#3)

**Files:**
- Create: `supabase/migrations/0007_units_and_increments.sql`
- Modify: `supabase/seed.sql` (if test fixtures need explicit units/increments, keeping existing defaults valid!)
- Modify: `src/features/shop/products.ts`, `src/features/shop/ProductsPage.tsx`, `src/features/shop/CartPage.tsx`, `src/features/shop/useCart.ts`, `src/features/shop/CartContext.tsx`, `src/features/orders/MyOrdersPage.tsx`
- Modify: `src/features/admin/adminApi.ts`, `src/features/admin/ProductsAdminPage.tsx`, `src/features/admin/ProductForm.tsx`, `src/features/admin/ByProductPage.tsx`, `src/features/admin/ByGroupPage.tsx`, `src/features/admin/OrdersPage.tsx`
- Modify/Create: `src/lib/format.ts`, `src/lib/grouping.ts`, `tests/db/products.test.ts`, `tests/db/orders.test.ts`, `tests/db/admin.test.ts`, `tests/e2e/shop.spec.ts`, `tests/e2e/admin-manage.spec.ts`

- [ ] **Step 1 (Design & Schema in `0007`):**
  - Create `public.unit_presets` (or `public.product_units` + `public.unit_increments` / `{ id, unit, increment_qty }`), seeded with defaults:
    - `unit = 'kg'`, `increment = 0.25`
    - `unit = 'numbers'`, `increment = 1`
    RLS: admin-only read/write (customers see `unit` and `increment` via `group_catalogue()` `jsonb`).
  - Alter `public.products`:
    - `stock` `int` → `numeric(12, 3)` (`check (stock >= 0)`).
    - Add `unit text not null default 'numbers'` (`check (btrim(unit) <> '')`).
    - Add `increment numeric(12, 3) not null default 1` (`check (increment > 0)`).
  - Alter `public.order_items`:
    - `quantity` `int` → `numeric(12, 3)` (`check (quantity > 0)`).
    - Add `unit text not null default 'numbers'`.
  - Update `group_catalogue(p_group_id)` to include `'unit'` and `'increment'` alongside `'stock'` and `'price_paise'`.
  - Update `place_order(p_group_id, p_items)`:
    - Accept positive numeric `quantity` (allowing decimals like `0.25`, `1.5`, up to 3 decimal places).
    - Reject if `mod(quantity, p.increment) <> 0` (`invalid_quantity`), or `quantity > p.stock` (`insufficient_stock`).
    - Compute line total with `round(quantity * gp.price_paise)` summed into `orders.total_paise::int`.
    - Subtract decimal `quantity` from `products.stock`, snapshot `p.unit` into `order_items.unit`.
  - Update `my_orders()` and `admin_orders()` `jsonb` to include `'unit'` on each item.
- [ ] **Step 2 (Admin Product Creation UI):**
  - Require selecting **Unit** and **Increment** when creating a product in `ProductForm.tsx` (defaults offered clearly: `kg` (`0.25`), `numbers` (`1`), plus **+ Add custom unit** / **+ Add custom increment** persisted in `unit_presets`).
  - Allow decimal stock input (`parseStock` supporting up to 3 decimal places, matching DB `numeric(12, 3)`).
- [ ] **Step 3 (Customer Shop & Cart UI):**
  - Display unit alongside price & stock (`₹120.00 / kg · 5 kg available`).
  - Step `+` / `-` buttons and `Add to cart` increment/decrement by `product.increment` (`0.25`, `1`, etc.), and validate manual quantity input as positive multiples of `product.increment` <= `product.stock`.
- [ ] **Step 4 (Tests):** Write failing DB + unit + E2E tests first, implement, verify all pass.

---

### Task 5: Username + Mobile Login (`username` unique alongside `phone`, keep 6-char password floor) (#5)

**Files:**
- Create: `supabase/migrations/0008_usernames.sql`
- Modify: `supabase/functions/admin-users/handler.ts`, `supabase/functions/admin-users/index.ts` (redeploy after testing!)
- Modify: `src/lib/auth.ts`, `src/lib/errors.ts`, `src/features/auth/LoginPage.tsx`, `src/features/auth/SignUpPage.tsx`
- Modify: `src/features/admin/CustomersPage.tsx`, `src/features/admin/CustomerDetailPage.tsx`
- Modify: `tests/db/profiles.test.ts`, `tests/db/accounts.test.ts`, `tests/db/signup.test.ts`, `tests/db/admin-users.test.ts`, `tests/e2e/auth.spec.ts`, `tests/e2e/admin-manage.spec.ts`

- [ ] **Step 1 (Schema & Triggers in `0008`):**
  - Add `username text` column to `public.profiles`, backfill existing rows safely (e.g., for `9446028420` `'riyan'`, fallback `'user_' || replace(left(id::text, 8), '-', '')` if duplicate), enforce lowercase trimmed format (e.g., `^[a-z0-9][a-z0-9._-]{1,29}$`, `check (btrim(username) <> '' and username = lower(btrim(username)))`), unique constraint/index on `lower(btrim(username))`, then `NOT NULL`.
  - Add `public.username_available(p_username text) returns boolean` (`security definer`, granted to `anon, authenticated`).
  - Add `public.resolve_login_email(p_identifier text) returns text` (`security definer`, granted to `anon, authenticated`): normalizes phone if it matches `normalize_phone`, else matches `lower(btrim(username))`; returns matching `<phone>@residents.invalid` (or synthetic unmatchable dummy email like `unknown@residents.invalid` when not found, or wait—check privacy rule: consider migrating `auth.users.email` or keeping `@residents.invalid` consistent with `enforce_email_matches_phone`; document decision in `HANDOFF-LOG.md`!).
  - Update `handle_new_user()` trigger to read/validate `new.raw_user_meta_data ->> 'username'` (`invalid_username`, `username_taken` -> `23505`).
  - Add `admin_set_username(p_user_id uuid, p_username text)` RPC (`not_admin`, `invalid_username`, `username_taken`, `profile_not_found`) and return `username` in `admin_customers()`, `admin_orders()`.
  - Keep `MIN_PASSWORD_LENGTH = 6`.
- [ ] **Step 2 (Auth & Admin UI):**
  - `SignUpPage`: fields **Username**, **Name**, **Mobile number**, **Password** (`At least 6 characters`), **Address (optional)**.
  - `LoginPage`: single identifier field **"Username or mobile number"** + **Password**, calling `resolve_login_email` when input is not a valid 10-digit Indian mobile (or always resolving via RPC cleanly before `signInWithPassword`).
  - `CustomerDetailPage` & `CustomersPage`: display and search by `username` + allow admin to edit `username`.
- [ ] **Step 3 (Tests & Live Redeploy note):** Write failing DB/E2E tests first, run & pass. Remember to deploy updated `admin-users` Edge Function if modified and apply `0008` to remote Supabase.

---

### Task 6: Admin Edit Order Quantities + Refunds + Order/Status Dates (#2 & #4)

**Files:**
- Create: `supabase/migrations/0009_order_edits_and_dates.sql`
- Modify: `src/lib/grouping.ts`, `src/features/admin/adminApi.ts`, `src/features/admin/OrdersPage.tsx`
- Modify: `tests/db/admin.test.ts`, `tests/db/orders.test.ts`, `tests/e2e/admin-orders.spec.ts`

- [ ] **Step 1 (Schema & Date Tracking in `0009`):**
  - Add date tracking columns on `public.orders` / `public.order_admin`:
    - `orders`: `status_changed_at timestamptz not null default now()`, `fulfilled_at timestamptz`, `cancelled_at timestamptz`.
    - `order_admin`: `paid_at timestamptz`, `refunded_at timestamptz`, `paid_paise int not null default 0` (records exact amount paid so reducing order quantity on a paid order sets `refund_due = paid and not refunded and (status = 'cancelled' or total_paise < paid_paise)`!).
  - Create `public.order_events` audit table (`id bigint identity`, `order_id bigint references orders on delete cascade`, `event_type text`, `from_value text`, `to_value text`, `note text`, `event_at timestamptz not null`, `recorded_at timestamptz not null default now()`, `recorded_by uuid references profiles`) with admin-only SELECT RLS. Backfill initial `'created'` / status / paid / refunded events for existing live orders `#3`, `#4`, `#5`.
  - Update `admin_set_status(p_order_id, p_status, p_at timestamptz default null)`: uses `coalesce(p_at, now())` for `status_changed_at`, sets `fulfilled_at` / `cancelled_at`, logs `order_events`, resets `refunded = false` when cancelling a paid order.
  - Update `admin_set_paid(p_order_id, p_paid, p_at timestamptz default null)`: sets `paid_at = coalesce(p_at, now())` when `true` (clears when `false`), sets `paid_paise = o.total_paise` when marked `paid`, logs `order_events`.
  - Update `admin_set_refunded(p_order_id, p_refunded, p_at timestamptz default null)`: allowed whenever `paid = true` AND (`status = 'cancelled'` OR `o.total_paise < a.paid_paise`); sets `refunded_at`, updates `paid_paise` when refund is settled so further reductions can trigger subsequent refunds if needed, logs `order_events`.
  - Add `admin_set_order_created_at(p_order_id bigint, p_created_at timestamptz)`: updates `orders.created_at` and logs `order_events`.
  - Add `admin_set_order_item_quantity(p_order_item_id bigint, p_quantity numeric, p_at timestamptz default null)`:
    - Requires `is_admin()`, validates `p_quantity > 0` (and optionally `mod(p_quantity, product.increment) = 0`, or allows any positive admin quantity).
    - **CRITICAL RULE:** **Do NOT touch `public.products.stock`** when updating `order_items.quantity`!
    - Recalculates `orders.total_paise = (select sum(round(quantity * unit_price_paise))::int from order_items where order_id = ...)`.
    - If `order_admin.paid` is `true` and `new_total_paise < order_admin.paid_paise`, sets `order_admin.refunded = false` so `refund_due` triggers and the **Refunded** toggle appears!
    - Logs the quantity/price change in `order_events` with `coalesce(p_at, now())`.
  - Update `admin_orders()` `jsonb` to return `username`, `unit` per item (`order_items.id` included so UI can target specific lines), `paid_paise`, `refund_amount_paise`, `status_changed_at`, `fulfilled_at`, `cancelled_at`, `paid_at`, `refunded_at`, and `events` array (`[{ event_type, from_value, to_value, note, event_at }]`).
- [ ] **Step 2 (Admin Orders UI in `OrdersPage.tsx`):**
  - Add an **Order date** editor (`<input type="date">` + Save) and an optional **Change date** input (`<input type="date">`, blank = today) applied to status change, Paid toggle, Refunded toggle, and quantity edits.
  - Add inline quantity edit control on each order item (`OrdersPage.tsx` `OrderCard`) with Save button; show adjusted `total_paise`, paid/refund badge (`Refund due: ₹...` when cancelled while paid OR when `total_paise < paid_paise`), and `Refunded` checkbox whenever a refund is triggered.
- [ ] **Step 3 (Tests):** TDD across `tests/db/admin.test.ts` (specifically asserting `products.stock` is UNCHANGED after `admin_set_order_item_quantity`!) and `tests/e2e/admin-orders.spec.ts` (mobile `390x844` + axe).

---

### Task 7: Upgraded Excel Export (Full History, Status Dates & Activity Sheet)

**Files:**
- Modify: `src/lib/exportOrders.ts`
- Modify: `tests/unit/exportOrders.test.ts`, `tests/e2e/admin-orders.spec.ts`

- [ ] **Step 1 (TDD):** Update `tests/unit/exportOrders.test.ts` and `tests/e2e/admin-orders.spec.ts` to assert:
  - Workbook has 3 clean tabs:
    1. **`Orders`:** `Order #`, `Order date (IST)`, `Group`, `Customer`, `Username`, `Mobile number` (`String`), `Items`, `Total (INR)`, `Paid (INR)`, `Refund amount (INR)`, `Status`, `Status changed date`, `Fulfilled date`, `Cancelled date`, `Paid`, `Paid date`, `Refund due`, `Refunded`, `Refunded date`.
    2. **`Order items`:** `Order #`, `Order date (IST)`, `Group`, `Customer`, `Username`, `Mobile number`, `Status`, `Product`, `Unit`, `Quantity` (`Number`), `Unit price (INR)`, `Line total (INR)`.
    3. **`Status & edit history`:** flattened rows from `order.events` (`Order #`, `Customer`, `Group`, `Event`, `From`, `To`, `Details`, `Event date (IST)`), giving complete analytical auditability for every order creation, quantity edit, status change, payment, and refund!
- [ ] **Step 2:** Implement in `src/lib/exportOrders.ts`, keep both **Download filtered (.xlsx)** and **Download all (.xlsx)** working seamlessly, verify unit + E2E tests pass.

---

### Task 8: Full Verification, Live Migration & Deployment

- [ ] Run sequentially (never in parallel because suites share local Postgres 54322):
  1. `npm run test:unit`
  2. `npm run test:db`
  3. `npm run test:emulator`
  4. `npm run test:e2e`
  5. `npm run build`
  6. `npm run lint` (`oxlint`, 0 warnings, 0 errors)
- [ ] Review full diff on `build/order-app` against all 8 requirements.
- [ ] Apply new migrations (`0007`–`0009`) to live Supabase (`smepawgfikpttapnwmbp`), redeploy `admin-users` Edge Function if updated, verify existing live rows (`9446028420`, orders `#3`–`#5`) migrated cleanly, push `build/order-app` to GitHub, and verify live Cloudflare Pages deployment.
- [ ] Update `docs/superpowers/HANDOFF-LOG.md` and `order-app.bundle`.
