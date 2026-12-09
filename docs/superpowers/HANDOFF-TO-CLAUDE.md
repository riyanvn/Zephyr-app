# Handoff Brief for Claude: Zypherfarm v3 Upgrades

You are resuming the Community Order App (now being rebranded from **Zephyr** to **Zypher** / **Zypherfarm**) on branch `build/order-app` (`f896627` at handoff).

## Current Live Infrastructure & Critical Caveat

- **GitHub repository:** `https://github.com/riyanvn/Zephyr-app.git`, branch `build/order-app` (public for now; daily backup workflow skips public repos via `if: github.event.repository.private`).
- **Live Supabase project:** `zephyr-website` (`ref`: `smepawgfikpttapnwmbp`, region `ap-south-1` Mumbai, Postgres `17.12.0.002`).
  - **CRITICAL:** Migrations `0001` through `0006` are **already applied to live Supabase**, AND the live database already contains real test data (`4` profiles including admin `Riyan` `9446028420`, `4` groups, `3` products, `3` orders `#3`–`#5`, `5` storage objects).
  - **All new database/schema changes MUST be additive migrations (`0007_...`, `0008_...`, `0009_...`)** that preserve and backfill existing live rows—never edit `0001`–`0006` in place.
- **Live Edge Function:** `admin-users` v1 deployed (`verify_jwt: true`).
- **Live Cloudflare Pages:** `zephyr-website` (`https://zephyr-website-4o5.pages.dev`, auto-builds from branch `build/order-app` with `npm run build` -> `dist`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `NODE_VERSION=22`). Note the Pages project subdomain `zephyr-website-4o5.pages.dev` stays unless a custom domain is added later.

## Your Work List

Follow **`docs/superpowers/plans/2026-12-10-v3-zypher-enhancements.md`** in order, one task at a time with TDD:

1. **Logo & Spelling (`Zypher`, attached bird logo):**
   - Attached green barbet bird logo is saved inside the repo at `docs/superpowers/assets/zypher-logo.jpg`.
   - Use it in `scripts/make-icons.mjs` to regenerate `public/logo.png`, `public/icons/*`, `public/favicon.*`, update `BrandMark` in `src/components/Layout.tsx`, and fix spelling `Zephyr` → **`Zypher`** everywhere.
2. **Fix `By group` & `By product` hiding fulfilled orders (#8):**
   - Verified on live DB: orders `#3` and `#4` were `fulfilled` and `#5` was `pending`. `AdminLayout.tsx` defaulted `includeAll` to `false`, causing those two tabs to show only 1 order (`#5`). Switch them to show orders by default (e.g. `includeAll` true by default or a `Pending only` opt-in filter) and cover multi-order / multi-product scenarios in tests.
3. **Display total available stock (#7):** Show total available stock + unit on product cards in `ProductsPage.tsx`.
4. **Units of measurement & decimal increments (#3):**
   - Default presets: `kg` in `0.25` increments, `numbers` in `1` (`whole`) increments, plus ability for admin to create custom units and increments (`unit_presets` table).
   - Required selection when creating a product. Convert `products.stock`, `order_items.quantity`, cart steppers, and `place_order` to support decimals (`numeric(12, 3)`).
5. **Username + Mobile login, keeping 6-char password floor (#5):**
   - User confirmed: **keep Supabase's 6-character minimum password floor**.
   - Add unique `username` to `profiles` (required on sign-up alongside `full_name`, unique 10-digit `phone`, optional `address`, `password`); allow login with **username or mobile number**; allow admin to edit `username`; backfill existing live profiles cleanly in migration `0008`.
6. **Admin edit order quantities (NO stock rollback!) + refunds + action dates (#2 & #4):**
   - **Confirmed user rule:** When an admin modifies an order's item quantity (typically due to short stock), adjust `order_items.quantity`, recalculate `orders.total_paise`, and trigger `refund_due` (`Refunded` toggle visible) if `paid` and total decreased—**do NOT roll any modified quantity back into `products.stock`**.
   - Record optional admin-entered dates (defaulting to current date/time when blank) for order creation (`created_at`), status changes (`fulfilled_at`, `cancelled_at`, `status_changed_at`), `paid_at`, `refunded_at`, and quantity edits, persisted both on `orders`/`order_admin` and in an `order_events` log table.
7. **Upgraded Excel export:** Update `src/lib/exportOrders.ts` (`Orders`, `Order items`, and `Status & edit history` sheets) with usernames, units, decimal quantities, paid/refund amounts, and all event/change dates, keeping both **Download filtered (.xlsx)** and **Download all (.xlsx)** working.
8. **Verify, migrate remote, deploy & log:** Run `test:unit`, `test:db`, `test:emulator`, `test:e2e`, `build`, and `lint` sequentially (Local Postgres 17 is at `127.0.0.1:54322`, data dir `/Users/riyanpaul/.gemini/antigravity/scratch/pgdata`), push new migrations/edge function to Supabase, push `build/order-app` to GitHub, and update `docs/superpowers/HANDOFF-LOG.md`.
