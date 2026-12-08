# Zephyr Brand & Organic Farm UI Refresh Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebrand the app to **Zephyr** and upgrade the visual system to a calm, editorial, direct-from-farmer organic produce aesthetic while laying reusable brand tokens/components for the future public landing page (farm story, videos, farm tourism).

**Architecture:** Keep all routing, auth guards, RPC contracts, accessibility invariants, and zero-motion rules unchanged. Centralize the Zephyr design tokens (`--font-display`, warm linen/oat/forest/terracotta colors) in `src/index.css`, add a minimal SVG `BrandMark` and `APP_NAME = 'Zephyr'` in `src/components/Layout.tsx`, regenerate the PWA icons/manifest, and apply the visual system cohesively across Auth (`AuthShell`), Customer (`ShopNav`, `ProductsPage`, `CartPage`, `MyOrdersPage`), and Admin (`AdminLayout`, `fields.tsx`, `statusStyle.ts`).

**Tech Stack:** React 19, TypeScript, Tailwind CSS v4 (`@theme`), Vite + `vite-plugin-pwa`, `sharp` (`scripts/make-icons.mjs`), Playwright + `@axe-core/playwright`.

## Global Constraints

- Exact app name: `Zephyr` (title, header lockup, PWA `name` and `short_name`).
- `theme_color`: `#1B4332`.
- Preserve all form labels, `role="alert"` error copy, `data-testid` hooks, confirmation prompts, and routes (`/`, `/login`, `/signup`, `/cart`, `/orders`, `/admin/*`).
- Accessibility: WCAG AA >= 4.5:1 contrast, visible focus rings, `>= 44px` tap targets, zero horizontal overflow at `390x844`, zero `@axe-core/playwright` serious/critical violations, **no decorative motion**.
- Self-contained offline PWA: no external runtime font/asset requests; `sw.js` precaches only static app files with zero runtime caching.

---

### Task 1: Zephyr Identity, Design Tokens & PWA Icons (TDD)

**Files:**
- Modify: `tests/e2e/pwa.spec.ts`
- Modify: `index.html`
- Modify: `vite.config.ts`
- Modify: `scripts/make-icons.mjs` (and regenerate `public/favicon.svg`, `public/icons/*.png`)
- Modify: `src/index.css`
- Modify: `src/components/Layout.tsx`

- [ ] **Step 1: Write failing test assertions in `tests/e2e/pwa.spec.ts`**
  Update manifest `name` (`Zephyr`), `short_name` (`Zephyr`), and `theme-color` (`#1B4332`), plus assert document title contains `Zephyr`.
- [ ] **Step 2: Run `pwa.spec.ts` to verify failure**
  Run `npx playwright test --project=pwa tests/e2e/pwa.spec.ts` and confirm FAIL on old `Community Orders` / `#065f46`.
- [ ] **Step 3: Implement tokens, mark, metadata, and regenerate icons**
  - Add `@theme` tokens and `.font-display` in `src/index.css`.
  - Update `scripts/make-icons.mjs` with the `#1B4332` Zephyr botanical emblem and run `node scripts/make-icons.mjs`.
  - Update `index.html`, `vite.config.ts`, and `src/components/Layout.tsx` (`APP_NAME = 'Zephyr'`, `BrandMark`).
- [ ] **Step 4: Re-run `pwa.spec.ts` and `auth.spec.ts` to verify pass + a11y.**

### Task 2: Auth Welcome Experience & Direct-from-Farmer Brand Story (`AuthShell`)

**Files:**
- Modify: `src/components/Layout.tsx` (`AuthShell`, `Field`, `PrimaryButton`, `ErrorNote`)
- Modify: `src/features/auth/LoginPage.tsx`
- Modify: `src/features/auth/SignUpPage.tsx`
- Modify: `src/features/auth/RequireRole.tsx`
- Test: `tests/e2e/auth.spec.ts`

- [ ] **Step 1: Inspect/extend `tests/e2e/auth.spec.ts` if needed for Zephyr heading/a11y coverage**
- [ ] **Step 2: Redesign `AuthShell` into a calm two-zone editorial layout**
  - Desktop (`md:grid-cols-2`): left botanical dark-forest story panel showcasing **Zephyr**, direct-from-farmer sourcing with zero middlemen, and group harvest drops; right crisp warm-linen auth card.
  - Mobile (`390x844`): compact **Zephyr** brand strip with concise farm-direct tagline cleanly stacked above the auth card, zero overflow.
- [ ] **Step 3: Verify `auth.spec.ts` (including axe and `390x844` overflow).**

### Task 3: Customer Shop, Cart & Orders Surface Refresh

**Files:**
- Modify: `src/features/shop/ShopNav.tsx`
- Modify: `src/features/shop/ProductsPage.tsx`
- Modify: `src/features/shop/CartPage.tsx`
- Modify: `src/features/orders/MyOrdersPage.tsx`
- Modify: `src/lib/statusStyle.ts`
- Test: `tests/e2e/shop.spec.ts`, `tests/e2e/mobile-shop.spec.ts`

- [ ] **Step 1: Refine `ShopNav`, `ProductsPage`, `CartPage`, `MyOrdersPage`, and `statusStyle.ts`**
  - Warm linen page shell (`#FBF9F4`), botanical `#1B4332` active pills & primary actions, editorial `.font-display` headings, refined product cards with `tabular-nums` pricing and crisp stock badges, cohesive quantity stepper bar in Cart, clean receipt-style item lists in Orders.
- [ ] **Step 2: Run `shop.spec.ts` and `mobile-shop.spec.ts` (including axe + `390x844` overflow).**

### Task 4: Admin Harmonization, Full Verification & Live Redeploy

**Files:**
- Modify: `src/features/admin/AdminLayout.tsx`
- Modify: `src/features/admin/fields.tsx`
- Modify: `src/features/admin/OrdersPage.tsx`, `ByGroupPage.tsx`, `ByProductPage.tsx`, `ProductsAdminPage.tsx`, `ProductForm.tsx`, `CustomersPage.tsx`, `CustomerDetailPage.tsx`, `GroupsPage.tsx`, `GroupDetailPage.tsx` (harmonize accent/border tokens where hardcoded)
- Modify: `docs/superpowers/HANDOFF-LOG.md`

- [ ] **Step 1: Update admin shared styles (`fields.tsx`, `AdminLayout.tsx`, and card accents) cleanly.**
- [ ] **Step 2: Run all suites sequentially (`test:unit`, `test:db`, `test:emulator`, `test:e2e`, `build`, `lint`).**
- [ ] **Step 3: Commit on `build/order-app`, update `HANDOFF-LOG.md`, push to GitHub, and verify the updated Cloudflare Pages deployment on `zephyr-website-4o5.pages.dev`.**
