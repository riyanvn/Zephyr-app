# Community Order App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An installable web app where ~150 residents of one community sign up with a username, order products and cancel unpaid pending orders, and admins manage orders (by list, apartment and product), payment and refund flags, products, stock and residents.

**Architecture:** A React single-page app (installable PWA) on Cloudflare Pages talks to Supabase. Every business rule (stock, cancellation, privacy of paid/refunded, admin-only actions) lives in Postgres: row-level security plus `security definer` functions. Account changes that need the service key (username, password, active) go through one Edge Function. The browser never holds elevated rights.

**Tech Stack:** Vite, React 19, TypeScript, React Router, Tailwind CSS, `@supabase/supabase-js` v2, `vite-plugin-pwa`; Supabase (Postgres 17, Auth, Storage, Edge Functions on Deno); Vitest (unit and integration), pgTAP via `supabase test db`, Playwright (end-to-end); GitHub Actions (nightly backup).

**Spec:** `docs/superpowers/specs/2026-12-08-order-app-design.md`

## Global Constraints

- Free tiers only: Supabase Free, Cloudflare Pages Free, GitHub Actions on a private repo. Never Vercel Hobby.
- No flow sends email. Supabase Auth: email confirmation **off**; sign-ups **on**.
- Internal auth email is `<username>@residents.invalid`, built only by `usernameToEmail()` (TS) and the `admin-users` function. Never displayed.
- Usernames: stored lowercase, trimmed, must match `^[a-z0-9_]{3,20}$`. Uniqueness is on the lowercase form. Minimum password length 6.
- Apartment stored via `normalize_apartment()`: uppercase, spaces and hyphens removed (`"4 b"`, `"4-B"` → `"4B"`). Must be non-empty after normalising.
- Money stored as integer paise (`*_paise int`), shown as `₹1,234.50` via `formatRupees()`. Times shown in `Asia/Kolkata` via `formatIST()`.
- Order status is exactly `'pending' | 'completed' | 'cancelled'`.
- `paid` and `refunded` live only in `order_admin`, which residents cannot read by any route. Resident-facing data exposes at most `can_cancel boolean`.
- Customer-facing copy for a paid pending order: `Contact us to cancel this order`.
- Every `security definer` function sets `search_path = ''` and schema-qualifies names.
- Tests run against a local Supabase (`supabase start`, needs Docker). If Docker is unavailable, run them against a dedicated Supabase branch or test project, never production.
- Commit after every task, ending messages with the session attribution lines.

## Review Focus

1. **Same product twice in one order request** (e.g. two cart lines for "Pickle") must be merged before the stock check, or stock can go negative. Test in Task 4.
2. **Client-sent prices or hidden products:** `place_order` must take prices from the database and refuse hidden or deactivated-resident orders even from a stale screen. Tests in Task 4.
3. **Username collisions by case or spaces** (`" Meera"` vs `"meera"`) must be rejected as taken, both by `username_available` and by the sign-up trigger. Test in Task 2.
4. **Race between admin marking paid and resident cancelling:** the resident's cancel must re-check paid at the moment of cancelling, return the neutral error, and the screen must refresh. Test in Task 4; UI in Task 8.
5. **Deactivated resident with a still-valid session** must not be able to place or cancel orders. Tests in Tasks 4 and 6.

---

## File Structure

```
supabase/
  config.toml                      # auth: enable_confirmations = false
  migrations/
    0001_profiles.sql              # profiles, normalize_apartment, is_admin, signup trigger, username_available
    0002_products.sql              # products, RLS, storage bucket + policies
    0003_orders.sql                # orders, order_items, order_admin, RLS, place_order, cancel_my_order, my_orders
    0004_admin.sql                 # admin_set_status, admin_set_paid, admin_set_refunded, admin_update_profile, admin_set_role, admin_orders
  functions/admin-users/index.ts   # set_username, set_password, set_active
  seed.sql                         # 1 admin, 2 residents, 3 products (local/test only)
  tests/*.test.sql                 # pgTAP
src/
  lib/supabase.ts  lib/auth.ts  lib/format.ts  lib/apartments.ts  lib/grouping.ts  lib/errors.ts
  features/auth/     AuthProvider.tsx  LoginPage.tsx  SignUpPage.tsx  RequireRole.tsx
  features/shop/     ProductsPage.tsx  CartContext.tsx  CartPage.tsx
  features/orders/   MyOrdersPage.tsx
  features/admin/    AdminLayout.tsx  adminApi.ts  OrdersPage.tsx  ByApartmentPage.tsx  ByProductPage.tsx
                     ProductsAdminPage.tsx  ProductForm.tsx  ResidentsPage.tsx  ResidentDetailPage.tsx
  App.tsx  main.tsx
tests/
  unit/*.test.ts                   # Vitest, pure helpers
  integration/*.test.ts            # Vitest against local Supabase
  e2e/*.spec.ts                    # Playwright
public/_redirects                  # SPA fallback for Cloudflare Pages
.github/workflows/backup.yml
README.md                          # setup and operations
```

---

### Task 1: Project skeleton and pure helpers

**Files:**
- Create: `package.json`, `vite.config.ts`, `tsconfig.json`, `tailwind` setup, `src/main.tsx`, `src/App.tsx` (placeholder route), `supabase/config.toml` (via `supabase init`), `src/lib/auth.ts` (pure part), `src/lib/format.ts`, `src/lib/apartments.ts`
- Test: `tests/unit/helpers.test.ts`

**Interfaces:**
- Produces: `normalizeUsername(raw: string): string`, `isValidUsername(u: string): boolean`, `usernameToEmail(u: string): string`, `formatRupees(paise: number): string`, `formatIST(iso: string): string`, `compareApartments(a: string, b: string): number`

- [ ] **Step 1: Write the failing tests**
  - `normalizeUsername("  Meera_4B ") === "meera_4b"`
  - `isValidUsername("ab") === false`, `isValidUsername("meera_4b") === true`, `isValidUsername("meera 4b") === false`, length 21 → `false`
  - `usernameToEmail("Meera") === "meera@residents.invalid"`
  - `formatRupees(123450) === "₹1,234.50"`, `formatRupees(0) === "₹0.00"`
  - `formatIST("2026-12-08T18:45:00Z")` contains `"9 Dec 2026"` and `"12:15 am"`
  - `["10A","2A","2B","A101","1"].sort(compareApartments)` → `["1","2A","2B","10A","A101"]`
- [ ] **Step 2: Run** `npx vitest run tests/unit` → FAIL (modules missing)
- [ ] **Step 3: Scaffold** with `npm create vite@latest . -- --template react-ts`, add Tailwind, Vitest, React Router, `@supabase/supabase-js`, `supabase init`; set `[auth.email] enable_confirmations = false` in `config.toml`. Implement the six helpers (`compareApartments` uses `Intl.Collator('en', { numeric: true })`).
- [ ] **Step 4: Run** `npx vitest run tests/unit` → PASS; `npm run build` → succeeds
- [ ] **Step 5: Commit** `feat: project skeleton and helpers`

---

### Task 2: Profiles, sign-up and username rules

**Files:**
- Create: `supabase/migrations/0001_profiles.sql`, `supabase/seed.sql` (admin `admin`, residents `meera` apt `4B`, `arjun` apt `2A`, all password `test-pass-1`)
- Test: `supabase/tests/profiles.test.sql`, `tests/integration/signup.test.ts`

**Interfaces:**
- Produces: table `public.profiles(id uuid pk → auth.users on delete cascade, username text unique not null, full_name text not null, apartment text not null, role text check in ('resident','admin') default 'resident', active boolean default true, created_at timestamptz)`; `public.normalize_apartment(text) returns text`; `public.is_admin() returns boolean` (true if caller's profile has role admin and active); `public.username_available(p_username text) returns boolean` (granted to `anon`); trigger `on_auth_user_created` reading `raw_user_meta_data->>'username' | 'full_name' | 'apartment'`.
- Sign-up from the client: `supabase.auth.signUp({ email: usernameToEmail(u), password, options: { data: { username, full_name, apartment } } })`.

- [ ] **Step 1: Write the failing tests**
  - pgTAP `normalize_apartment('4 b') = '4B'`, `('a-102') = 'A102'`; `normalize_apartment('  - ')` makes the trigger raise.
  - Trigger: inserting an auth user with metadata `username: ' Meera '` stores `meera`; invalid username (`'me'`) raises; empty full name raises; role is always `resident` even if metadata says `admin`.
  - `username_available('MEERA') = false`, `username_available('newbie') = true`.
  - RLS: as `meera`, `select count(*) from profiles` = 1; as admin = 3; as `meera`, `update profiles set role='admin'` affects 0 rows; as `meera`, `update profiles set apartment='9Z'` affects 0 rows.
  - Integration `signup.test.ts`: `signUp` for `zara` with apartment `"7 c"` returns a session without any email; `signInWithPassword` with `usernameToEmail("ZARA")` succeeds; profile apartment is `7C`; second sign-up as `Zara` fails.
- [ ] **Step 2: Run** `supabase db reset && supabase test db` and `npx vitest run tests/integration/signup.test.ts` → FAIL
- [ ] **Step 3: Implement** `0001_profiles.sql`: table, `normalize_apartment` (immutable), `is_admin` (security definer, stable), trigger function (security definer, validates with `^[a-z0-9_]{3,20}$`, forces role `resident`), `username_available`, RLS: select own row or `is_admin()`; no insert/update/delete policies for `authenticated`. Seed users via `auth.users` inserts with `crypt()` passwords; promote `admin` in seed.
- [ ] **Step 4: Run** both commands → PASS
- [ ] **Step 5: Commit** `feat: profiles and username sign-up`

---

### Task 3: Products and photos

**Files:**
- Create: `supabase/migrations/0002_products.sql`
- Test: `supabase/tests/products.test.sql`

**Interfaces:**
- Produces: `public.products(id bigint identity pk, name text not null, price_paise int not null check >= 0, description text, photo_path text, stock int not null check >= 0, shown boolean default true, created_at, updated_at)`; storage bucket `product-photos` (public read).

- [ ] **Step 1: Write the failing tests**
  - As `meera`: sees only `shown` products; insert, update and delete all affect 0 rows / are denied.
  - As admin: sees hidden products; can insert, update `stock`, update `shown`; `update products set stock = -1` raises a check violation.
  - Storage: admin can insert into `product-photos`; `meera` cannot.
- [ ] **Step 2: Run** `supabase db reset && supabase test db` → FAIL
- [ ] **Step 3: Implement** table, RLS (select: `shown or is_admin()`; insert/update/delete: `is_admin()`), `updated_at` trigger, bucket and `storage.objects` policies. Seed three products (one with stock 1, one hidden).
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat: products and photo storage`

---

### Task 4: Placing and cancelling orders

**Files:**
- Create: `supabase/migrations/0003_orders.sql`
- Test: `supabase/tests/orders.test.sql`, `tests/integration/concurrency.test.ts`

**Interfaces:**
- Consumes: `profiles`, `products`, `is_admin()`
- Produces:
  - `public.orders(id bigint identity pk, customer_id uuid not null → profiles, status text not null default 'pending' check in (...), total_paise int not null, created_at, updated_at)`
  - `public.order_items(id bigint identity pk, order_id bigint → orders on delete cascade, product_id bigint → products on delete restrict, product_name text, unit_price_paise int, quantity int check > 0)`
  - `public.order_admin(order_id bigint pk → orders on delete cascade, paid boolean default false, refunded boolean default false, updated_at)`; RLS: admin only, all operations.
  - `public.place_order(p_items jsonb) returns bigint` where `p_items = [{"product_id": int, "quantity": int}]`. Errors raised with `errcode 'P0001'` and message prefixes `insufficient_stock:<product_id>:<available>`, `product_unavailable:<product_id>`, `invalid_quantity`, `account_inactive`, `empty_order`.
  - `public.cancel_my_order(p_order_id bigint) returns void`; error `not_cancellable`.
  - `public.my_orders() returns table(id bigint, status text, total_paise int, created_at timestamptz, can_cancel boolean, items jsonb)`; `items = [{product_name, unit_price_paise, quantity}]`.
  - Residents get `select` on own `orders` and `order_items` rows only; no direct insert/update/delete.

- [ ] **Step 1: Write the failing tests** (pgTAP, acting as `meera` unless stated)
  - `place_order('[{"product_id":P1,"quantity":2}]')` returns an id; P1 stock drops by 2; order is `pending`; `total_paise` = 2 × current price; `order_items.unit_price_paise` = price at order time; an `order_admin` row exists with `paid = false`.
  - Duplicate lines `[{P2,1},{P2,1}]` with P2 stock 1 → raises `insufficient_stock:P2:1`; P2 stock unchanged.
  - Multi-line order where the second line is short → raises; first product's stock unchanged.
  - Hidden product → `product_unavailable`; quantity `0`, `-1` or `1.5` → `invalid_quantity`; `[]` → `empty_order`.
  - A `price` key in `p_items` is ignored (total still uses the database price).
  - Profile `active = false` → `place_order` raises `account_inactive`, and `cancel_my_order` raises `not_cancellable`.
  - `cancel_my_order` on own pending unpaid order: status `cancelled`, stock restored; calling it again → `not_cancellable`, stock not restored twice.
  - Admin sets `order_admin.paid = true`; then `cancel_my_order` → `not_cancellable`; status still `pending`.
  - As `arjun`: `cancel_my_order(meera's order)` → `not_cancellable`; `select * from orders` shows none of Meera's; `select * from order_admin` returns 0 rows; `my_orders()` returns only Arjun's.
  - `my_orders()` output has no `paid` or `refunded` column; `can_cancel` is false for a paid pending order and true for an unpaid pending one.
  - Integration `concurrency.test.ts`: with product stock 1, `meera` and `arjun` call `place_order` for it at the same time (`Promise.allSettled`); exactly one fulfils, stock ends at 0.
- [ ] **Step 2: Run** `supabase db reset && supabase test db` and `npx vitest run tests/integration/concurrency.test.ts` → FAIL
- [ ] **Step 3: Implement** tables, RLS and the three functions (security definer). `place_order`: check caller active; validate and merge `p_items` by `product_id` summing quantities; `select ... from products where id = any(...) order by id for update`; check shown and stock; subtract; insert order, items (name and price copied), `order_admin` row; return id. `cancel_my_order`: lock the order row and its `order_admin` row `for update`; require owner, active, `pending`, `paid = false`; set `cancelled`; add quantities back.
- [ ] **Step 4: Run** both → PASS
- [ ] **Step 5: Commit** `feat: placing and cancelling orders`

---

### Task 5: Admin order and profile functions

**Files:**
- Create: `supabase/migrations/0004_admin.sql`
- Test: `supabase/tests/admin.test.sql`

**Interfaces:**
- Consumes: Task 4 tables
- Produces (all raise `not_admin` unless `is_admin()`):
  - `admin_set_status(p_order_id bigint, p_status text) returns void`: rules 3 to 5 of spec 7.4; leaving `cancelled` raises `insufficient_stock:<product_id>:<available>` if short; leaving `cancelled` sets `refunded = false`.
  - `admin_set_paid(p_order_id bigint, p_paid boolean) returns void`; setting false also sets `refunded = false`.
  - `admin_set_refunded(p_order_id bigint, p_refunded boolean) returns void`; raises `refund_not_applicable` unless order is `cancelled` and `paid`.
  - `admin_update_profile(p_user_id uuid, p_full_name text, p_apartment text) returns void` (apartment normalised).
  - `admin_set_role(p_user_id uuid, p_role text) returns void`; raises `last_admin` if it would leave zero active admins.
  - `admin_orders(p_from timestamptz default null, p_to timestamptz default null) returns table(id, created_at, status, total_paise, paid, refunded, refund_due boolean, customer_id, username, full_name, apartment, items jsonb)` where `refund_due = status = 'cancelled' and paid and not refunded`. `items = [{product_id, product_name, unit_price_paise, quantity}]`.

- [ ] **Step 1: Write the failing tests**
  - Each function called as `meera` raises `not_admin`.
  - Admin cancels a pending order → stock restored once; cancels again → no change in stock.
  - Admin cancels a completed order → stock restored.
  - Admin moves cancelled → pending with enough stock → stock taken; with too little → raises `insufficient_stock`, status stays `cancelled`.
  - pending ↔ completed leaves stock unchanged.
  - Paid pending order cancelled by admin → `admin_orders()` shows `refund_due = true`; `admin_set_refunded(true)` → `refund_due = false`; `admin_set_refunded` on a pending order → `refund_not_applicable`; `admin_set_paid(false)` resets `refunded`.
  - `admin_update_profile(meera, 'Meera S', '4-b')` stores apartment `4B`.
  - `admin_set_role(admin, 'resident')` as the only admin → `last_admin`; after promoting `arjun`, it succeeds.
  - `admin_orders()` returns all orders with resident name and apartment; date filters bound by `created_at`.
- [ ] **Step 2: Run** `supabase db reset && supabase test db` → FAIL
- [ ] **Step 3: Implement** the six functions (security definer, row locks on order and products in id order).
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat: admin order and profile functions`

---

### Task 6: Account changes needing the service key

**Files:**
- Create: `supabase/functions/admin-users/index.ts`
- Test: `tests/integration/admin-users.test.ts`

**Interfaces:**
- Consumes: `is_admin()` (called with the caller's JWT), `normalizeUsername`/`isValidUsername` rules (reimplemented in the function with the same regex)
- Produces: `POST /functions/v1/admin-users` with body one of
  - `{ action: "set_username", user_id, username }` → updates `profiles.username` and auth email to `<username>@residents.invalid` (with `email_confirm: true`); `409 { error: "username_taken" }` if taken.
  - `{ action: "set_password", user_id, password }` → `400 { error: "password_too_short" }` under 6.
  - `{ action: "set_active", user_id, active }` → sets `profiles.active`; when false, bans in Auth (`ban_duration: "876000h"`) and signs the user out everywhere; when true, `ban_duration: "none"`.
  - Non-admin caller → `403 { error: "not_admin" }`.

- [ ] **Step 1: Write the failing tests** (run with `supabase functions serve` alongside)
  - As `meera`, every action → 403.
  - As admin, `set_username(meera, "Meera_S")` → 200; `signInWithPassword(usernameToEmail("meera_s"), "test-pass-1")` succeeds; old username fails; `set_username(arjun, "MEERA_S")` → 409.
  - `set_password(arjun, "new-pass-2")` → Arjun logs in with the new password only; `"abc"` → 400.
  - `set_active(arjun, false)` → Arjun's sign-in fails; with a session taken before deactivation, `place_order` raises `account_inactive`; `set_active(arjun, true)` → sign-in works again.
- [ ] **Step 2: Run** `npx vitest run tests/integration/admin-users.test.ts` → FAIL
- [ ] **Step 3: Implement** the Deno function: verify the bearer token, create a user-scoped client to call `rpc('is_admin')`, then a service-role client (key from `SUPABASE_SERVICE_ROLE_KEY` env only) for `auth.admin.updateUserById` and profile writes.
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat: admin account changes edge function`

---

### Task 6b: Local Supabase emulator for browser tests

Added at execution time because the workspace cannot run the real Supabase stack (see `2026-12-08-test-environment-addendum.md`).

**Files:**
- Create: `tests/emulator/server.ts` (entry: `startEmulator({ port, databaseUrl, jwtSecret }): Promise<{ url: string; anonKey: string; serviceKey: string; stop(): Promise<void> }>`), `tests/emulator/auth.ts`, `tests/emulator/rest.ts`, `tests/emulator/functions.ts`, `tests/emulator/storage.ts`, `tests/emulator/jwt.ts`, `tests/emulator/cli.ts` (runs the emulator on port 54321 after `resetDb()`, for Playwright `webServer`)
- Test: `tests/emulator/emulator.test.ts` (uses the real `@supabase/supabase-js` client against the emulator)

**Interfaces:**
- Consumes: `tests/db/helpers.ts` (`resetDb`), all migrations, `handleAdminUsers`
- Produces: HTTP endpoints matching Supabase's paths and response shapes for exactly the calls listed in the addendum. JWTs are HS256 with `jwtSecret`, claims `sub`, `role`, `exp`, `aal`, `session_id`. Every REST and RPC request runs in a transaction as role `anon` or `authenticated` with `request.jwt.claims` set, so RLS and `security definer` functions behave as in production. Passwords are hashed with `extensions.crypt(..., extensions.gen_salt('bf'))`. Login is refused when `banned_until > now()`. `/functions/v1/admin-users` calls `handleAdminUsers` with deps that read the caller's JWT and update the shim's `auth.users`. Storage stores bytes on disk under a temp folder and inserts `storage.objects` rows as the caller (so storage RLS applies); public objects are served at `/storage/v1/object/public/<bucket>/<path>`.

- [ ] **Step 1: Write the failing tests** with supabase-js against the emulator:
  - `auth.signUp({ email: usernameToEmail('zara'), password: 'pass-123', options: { data: { username: 'zara', full_name: 'Zara K', apartment: '7 c' } } })` returns a session; `from('profiles').select('*')` as Zara returns one row with apartment `7C`; signing up `Zara` again returns an error.
  - `signInWithPassword` with wrong password returns an error with status 400; correct password returns a session; `signOut` works.
  - As `meera`: `from('products').select('*').order('name')` excludes the hidden product; `rpc('place_order', { p_items: [...] })` returns an id; `rpc('my_orders')` returns it; `from('order_admin').select('*')` returns `[]`; a raised `insufficient_stock:…` surfaces as `error.message` starting with that prefix.
  - As admin: `from('products').update({ stock: 9 }).eq('id', id)` persists; `functions.invoke('admin-users', { body: { action: 'set_password', … } })` lets the resident log in with the new password; storage upload to `product-photos` succeeds and `getPublicUrl` serves the bytes; the same upload as `meera` fails.
  - As anon: `rpc('username_available', { p_username: 'MEERA' })` returns `false`.
- [ ] **Step 2: Run** `npx vitest run tests/emulator` → FAIL
- [ ] **Step 3: Implement** with Node's `http` module (or a minimal dependency such as `hono` with `@hono/node-server`), `pg`, `jose`. Support only what the tests and the addendum list; unsupported query syntax returns 501 with a clear message.
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `test: local Supabase emulator for browser tests`

---

### Task 7: Sign up, log in and routing

**Files:**
- Create: `src/lib/supabase.ts`, `src/lib/errors.ts`, `src/features/auth/AuthProvider.tsx`, `LoginPage.tsx`, `SignUpPage.tsx`, `RequireRole.tsx`; Modify: `src/App.tsx`, `src/lib/auth.ts`
- Test: `tests/e2e/auth.spec.ts`, `tests/unit/errors.test.ts`

**Interfaces:**
- Consumes: Task 1 helpers, `username_available`, Task 2 sign-up contract
- Produces: `useAuth(): { session, profile: Profile | null, loading: boolean, signOut(): Promise<void> }` where `Profile = { id, username, full_name, apartment, role: 'resident'|'admin', active }`; `signUp(input: { username, password, fullName, apartment }): Promise<void>`; `signIn(username: string, password: string): Promise<void>`; `<RequireRole role="resident"|"admin">`; `friendlyError(e: unknown): string` mapping the Task 4 to 6 error codes to plain English (e.g. `insufficient_stock:12:3` → `Only 3 left of this item`, `not_cancellable` → `This order can no longer be cancelled. Contact us to cancel this order.`).
- Routes: `/login`, `/signup`, `/` (products), `/cart`, `/orders`, `/admin/*`.

- [ ] **Step 1: Write the failing tests**
  - Unit: `friendlyError` for each error code above returns the stated text; unknown error → `Something went wrong. Please try again.`
  - E2E: new user signs up with username, password, name, apartment, lands on products; logs out; logs in with username in different case; wrong password shows `Wrong username or password`; taken username on sign-up shows `That username is taken`; resident visiting `/admin` is sent to `/`; admin logging in lands on `/admin/orders`.
- [ ] **Step 2: Run** `npx vitest run tests/unit && npx playwright test tests/e2e/auth.spec.ts` → FAIL
- [ ] **Step 3: Implement** the client, provider (loads profile after session), pages and guards. Mobile-first layout; apply the frontend-design skill for the visual direction.
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat: sign up, log in and routing`

---

### Task 8: Shopping, cart and my orders

**Files:**
- Create: `src/features/shop/ProductsPage.tsx`, `CartContext.tsx`, `CartPage.tsx`, `src/features/orders/MyOrdersPage.tsx`
- Test: `tests/e2e/shop.spec.ts`

**Interfaces:**
- Consumes: `place_order`, `cancel_my_order`, `my_orders`, `friendlyError`, `formatRupees`, `formatIST`
- Produces: `useCart(): { lines: { productId: number; quantity: number }[], add(id, qty), setQuantity(id, qty), remove(id), clear() }` (kept in memory and `localStorage` key `cart-v1`, wrapped in try/catch)

- [ ] **Step 1: Write the failing tests** (E2E as `meera`)
  - Products show name, price in ₹, photo if set; the stock-0 product shows `Out of stock` with no add button; the hidden product is absent.
  - Add two products, adjust quantity, cart total correct, place order → cart empties, `/orders` shows it `Pending` with a `Cancel order` button.
  - Cancel with confirmation → status `Cancelled`, button gone.
  - Ordering more than stock shows `Only N left of this item` and keeps the cart.
  - After the admin marks the order paid (set via API in test setup), `/orders` shows `Contact us to cancel this order` and no cancel button. If the page was loaded before it was marked paid, pressing Cancel shows the not-cancellable message and the list refreshes.
- [ ] **Step 2: Run** `npx playwright test tests/e2e/shop.spec.ts` → FAIL
- [ ] **Step 3: Implement** the pages and cart.
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat: shopping, cart and my orders`

---

### Task 9: Admin orders, by apartment, by product

**Files:**
- Create: `src/lib/grouping.ts`, `src/features/admin/AdminLayout.tsx`, `adminApi.ts`, `OrdersPage.tsx`, `ByApartmentPage.tsx`, `ByProductPage.tsx`
- Test: `tests/unit/grouping.test.ts`, `tests/e2e/admin-orders.spec.ts`

**Interfaces:**
- Consumes: `admin_orders`, `admin_set_status`, `admin_set_paid`, `admin_set_refunded`, `compareApartments`
- Produces: type `AdminOrder` (row of `admin_orders`); `groupByApartment(orders: AdminOrder[]): { apartment: string; orders: AdminOrder[]; totalPaise: number }[]` (sorted with `compareApartments`); `groupByProduct(orders: AdminOrder[]): { productId: number; productName: string; totalQuantity: number; buyers: { fullName: string; apartment: string; quantity: number; orderId: number; status: string }[] }[]` (sorted by name); `filterOrders(orders, f: { statuses?: string[]; paid?: boolean; refundDue?: boolean; apartment?: string; customerId?: string; search?: string }): AdminOrder[]`

- [ ] **Step 1: Write the failing tests**
  - Unit: `groupByApartment` puts `2A` before `10A` and sums totals; `groupByProduct` sums the same product across orders and lists each buyer; `filterOrders` with `statuses: ['pending']` drops others, `refundDue: true` keeps only refund-due orders, `search: "mee"` matches name or username case-insensitively.
  - E2E as admin: orders list shows both residents' orders with name and apartment; change status to `Completed` and tick `Paid` inline, persisted after reload; cancel a paid order → `Refund due` badge; tick `Refunded` → badge gone; `By apartment` shows `2A` group before `4B` with pending orders only, toggle shows all; `By product` shows a product with total quantity and both buyers; moving a cancelled order back to pending when stock is short shows `Only N left of this item`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/grouping.test.ts && npx playwright test tests/e2e/admin-orders.spec.ts` → FAIL
- [ ] **Step 3: Implement** grouping helpers and the three pages with shared filter controls (status, paid, refund due, apartment, resident, date range, search). Lists reload after each change and on pull-to-refresh.
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat: admin order views`

---

### Task 10: Admin products and residents

**Files:**
- Create: `src/features/admin/ProductsAdminPage.tsx`, `ProductForm.tsx`, `ResidentsPage.tsx`, `ResidentDetailPage.tsx`; Modify: `adminApi.ts`
- Test: `tests/e2e/admin-manage.spec.ts`

**Interfaces:**
- Consumes: `products` table (admin RLS), `product-photos` bucket, `admin_update_profile`, `admin_set_role`, `admin-users` function, `admin_orders`
- Produces: `adminApi` functions `saveProduct`, `setStock(id, stock)`, `setShown(id, shown)`, `deleteProduct(id)` (maps FK violation to `This product has orders. Hide it instead.`), `uploadPhoto(file): Promise<string>`, `updateProfile`, `setRole`, `setUsername`, `setPassword`, `setActive`

- [ ] **Step 1: Write the failing tests** (E2E as admin)
  - Add a product with price ₹45.50 and a photo → appears to residents; edit price; set stock inline to 7 → resident sees it orderable; untick `Shown` → resident no longer sees it; deleting an ordered product shows `This product has orders. Hide it instead.`; deleting a never-ordered product removes it.
  - Residents list shows name, apartment, username, active; edit Arjun's apartment to `2-b` → shows `2B`; set a new password → Arjun logs in with it; change username → Arjun logs in with the new one; deactivate → Arjun cannot log in; reactivate → can; make Arjun admin → he reaches `/admin`; resident detail shows their order history.
- [ ] **Step 2: Run** `npx playwright test tests/e2e/admin-manage.spec.ts` → FAIL
- [ ] **Step 3: Implement** the pages; resize photos in the browser to max 1200 px wide before upload.
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat: admin products and residents`

---

### Task 11: Installable app, hosting, backups and setup guide

**Files:**
- Modify: `vite.config.ts` (add `vite-plugin-pwa`: name, short name, theme colour, 192 and 512 px icons, `display: standalone`)
- Create: `public/_redirects` (`/* /index.html 200`), `public/icons/*`, `.github/workflows/backup.yml`, `README.md`
- Test: `tests/e2e/pwa.spec.ts`

**Interfaces:**
- Produces: `backup.yml` runs daily at 21:30 UTC (03:00 IST) and on manual dispatch; installs `postgresql-client-17`; runs `pg_dump "$SUPABASE_DB_URL" --no-owner --format=custom` (secret `SUPABASE_DB_URL`, session pooler URL); uploads the file as an artifact named `db-YYYY-MM-DD`, retention 30 days.

- [ ] **Step 1: Write the failing test**: production build served with `vite preview` exposes `/manifest.webmanifest` with `display: "standalone"` and both icon sizes; a deep link `/orders` loads the app.
- [ ] **Step 2: Run** `npm run build && npx playwright test tests/e2e/pwa.spec.ts` → FAIL
- [ ] **Step 3: Implement** PWA config, icons, redirects and the workflow. Write `README.md` covering: create the Supabase project; apply migrations (`supabase db push`); Auth settings (email confirmations off, sign-ups on); deploy `admin-users`; make the first admin (`update profiles set role='admin' where username='…'`); Cloudflare Pages build (`npm run build`, output `dist`, env `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`); backup secret; restoring a backup (`pg_restore`); unpausing a paused project; how residents add the app to their home screen on iPhone and Android.
- [ ] **Step 4: Run** → PASS; trigger the backup workflow once manually and confirm the artifact appears.
- [ ] **Step 5: Commit** `feat: installable app, hosting config, backups and setup guide`

---

### Task 12: Go live (with the admin)

Not automated; needs the admin's accounts and approval at each step.

- [ ] Create the production Supabase project (Free), apply migrations, set Auth settings, deploy the function.
- [ ] Connect the repo to Cloudflare Pages; set the two env vars; deploy.
- [ ] Admin signs up, gets promoted with the README SQL, adds real products.
- [ ] Run the full test suite once more against a fresh local stack; smoke-test production with one throwaway resident account, then delete it.
- [ ] Add `SUPABASE_DB_URL` to GitHub secrets; run the backup once.
